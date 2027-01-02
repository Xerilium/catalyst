/**
 * The per-repo read: which repos are due, a free 304 check first, one batched summary per group of repos, and full facts only for PRs that changed.
 */
import { GitHub, RateLimitError, UNKNOWN_CI, milestoneQuery, pool, searchPlan, trimFacts, type RateBudget, type ReadScope, type SummaryNode } from './github';
import { repoExcluded } from './exclude';
import type { PollView, PrCheck, QueueFacts, ReadStep } from './schema';

/** The timing of the per-repo read. All times are in milliseconds. */
export interface PollOptions {
  /** The least time between two checks of a repo with running CI. */
  fastFloorMs: number;
  /** The start interval: the first rung after a change, and the most time while CI or an agent runs. */
  idleMs: number;
  /** The most time between checks of a repo, and between two GraphQL reads of it. Checks never stop. */
  maxMs: number;
  /** The time between two owner searches for repos with open PRs. */
  discoverMs: number;
  /** The most time between checks of a repo whose CI is late. */
  lateCapMs: number;
  /** The time a check takes when none is learned. */
  ciDefaultMs: number;
  /** The percent a learned CI run time must change before the owner is told. @req FR:reactor/github-connection/poll.runtime */
  runtimeChangePct: number;
  /** Repos in one GraphQL summary request. */
  groupSize: number;
  /** The due repos at which one GraphQL search of all of them replaces the per-repo checks and summaries. @req FR:reactor/github-connection/poll.mass */
  massMin: number;
  /** The most PRs one read reads in full; the rest wait for the next pass. @req FR:reactor/github-connection/poll.pace */
  fullPerRead: number;
  /** The time to the next pass of a read that left PRs for it. */
  paceMs: number;
  /** The time over which repos that are overdue at start are spread. @req FR:reactor/github-connection/poll.start.state */
  startSpreadMs: number;
  /** The part of a quota under which scheduled reads wait for the reset. */
  reserve: number;
  /** The ladder after a change: the interval and the quiet checks of each rung; past it, the max interval. The first rung takes the start interval. */
  ladder: readonly (readonly [ms: number, checks: number])[];
}

/** @req FR:reactor/github-connection/poll.due.config */
export const POLL_DEFAULTS: PollOptions = { fastFloorMs: 30_000, idleMs: 300_000, maxMs: 3_600_000, discoverMs: 600_000, lateCapMs: 300_000, ciDefaultMs: 600_000, runtimeChangePct: 30, groupSize: 4, massMin: 12, fullPerRead: 40, paceMs: 15_000, startSpreadMs: 60_000, reserve: 0.1, ladder: [[300_000, 1], [900_000, 2], [1_800_000, 3], [2_700_000, 4]] };

/** What a host keeps across restarts: learned check times by `repo\nname`, and learned times between changes by repo. */
/** The learned CI run time of one repo: the average and the 80th percentile, in ms, and when it was computed. @req FR:reactor/github-connection/poll.runtime */
export interface RepoRuntime { avg: number; p80: number; n: number; at: number }
/** A change of a learned run time. `notify` is true when it passes `runtimeChangePct`; the first value has no `from`. */
export interface RuntimeChange { repo: string; from?: RepoRuntime; to: RepoRuntime; pct?: number; notify: boolean }
export interface PollSaved { runtimes?: Record<string, RepoRuntime>; durations?: Record<string, number[]>; gaps?: Record<string, number[]>; changedAt?: Record<string, number> }

interface RepoState { name: string; checkedAt?: number; graphAt?: number; nextAt: number; idle: number }

