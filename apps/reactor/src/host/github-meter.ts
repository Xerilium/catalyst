/**
 * Counts the requests Reactor sends to the GitHub API, by minute, and reports them by hour with the quota GitHub last reported.
 * @req FR:reactor/sweep-driver/monitor.github
 */
import { readJsonFile } from './atomic';
import { readFileSync } from 'node:fs';
import { writeAtomic } from './actions';
import { reactorPath } from './userdir';
import { DAY_MIN } from './limits';

const MIN = 60_000;

/** What Monitoring shows of the GitHub use. */
export interface GithubUse {
  /** The requests of the last 60 minutes, and of those, the ones GitHub answered 304 (free of quota). */
  lastHour: { requests: number; notModified: number; graphql: number };
  /** The requests of each of the last 24 hours, oldest first; the last one ends now. */
  hours: number[];
  /** The quota GitHub reported last, by resource: used = limit - remaining. */
  quota: { resource: string; /** What GitHub calls the limit, for a page: `REST`, `GraphQL`, `Search`, else the resource name. @req FR:reactor/sweep-driver/monitor.github */ label: string; used: number; limit: number; resetAt: string }[];
}

const LABELS: Record<string, string> = { core: 'REST', graphql: 'GraphQL', search: 'Search', code_search: 'Code search', integration_manifest: 'App manifest' };

interface Bucket { requests: number; notModified: number; graphql: number }
export interface GithubMeter {
  /** Counts one answered request. */
  count(url: string, status: number): void;
  view(quota?: Record<string, { remaining: number; limit: number; resetAt: string }>): GithubUse;
  /** A fetch that counts each request it sends. */
  wrap<A extends unknown[], R extends { status: number }>(fn: (url: string, ...a: A) => Promise<R>): (url: string, ...a: A) => Promise<R>;
}

export function createGithubMeter({ file, now = Date.now, saveMs = 30_000 }: { file?: string; now?: () => number; saveMs?: number } = {}): GithubMeter {
  const buckets = new Map<number, Bucket>();
  if (file) {
    try {
      const x = readJsonFile(file) as { buckets?: Record<string, Partial<Bucket>> };
      for (const [k, v] of Object.entries(x.buckets ?? {})) if (Number.isFinite(Number(k)) && v) buckets.set(Number(k), { requests: Number(v.requests) || 0, notModified: Number(v.notModified) || 0, graphql: Number(v.graphql) || 0 });
    } catch { /* a first start has no file */ }
  }
  const prune = () => { const old = Math.floor(now() / MIN) - DAY_MIN; for (const k of buckets.keys()) if (k <= old) buckets.delete(k); };
  let savedAt = 0;
  const save = () => {
    if (!file || now() - savedAt < saveMs) return;
    savedAt = now();
    try { prune(); writeAtomic(file, { v: 1, buckets: Object.fromEntries(buckets) }); } catch { /* the next count saves again */ }
  };
  const meter: GithubMeter = {
    count(url, status) {
      const k = Math.floor(now() / MIN);
      const b = buckets.get(k) ?? { requests: 0, notModified: 0, graphql: 0 };
      b.requests++;
      if (status === 304) b.notModified++;
      if (url.endsWith('/graphql')) b.graphql++;
      buckets.set(k, b);
      save();
    },
    view(quota = {}) {
      prune();
      const nowMin = Math.floor(now() / MIN);
      const sum = (from: number, to: number): Bucket => {
        const t: Bucket = { requests: 0, notModified: 0, graphql: 0 };
        for (let m = from; m <= to; m++) { const b = buckets.get(m); if (b) { t.requests += b.requests; t.notModified += b.notModified; t.graphql += b.graphql; } }
        return t;
      };
      return {
        lastHour: sum(nowMin - 59, nowMin),
        hours: Array.from({ length: 24 }, (_, i) => sum(nowMin - 59 - 60 * (23 - i), nowMin - 60 * (23 - i)).requests),
        quota: Object.entries(quota).map(([resource, q]) => ({ resource, label: LABELS[resource] ?? resource, used: Math.max(0, q.limit - q.remaining), limit: q.limit, resetAt: q.resetAt })),
      };
    },
    wrap(fn) {
      return async (url, ...a) => {
        const r = await fn(url, ...a);
        meter.count(url, r.status);
        return r;
      };
    },
  };
  return meter;
}

let shared: GithubMeter | undefined;
/** The meter of this host: one file, shared by every GitHub client it makes. */
export const githubMeter = (env: NodeJS.ProcessEnv = process.env): GithubMeter => (shared ??= createGithubMeter({ file: env.REACTOR_GITHUB_METER_FILE || reactorPath('github-meter.json') }));
