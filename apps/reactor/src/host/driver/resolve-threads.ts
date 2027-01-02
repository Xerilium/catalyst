/**
 * The sweep step that resolves review threads an agent answered. The host is the one GitHub writer: an agent session may be unable to resolve its own threads.
 * @req FR:reactor/sweep-driver/resolve.threads
 */
import type { QueueFacts } from '@xerilium/catalyst-queue/schema';
import { answeredThreads } from '@xerilium/catalyst-queue/resolve';
import type { HistoryEntry } from './types';
import { RESOLVE_EVERY_MS } from '../limits';
export { RESOLVE_EVERY_MS };

export interface ThreadResolverDeps {
  /** The facts of the last read. */
  facts: () => QueueFacts[];
  /** The owner's PR that carries the Autopilot label. */
  eligible: (pr: QueueFacts) => boolean;
  /** The `queue.autoResolve` setting; on by default. */
  enabled: () => boolean;
  user: () => string;
  /** The writes, each on GitHub through the one writer. */
  resolve: (repo: string, n: number, threadId: string) => Promise<void>;
  inHistory: (repo: string, sha: string, head: string) => Promise<boolean>;
  now: () => number;
  log: (event: string, fields: Record<string, unknown>) => void;
}

/** The most threads resolved in one pass, and the least time between passes. */
export const RESOLVE_MAX = 10;

export function createThreadResolver(d: ThreadResolverDeps) {
  let last = -Infinity;
  const done = new Set<string>();
  const history = new Map<string, boolean>();
  return {
    /** One pass; answers the History entries it wrote. Never throws. */
    async tick(record: (e: HistoryEntry) => void): Promise<number> {
      if (!d.enabled() || d.now() - last < RESOLVE_EVERY_MS) return 0;
      last = d.now();
      let total = 0;
      try {
        for (const pr of d.facts()) {
          if (total >= RESOLVE_MAX) break;
          if (!d.eligible(pr)) continue;
          let n = 0;
          for (const a of answeredThreads(pr, d.user())) {
            if (total + n >= RESOLVE_MAX || done.has(a.nodeId)) continue;
            if (!a.thread.outdated && a.sha) {
              const k = `${pr.repo}|${a.sha}|${pr.headOid}`.toLowerCase();
              if (!history.has(k)) history.set(k, await d.inHistory(pr.repo, a.sha, pr.headOid));
              if (!history.get(k)) continue;
            }
            try { await d.resolve(pr.repo, pr.number, a.nodeId); done.add(a.nodeId); n++; } catch (e) { d.log('driver.failure', { key: `${pr.repo}#${pr.number}`, error: e instanceof Error ? e.message : String(e) }); }
          }
          if (n) { total += n; record({ key: `${pr.repo}#${pr.number}`, kind: 'action', action: 'resolve-threads', what: `Resolved ${n} answered thread${n === 1 ? '' : 's'}`, outcome: 'done' }); d.log('driver.resolve', { key: `${pr.repo}#${pr.number}`, n }); }
        }
      } catch (e) { d.log('driver.failure', { error: e instanceof Error ? e.message : String(e) }); }
      return total;
    },
  };
}