/** The samples a repo needs before its run time counts, and the time between two computes. */
const RUNTIME_MIN = 3;
const DAY_MS = 86_400_000;
/** Gaps kept for one repo. */
const GAPS = 20;
/** Gaps needed before a repo counts as quiet. */
const MIN_GAPS = 3;
const median = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const nums = (v: unknown): number[] => (Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number' && x > 0) : []);
interface PrEntry { repo: string; meta: string; ci: string; facts: QueueFacts; seenAt: number; checked: boolean; /** The full read waits for a later pass. */ deferred?: boolean }

/**
 * What a host keeps of the poll state across restarts, apart from the learned times: the facts of each open PR, when each repo is next due, the quota, and the last search.
 * @req FR:reactor/github-connection/poll.start.state
 * @req FR:reactor/github-connection/poll.start.budget
 */
export interface PollState {
  v: 1;
  prs: { repo: string; meta: string; ci: string; facts: QueueFacts; seenAt: number; checked: boolean }[];
  repos: { name: string; checkedAt?: number; graphAt?: number; nextAt: number }[];
  budget: RateBudget;
  discoveredAt?: number;
  lastReadAt?: number;
}

/** Samples kept for one check. */
const SAMPLES = 10;
const RUNNING = new Set(['PENDING', 'EXPECTED']);

const lc = (s: string) => s.toLowerCase();
/** The fields of a summary that call for a full read when they change. */
const metaOf = (n: SummaryNode): string => JSON.stringify([n.updatedAt, n.headRefOid, !!n.isDraft, n.mergeable, n.mergeStateStatus ?? '', n.reviewDecision ?? '', ((n.labels?.nodes ?? []) as SummaryNode[]).map((l) => String(l.name)).sort(), ((n.reviewThreads?.nodes ?? []) as SummaryNode[]).filter((t) => !t.isResolved).length]);
/** The CI rollup state of a summary; a change calls for a CI read only. */
const ciOf = (n: SummaryNode): string => String(n.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state ?? '');

/** Basic facts from a summary, for a PR whose full read failed. */
const lightOf = (repo: string, n: SummaryNode): QueueFacts => ({
  url: n.url, repo, number: n.number, title: n.title ?? '', author: n.author?.login ?? '', draft: !!n.isDraft, createdAt: n.createdAt ?? '', updatedAt: n.updatedAt ?? '',
  headOid: n.headRefOid ?? '', body: '', labels: ((n.labels?.nodes ?? []) as SummaryNode[]).map((l) => String(l.name)), assignees: [], requested: [], reviews: [], mergeable: n.mergeable ?? 'UNKNOWN', checks: [], unread: true,
});

/**
 * What the host knows between reads: the repos and when each is due, the facts of each open PR, learned check times, and the quota.
 * @req FR:reactor/github-connection/poll.due
 */
export class Poller {
  opts: PollOptions;
  /** Filled by the `GitHub` that gets it. */
  readonly budget: RateBudget = {};
  discoveredAt = Number.NEGATIVE_INFINITY;
  /** The discovery that runs after a read, if one does. @req FR:reactor/github-connection/poll.discover.after */
  discovering: Promise<void> | undefined;
  /** The repos known. */
  known(): number { return this.repos.size; }
  private readonly repos = new Map<string, RepoState>();
  private readonly prs = new Map<string, PrEntry>();
  private readonly durations = new Map<string, number[]>();
  private readonly gaps = new Map<string, number[]>();
  private readonly changedAt = new Map<string, number>();
  private readonly runtimes = new Map<string, RepoRuntime>();
  /** Told of each change of a learned run time. */
  onRuntime?: (c: RuntimeChange) => void;
  /** Repos with an agent working on a PR. */
  private active = new Set<string>();
  /** When the last read ended. */
  lastReadAt?: number;

  constructor(opts: Partial<PollOptions> = {}, readonly now: () => number = Date.now, saved: PollSaved = {}, private readonly random: () => number = Math.random) {
    this.opts = { ...POLL_DEFAULTS, ...opts };
    for (const [k, v] of Object.entries(saved.durations ?? {})) this.durations.set(lc(k), nums(v).slice(-SAMPLES));
    for (const [k, v] of Object.entries(saved.gaps ?? {})) this.gaps.set(lc(k), nums(v).slice(-GAPS));
    for (const [k, v] of Object.entries(saved.runtimes ?? {})) if (v && Number.isFinite(v.p80) && Number.isFinite(v.at)) this.runtimes.set(lc(k), v);
    for (const [k, v] of Object.entries(saved.changedAt ?? {})) if (typeof v === 'number') this.changedAt.set(lc(k), v);
  }

  /**
   * Note a change in a repo, to learn the time between its changes.
   * @req FR:reactor/github-connection/poll.due.quiet
   */
  noteChange(repo: string, now: number): void {
    const k = lc(repo);
    const last = this.changedAt.get(k);
    if (last !== undefined && now > last) this.gaps.set(k, [...(this.gaps.get(k) ?? []), now - last].slice(-GAPS));
    this.changedAt.set(k, now);
  }

  /** The median time between changes of a repo, once enough are learned. */
  quietGap(repo: string): number | undefined {
    const g = this.gaps.get(lc(repo)) ?? [];
    return g.length >= MIN_GAPS ? median(g) : undefined;
  }

  /** The interval of one rung: the start interval first, then the ladder, then the max; never past the max. */
  rung(r: number): number { return Math.min(this.opts.maxMs, r === 0 ? this.opts.idleMs : this.opts.ladder[r]?.[0] ?? this.opts.maxMs); }

  /** The rung of a repo after `idle` quiet checks: each rung holds its count of checks; past the ladder, the top. */
  private rungOf(idle: number): number {
    let n = idle;
    for (let r = 0; r < this.opts.ladder.length; r++) { n -= this.opts.ladder[r]![1]; if (n < 0) return r; }
    return this.opts.ladder.length;
  }

  /** The highest rung no longer than a quarter of the median gap; 0 for a busy repo or one not learned yet. */
  private quietRung(repo: string): number {
    const gap = this.quietGap(repo);
    if (gap === undefined) return 0;
    let r = 0;
    while (r < this.opts.ladder.length && this.rung(r + 1) <= gap / 4 && this.rung(r + 1) > this.rung(r)) r++;
    return r;
  }

  /**
   * The repos with an agent working on a PR; they stay on the start interval.
   * @req FR:reactor/github-connection/poll.due.active
   */
  setActive(repos: Iterable<string>): void { this.active = new Set([...repos].map(lc)); }

  /**
   * Make each repo not checked for the start interval due now, as after a sleep or when the app gets focus.
   * @req FR:reactor/github-connection/poll.catchup
   * @req FR:reactor/github-connection/poll.catchup.focus
   */
  catchUp(now: number): number {
    let n = 0;
    for (const s of this.repos.values()) if (s.nextAt > now && (s.checkedAt === undefined || now - s.checkedAt >= this.opts.idleMs)) { s.nextAt = now; n++; }
    return n;
  }

  configure(opts: Partial<PollOptions>): void { this.opts = { ...POLL_DEFAULTS, ...opts }; }

  /** @req FR:reactor/github-connection/poll.learn */
  learn(repo: string, name: string, ms: number): void {
    const k = lc(`${repo}\n${name}`);
    this.durations.set(k, [...(this.durations.get(k) ?? []), ms].slice(-SAMPLES));
  }

  /** The learned time of a check: the 75th percentile of its samples, so a slow run is not called late. */
  duration(repo: string, name: string): number | undefined {
    const s = [...(this.durations.get(lc(`${repo}\n${name}`)) ?? [])].sort((a, b) => a - b);
    return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * 0.75))] : undefined;
  }

  /** The learned CI run time of a repo, once it has samples. @req FR:reactor/github-connection/poll.runtime */
  repoRuntime(repo: string): RepoRuntime | undefined { return this.runtimes.get(lc(repo)); }

  /**
   * Learns the CI run time of each repo from the check run times the repo reads already return: the average and the 80th percentile.
   * A repo is computed at most once a day. A change tells `onRuntime`, and passes `notify` only past `runtimeChangePct`.
   * @req FR:reactor/github-connection/poll.runtime
   */
  refreshRuntimes(now: number): void {
    const pool = new Map<string, number[]>();
    for (const [k, v] of this.durations) { const repo = k.split('\n')[0]!; pool.set(repo, [...(pool.get(repo) ?? []), ...v]); }
    for (const [repo, xs] of pool) {
      const had = this.runtimes.get(repo);
      if (xs.length < RUNTIME_MIN || (had && now - had.at < DAY_MS)) continue;
      const s = [...xs].sort((a, b) => a - b);
      const to: RepoRuntime = { avg: Math.round(s.reduce((a, b) => a + b, 0) / s.length), p80: s[Math.min(s.length - 1, Math.floor(s.length * 0.8))]!, n: s.length, at: now };
      this.runtimes.set(repo, to);
      // Only a change of whole seconds counts as a change.
      if (had && Math.round(had.p80 / 1000) === Math.round(to.p80 / 1000)) continue;
      const pct = had && had.p80 > 0 ? Math.round((Math.abs(to.p80 - had.p80) / had.p80) * 100) : undefined;
      this.onRuntime?.({ repo, ...(had ? { from: had } : {}), to, ...(pct !== undefined ? { pct } : {}), notify: pct !== undefined && pct > this.opts.runtimeChangePct });
    }
  }

  /** The text of each PR as saved, kept while the PR is unchanged. */
  private readonly texts = new WeakMap<QueueFacts, { checks: unknown; key: string; text: string }>();
  private memoed: object[] = [];
  private rev = 0;

  /** The saved text of each PR, serialized again only when its facts object, its checks list, or its entry changed: the reader replaces facts objects, and the one change in place is a new checks list. */
  private memos(): { text: string }[] {
    const out: { checks: unknown; key: string; text: string }[] = [];
    for (const e of this.prs.values()) {
      if (e.deferred) continue;
      const key = `${e.repo}|${e.meta}|${e.ci}|${e.seenAt}|${e.checked}`;
      let m = this.texts.get(e.facts);
      if (!m || m.checks !== e.facts.checks || m.key !== key) { m = { checks: e.facts.checks, key, text: JSON.stringify({ repo: e.repo, meta: e.meta, ci: e.ci, facts: e.facts, seenAt: e.seenAt, checked: e.checked }) }; this.texts.set(e.facts, m); }
      out.push(m);
    }
    return out;
  }

  /**
   * A number that grows when a saved PR changed, so a read that changed none compares no text.
   * @req NFR:reactor/queue-feed/perf.compare.facts
   */
  prsRev(): number {
    const now = this.memos();
    if (now.length !== this.memoed.length || now.some((m, i) => m !== this.memoed[i])) { this.memoed = now; this.rev++; }
    return this.rev;
  }

  /** The saved PRs as JSON, the same text as `JSON.stringify(state().prs)`. */
  prsText(): string { return `[${this.memos().map((m) => m.text).join(',')}]`; }

  /** What to keep across a restart, apart from the learned times. @req FR:reactor/github-connection/poll.start.state */
  state(): PollState {
    return {
      v: 1,
      prs: [...this.prs.values()].filter((e) => !e.deferred).map(({ repo, meta, ci, facts, seenAt, checked }) => ({ repo, meta, ci, facts, seenAt, checked })),
      repos: [...this.repos.values()].map(({ name, checkedAt, graphAt, nextAt }) => ({ name, nextAt, ...(checkedAt !== undefined ? { checkedAt } : {}), ...(graphAt !== undefined ? { graphAt } : {}) })),
      budget: { ...this.budget },
      ...(Number.isFinite(this.discoveredAt) ? { discoveredAt: this.discoveredAt } : {}),
      ...(this.lastReadAt !== undefined ? { lastReadAt: this.lastReadAt } : {}),
    };
  }

  /**
   * Takes back the state of an earlier run. A repo not due keeps its time; the repos overdue at start are spread over the start spread, the one first due now.
   * A quota that has not reset keeps holding the reads. The search is skipped when it ran within its interval.
   * @req FR:reactor/github-connection/poll.start.state
   * @req FR:reactor/github-connection/poll.start.budget
   */
  restore(s: unknown, now: number): void {
    const o = s as Partial<PollState> | null;
    if (!o || o.v !== 1) return;
    for (const e of Array.isArray(o.prs) ? o.prs : []) if (e && typeof e.repo === 'string' && typeof e.meta === 'string' && e.facts && typeof e.facts.url === 'string') this.prs.set(lc(e.facts.url), { repo: lc(e.repo), meta: e.meta, ci: String(e.ci ?? ''), facts: trimFacts(e.facts), seenAt: Number(e.seenAt) || now, checked: e.checked === true });
    const repos = (Array.isArray(o.repos) ? o.repos : []).filter((r) => r && typeof r.name === 'string' && Number.isFinite(r.nextAt)).sort((a, b) => a.nextAt - b.nextAt);
    const overdue = repos.filter((r) => r.nextAt <= now).length;
    let i = 0;
    for (const r of repos) {
      const nextAt = r.nextAt > now ? r.nextAt : now + Math.floor((i++ * this.opts.startSpreadMs) / Math.max(1, overdue));
      this.repos.set(lc(r.name), { name: r.name, nextAt, idle: 0, ...(Number.isFinite(r.checkedAt) ? { checkedAt: r.checkedAt } : {}), ...(Number.isFinite(r.graphAt) ? { graphAt: r.graphAt } : {}) });
    }
    for (const [res, b] of Object.entries(o.budget ?? {})) if (b && Date.parse(b.resetAt) > now && Number.isFinite(b.remaining) && Number.isFinite(b.limit)) this.budget[res] = b;
    if (typeof o.discoveredAt === 'number' && o.discoveredAt <= now && now - o.discoveredAt < this.opts.discoverMs) this.discoveredAt = o.discoveredAt;
    if (typeof o.lastReadAt === 'number' && o.lastReadAt <= now) this.lastReadAt = o.lastReadAt;
  }

  /** @req FR:reactor/github-connection/poll.learn.keep */
  saved(): PollSaved { return { runtimes: Object.fromEntries(this.runtimes), durations: Object.fromEntries(this.durations), gaps: Object.fromEntries(this.gaps), changedAt: Object.fromEntries(this.changedAt) }; }

  /** The repos to read; a new repo is due at once, and a repo that left takes its PRs with it. */
  setRepos(names: string[], now: number): void {
    const keep = new Set(names.map(lc));
    this.refreshRuntimes(now);
    for (const k of [...this.repos.keys()]) if (!keep.has(k)) this.repos.delete(k);
    for (const [url, e] of [...this.prs]) if (!keep.has(e.repo)) this.prs.delete(url);
    for (const n of names) if (!this.repos.has(lc(n))) this.repos.set(lc(n), { name: n, nextAt: now, idle: 0 });
  }

  /** Adds repos, each due at once; no known repo leaves. @req FR:reactor/github-connection/poll.view.milestone */
  addRepos(names: string[], now: number): void {
    for (const n of names) if (!this.repos.has(lc(n))) this.repos.set(lc(n), { name: n, nextAt: now, idle: 0 });
  }

  nextAt(repo: string): number | undefined { return this.repos.get(lc(repo))?.nextAt; }

  /**
   * When scheduled reads wait for a quota reset: the latest reset of a quota under the reserve.
   * @req FR:reactor/github-connection/poll.budget.guard
   */
  heldUntil(now: number): number | undefined {
    let until: number | undefined;
    for (const res of ['core', 'graphql']) {
      const b = this.budget[res];
      const at = b ? Date.parse(b.resetAt) : NaN;
      if (b && b.remaining < b.limit * this.opts.reserve && at > now) until = Math.max(until ?? 0, at);
    }
    return until;
  }

  /**
   * The repos to read now: every repo on a manual refresh, else those due, and none while the quota is held.
   * @req FR:reactor/github-connection/poll.manual
   * @req FR:reactor/github-connection/poll.budget.guard
   */
  due(now: number, force: boolean): string[] {
    if (force) return [...this.repos.keys()];
    const held = this.heldUntil(now);
    if (held) { for (const s of this.repos.values()) s.nextAt = Math.max(s.nextAt, held); return []; }
    return [...this.repos].filter(([, s]) => s.nextAt <= now).map(([k]) => k);
  }

  name(repo: string): string { return this.repos.get(repo)?.name ?? repo; }

  private running(e: PrEntry): boolean { return RUNNING.has(e.ci) || e.facts.checks.some((c) => c.state === 'pending'); }
  private entriesOf(repo: string): PrEntry[] { return [...this.prs.values()].filter((e) => e.repo === repo); }

  /** Whether a repo needs its GraphQL read whatever the 304 check says: never read, CI running, or the idle cap passed. */
  needsGraph(repo: string, now: number): boolean {
    const s = this.repos.get(repo);
    return !s?.graphAt || now - s.graphAt >= this.opts.maxMs || this.entriesOf(repo).some((e) => this.running(e) || e.deferred);
  }

  /**
   * Compare a repo summary with what is known: PRs to read in full, PRs whose CI to read again, and whether anything changed.
   * @req FR:reactor/github-connection/poll.changed
   * @req FR:reactor/github-connection/poll.changed.closed
   */
  apply(repo: string, list: SummaryNode[], now: number): { full: SummaryNode[]; changed: boolean } {
    const s = this.repos.get(repo);
    // The first read of a repo finds every PR new; that is no change to learn from.
    const known = !!s?.graphAt;
    if (s) s.graphAt = now;
    const full: SummaryNode[] = [];
    let changed = false;
    const seen = new Set<string>();
    for (const n of list) {
      const url = lc(String(n.url));
      seen.add(url);
      const e = this.prs.get(url);
      if (!e || e.meta !== metaOf(n)) { full.push(n); changed = true; continue; }
      if (e.ci !== ciOf(n)) { e.ci = ciOf(n); e.checked = false; e.seenAt = now; changed = true; }
    }
    for (const e of this.entriesOf(repo)) if (!seen.has(lc(e.facts.url))) { this.prs.delete(lc(e.facts.url)); changed = true; }
    if (changed && known) this.noteChange(repo, now);
    return { full, changed };
  }

  /** Leaves the full read of a PR for a later pass; the PR shows with what is known, and the repo is checked again soon. @req FR:reactor/github-connection/poll.pace */
  defer(repo: string, n: SummaryNode, now: number): void {
    this.store(repo, n, undefined, now);
    const e = this.prs.get(lc(String(n.url)));
    if (e) e.deferred = true;
  }

  /** Keep the full facts of one PR from its summary. */
  store(repo: string, n: SummaryNode, facts: QueueFacts | undefined, now: number): void {
    const url = lc(String(n.url));
    const old = this.prs.get(url);
    // A failed full read keeps the old facts, or basic ones, and is tried again on the next read.
    if (!facts) { this.prs.set(url, old ? { ...old, meta: '' } : { repo, meta: '', ci: ciOf(n), facts: lightOf(this.name(repo), n), seenAt: now, checked: true }); return; }
    this.prs.set(url, { repo, meta: metaOf(n), ci: ciOf(n), facts, seenAt: now, checked: false });
  }

  /** Track one PR with known facts and CI rollup state, as a read does. */
  track(repo: string, facts: QueueFacts, rollup: string, now: number): void {
    this.prs.set(lc(facts.url), { repo: lc(repo), meta: '', ci: rollup, facts, seenAt: now, checked: true });
  }

  /** Put new facts of one PR in place, for example after a one-PR read; a PR that is gone leaves. */
  replace(url: string, facts: QueueFacts | undefined): void {
    const e = this.prs.get(lc(url));
    if (!facts) { this.prs.delete(lc(url)); return; }
    if (e) e.facts = facts;
  }

  /** PRs whose CI to read: kept, read in full, and with no good CI read for the current rollup. */
  unchecked(keep: (f: QueueFacts) => boolean): PrEntry[] { return [...this.prs.values()].filter((e) => !e.checked && !e.facts.unread && keep(e.facts)); }

  facts(exclude: string[]): QueueFacts[] { return [...this.prs.values()].filter((e) => !repoExcluded(e.facts.repo, exclude)).map((e) => e.facts); }

  /**
   * Set the next check of a repo after it was checked.
   * @req FR:reactor/github-connection/poll.due.ci
   * @req FR:reactor/github-connection/poll.due.ci.late
   * @req FR:reactor/github-connection/poll.due.idle
   * @req FR:reactor/github-connection/poll.due.never
   * @req FR:reactor/github-connection/poll.due.quiet
   * @req FR:reactor/github-connection/poll.due.active
   * @req FR:reactor/github-connection/poll.due.jitter
   */
  schedule(repo: string, now: number, changed: boolean): void {
    const s = this.repos.get(lc(repo));
    if (!s) return;
    const o = this.opts;
    s.checkedAt = now;
    s.idle = changed ? 0 : s.idle + 1;
    const finishes = this.entriesOf(lc(repo)).filter((e) => this.running(e)).flatMap((e) => {
      const pending = e.facts.checks.filter((c) => c.state === 'pending');
      // The learned run time of the repo replaces the fixed guess. @req FR:reactor/github-connection/poll.runtime
      const guess = this.repoRuntime(e.facts.repo)?.p80 ?? o.ciDefaultMs;
      if (!pending.length) return [e.seenAt + guess];
      return pending.map((c) => { const at = Date.parse(c.startedAt ?? ''); return (Number.isFinite(at) ? at : e.seenAt) + (this.duration(e.facts.repo, c.name) ?? guess); });
    });
    // The first check after a change is on the start rung; a quiet repo then skips to its learned rung.
    let delay = s.idle === 0 ? this.rung(0) : this.rung(Math.max(this.quietRung(s.name), this.rungOf(s.idle)));
    // An agent or running CI keeps the repo on the start rung; CI may call for a check sooner.
    if (this.active.has(lc(repo)) || finishes.length) delay = Math.min(delay, this.rung(0));
    if (finishes.length) {
      const first = Math.min(...finishes);
      delay = Math.min(delay, first > now ? Math.max(o.fastFloorMs, first - now) : Math.min(o.lateCapMs, Math.max(o.fastFloorMs, (now - first) / 2)));
    }
    // A read that left PRs for a later pass goes on soon. @req FR:reactor/github-connection/poll.pace
    if (this.entriesOf(lc(repo)).some((e) => e.deferred)) delay = Math.min(delay, o.paceMs);
    // The max is a hard limit, so the spread only shortens a check on the top rung.
    s.nextAt = now + Math.min(o.maxMs, Math.round(delay * (1 + (this.random() * 2 - 1) * 0.1)));
  }

  /** @req FR:reactor/github-connection/poll.view */
  view(): PollView {
    const iso = (t: number) => new Date(t).toISOString();
    const held = this.heldUntil(this.now());
    return {
      repos: [...this.repos].map(([k, s]) => ({ repo: s.name, ...(s.checkedAt !== undefined ? { checkedAt: iso(s.checkedAt) } : {}), nextAt: iso(s.nextAt), running: this.entriesOf(k).filter((e) => this.running(e)).length })),
      budget: { ...this.budget },
      ...(held ? { heldUntil: iso(held) } : {}),
      ...(Number.isFinite(this.discoveredAt) ? { discoveredAt: iso(this.discoveredAt) } : {}),
    };
  }
}

export interface PolledRead { user: string; owners: string[]; keep: (f: QueueFacts) => boolean; onStep?: (s: ReadStep) => void; scope?: ReadScope; /** A manual refresh: search and read every repo now. */ force?: boolean; /** The milestones selected: a manual refresh of the view also reads every repo with a PR in one. */ milestones?: string[]; /** The PRs in view (`owner/repo#n`): a manual refresh reads only their repos, with no search, and reads the changed PRs of the view first. @req FR:reactor/github-connection/poll.view.scope */ view?: string[] }

/**
 * One read of the due repos. A rate limit stops it, so the host holds; any other failure of one PR keeps that PR as it was.
 * @req FR:reactor/github-connection/poll.repo
 * @req FR:reactor/github-connection/poll.gate
 * @req FR:reactor/github-connection/poll.gate.skip
 * @req FR:reactor/github-connection/poll.discover
 * @req FR:reactor/github-connection/poll.changed
 * @req FR:reactor/github-connection/poll.manual
 * @req FR:reactor/github-connection/step.report
 */
export async function readFactsPolled(gh: GitHub, poll: Poller, r: PolledRead): Promise<QueueFacts[]> {
  const onStep = r.onStep ?? (() => undefined);
  const exclude = r.scope?.exclude ?? [];
  const force = !!r.force;
  const now = poll.now();
  // The repos and the PR pages of the view. @req FR:reactor/github-connection/poll.view.scope
  const scoped = force && r.view && r.view.length ? { repos: new Set(r.view.map((k) => lc(k.slice(0, k.indexOf('#'))))), urls: new Set(r.view.map((k) => `https://github.com/${lc(k.slice(0, k.indexOf('#')))}/pull/${k.slice(k.indexOf('#') + 1)}`)) } : undefined;
  gh.observe ??= (repo, name, ms) => poll.learn(repo, name, ms);
  // A held quota waits for its reset before it searches too.
  const discover = async (quiet: boolean): Promise<void> => {
    const plan = searchPlan(r.user, r.owners, r.scope);
    const found = new Map<string, string>();
    // One search at a time, by GraphQL: the REST search allows 30 requests a minute, and one discovery used all of them. @req FR:reactor/github-connection/poll.discover.graphql
    for (const [i, { q, who }] of plan.entries()) { if (!quiet) onStep({ step: 'list', owner: who, n: i + 1, of: plan.length }); for (const name of await gh.searchRepoNames(q)) found.set(lc(name), name); }
    poll.setRepos([...found.values()].filter((x) => !repoExcluded(x, exclude)), now);
    poll.discoveredAt = now;
  };
  const wantDiscover = (force && !scoped) || (!poll.heldUntil(now) && now - poll.discoveredAt >= poll.opts.discoverMs && !(force && scoped));
  // A discovery that is due while the repos are known runs after the read, so it never stretches the read. A first read, and a manual refresh, wait for it. @req FR:reactor/github-connection/poll.discover.after
  const after = wantDiscover && !force && poll.known() > 0;
  if (poll.discovering && (force || !after)) await poll.discovering;
  if (wantDiscover && !after) await discover(false);
  // The milestones can hold PRs that a filter hides, or in a repo not on the board: one search for each owner and milestone. @req FR:reactor/github-connection/poll.view.milestone
  if (scoped && r.milestones?.length && !poll.heldUntil(now)) {
    const found: string[] = [];
    for (const m of r.milestones) for (const o of r.owners.length ? r.owners : [r.user]) found.push(...await gh.searchRepoNames(milestoneQuery(o, m)));
    const add = found.filter((x) => !repoExcluded(x, exclude));
    poll.addRepos(add, now);
    for (const x of add) scoped.repos.add(lc(x));
  }
  const due = poll.due(now, force).filter((k) => !repoExcluded(k, exclude) && (!scoped || scoped.repos.has(lc(k))));
  const graph: string[] = [];
  // Many repos due at once are read with one search for all of them, with no check of each. @req FR:reactor/github-connection/poll.mass
  const mass = due.length >= poll.opts.massMin;
  await pool(mass ? [] : due, 6, async (k) => {
    if (force) { graph.push(k); return; }
    const moved = await gh.latestChanged(poll.name(k));
    if (moved || poll.needsGraph(k, now)) graph.push(k);
  });
  // Keep the order of the due list, so groups are stable.
  // The repos of the PRs in view go first, so the first groups answer what the owner looks at. @req FR:reactor/github-connection/poll.view.first
  const inView = new Set((r.view ?? []).map((k) => lc(k.slice(0, k.indexOf('#')))));
  const base = mass ? due : due.filter((k) => graph.includes(k));
  const ordered = inView.size ? [...base.filter((k) => inView.has(lc(k))), ...base.filter((k) => !inView.has(lc(k)))] : base;
  const names = ordered.map((k) => poll.name(k));
  const onGroup = (n: number, of: number) => onStep({ step: 'read', n, of });
  const sums = mass ? await gh.searchSummaries(names, onGroup) : await gh.repoSummaries(names, poll.opts.groupSize, onGroup);
  const full: { repo: string; n: SummaryNode }[] = [];
  const changed = new Set<string>();
  for (const k of ordered) {
    const list = sums.get(k);
    if (!list) continue;
    const d = poll.apply(k, list, now);
    if (d.changed) changed.add(k);
    full.push(...d.full.map((n) => ({ repo: k, n })));
  }
  onStep({ step: 'detail', of: full.length, n: 0 });
  let done = 0;
  let read = new Map<string, QueueFacts>();
  // The PRs in view first, in their own call, so they land before the rest. @req FR:reactor/github-connection/poll.view.scope
  const first = scoped ? full.filter((x) => scoped.urls.has(lc(String(x.n.url)))) : [];
  const rest = scoped ? full.filter((x) => !first.includes(x)) : full;
  // A pass reads at most `fullPerRead` PRs in full, the PRs in view first; the rest wait, and a low quota stops the pass. @req FR:reactor/github-connection/poll.pace
  let room = poll.opts.fullPerRead;
  const later = new Set<SummaryNode>();
  for (const part of [first, rest]) {
    const take = poll.heldUntil(poll.now()) ? 0 : room;
    for (const x of part.slice(take)) later.add(x.n);
    const now1 = part.slice(0, take);
    room -= now1.length;
    if (!now1.length) continue;
    try { for (const [k, v] of await gh.hydrate(now1.map((x) => String(x.n.id)), (got) => onStep({ step: 'detail', of: full.length, n: done + got }))) read.set(k, v); done += now1.length; } catch (e) { if (e instanceof RateLimitError) throw e; }
  }
  for (const { repo, n } of full) { if (later.has(n)) poll.defer(repo, n, now); else poll.store(repo, n, read.get(lc(String(n.url))), now); }
  // CI of many PRs in one request for each 20; a PR with no answer, or with more than 100 checks, is read on its own. @req FR:reactor/github-connection/read.ci.batch
  const todo = poll.unchecked(r.keep);
  let batch = new Map<string, PrCheck[]>();
  if (todo.length && !poll.heldUntil(poll.now())) {
    try { batch = await gh.checksBatch(todo.map((e) => ({ repo: e.facts.repo, number: e.facts.number }))); } catch (err) { if (err instanceof RateLimitError) throw err; }
  }
  await pool(todo, 6, async (e) => {
    if (poll.heldUntil(poll.now())) return;
    const got = batch.get(`${lc(e.facts.repo)}#${e.facts.number}`);
    if (got) { e.facts.checks = got; e.checked = true; return; }
    try { e.facts.checks = await gh.checks(e.facts.repo, e.facts.headOid); e.checked = true; } catch (err) { if (err instanceof RateLimitError) throw err; e.facts.checks = UNKNOWN_CI; }
  });
  for (const k of due) poll.schedule(k, now, changed.has(k));
  poll.lastReadAt = poll.now();
  if (after && !poll.discovering) {
    // A failure of the later discovery leaves it due, so the next read tries again; a rate limit shows in the next read.
    poll.discovering = discover(true).catch(() => undefined).finally(() => { poll.discovering = undefined; });
  }
  return poll.facts(exclude);
}
