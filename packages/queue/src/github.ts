/**
 * GitHub read: token lookup, a paged PR search, and CI read apart from it. The token never leaves this module.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { repoExcluded } from './exclude';
import { FLAG_KINDS, flagOfLabel, type FlagKind, type PrCheck, type PrComment, type QueueFacts, type PrThread, type ReadStep } from './schema';

/**
 */
export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; headers?: { get(name: string): string | null }; json(): Promise<unknown> }>;

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
/**
 * GitHub says no more reads until `resetAt`. Never retried.
 * @req FR:reactor/github-connection/limit.stop
 */
/** Which limit hit: the quota of a resource (`primary`), or a burst or abuse limit (`secondary`). @req FR:reactor/github-connection/limit.which */
export interface RateLimitInfo { kind: 'primary' | 'secondary'; resource?: string; remaining?: number }
export class RateLimitError extends Error {
  constructor(readonly resetAt: Date, readonly info: RateLimitInfo = { kind: 'primary' }) { super(`GitHub rate limit reached. Retry at ${hhmm(resetAt)}.`); }
}
/** A request that gets no answer in this time ends, so no read hangs for good. @req FR:reactor/github-connection/read.timeout */
export const FETCH_TIMEOUT_MS = 30_000;
export type RunGh = (args: string[]) => Promise<string>;

export const runGh: RunGh = (args) => new Promise((ok, fail) => {
  execFile('gh', args, { maxBuffer: 16 * 1024 * 1024 }, (e, out) => (e ? fail(new Error('gh failed. Run `gh auth login`.')) : ok(String(out))));
});

/**
 * `GITHUB_TOKEN`, then `gh auth token`; a clear message when there is none.
 * @req FR:reactor/github-connection/auth.token
 * @req FR:reactor/github-connection/auth.token.private
 * @req FR:reactor/github-connection/auth.token.private.output
 * @req FR:reactor/github-connection/auth.token.missing
 */
export async function getToken(env: NodeJS.ProcessEnv = process.env, gh: RunGh = runGh): Promise<string> {
  if (env.GITHUB_TOKEN?.trim()) return env.GITHUB_TOKEN.trim();
  const t = (await gh(['auth', 'token'])).trim();
  if (!t) throw new Error('No GitHub token. Set GITHUB_TOKEN or run `gh auth login`.');
  return t;
}

const PAGE = 10;
/**
 * Statuses worth another try. A rate limit is never one of them.
 * @req FR:reactor/github-connection/limit.stop.retry
 */
const RETRY_STATUS = new Set([502, 503, 504]);
const MAX_PRS = 500;
/** The REST search returns at most this many results for one query. */
const SEARCH_CAP = 1000;
/** The long lists of one PR. A list longer than its first window is read to the end, never cut. */
const LISTS = {
  reviews: { dir: 'last', size: 30, sel: 'state body url author { __typename login } commit { oid } comments(first: 20) { nodes { path body } }' },
  comments: { dir: 'last', size: 20, sel: 'body url createdAt author { __typename login }' },
  reviewThreads: { dir: 'first', size: 30, sel: 'id isResolved isOutdated head: comments(first: 1) { nodes { state body url databaseId createdAt author { __typename login } } } comments(last: 3) { nodes { state body url databaseId createdAt author { __typename login } } }' },
  files: { dir: 'first', size: 100, sel: 'path additions deletions' },
} as const;
type ListName = keyof typeof LISTS;
const PAGE_INFO = 'pageInfo { hasNextPage hasPreviousPage startCursor endCursor }';
const listOf = (name: ListName, size: number = LISTS[name].size, cursor = '') => `${name}(${LISTS[name].dir}: ${size}${cursor}) { ${PAGE_INFO} nodes { ${LISTS[name].sel} } }`;
const FIELDS = `
    id url number title isDraft createdAt updatedAt body baseRefName headRefName headRefOid mergeable mergeStateStatus reviewDecision
    milestone { title dueOn closed }
    timelineItems(last: 30, itemTypes: [LABELED_EVENT]) { nodes { ... on LabeledEvent { createdAt label { name } } } }
    repository { nameWithOwner }
    author { __typename login }
    isCrossRepository
    labels(first: 30) { nodes { name color } }
    assignees(first: 10) { nodes { login } }
    reviewRequests(first: 10) { nodes { requestedReviewer { ... on User { login } } } }
    ${(Object.keys(LISTS) as ListName[]).map((n) => listOf(n)).join('\n    ')}
    commits(last: 1) { nodes { commit { committedDate } } }`;
/** The checks of the head commit of one PR, for one aliased field of a batch. */
const CHECKS = 'commits(last: 1) { nodes { commit { oid statusCheckRollup { contexts(first: 100) { pageInfo { hasNextPage } nodes { __typename ... on CheckRun { name status conclusion startedAt completedAt detailsUrl permalink } ... on StatusContext { context state targetUrl } } } } } } }';
const HYDRATE = `query($ids: [ID!]!) { nodes(ids: $ids) { ... on PullRequest { ${FIELDS} } } }`;

type Node = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const nodes = (x: Node | undefined): Node[] => x?.nodes ?? [];
/** A login with the `[bot]` suffix for a bot: GraphQL leaves it off, REST has it. @req FR:reactor/github-connection/read.bot-login */
export const loginOf = (a: Node | null | undefined): string => {
  const l = String(a?.login ?? '');
  return l && a?.__typename === 'Bot' && !/\[bot\]$/i.test(l) ? `${l}[bot]` : l;
};
/** The most text kept of what no rule reads: a review, and a thread that is resolved or outdated. @req NFR:reactor/queue-feed/perf.facts */
const CAP = 500;
/** The most text kept of a comment in a resolved or outdated thread: no rule reads it, so it stays a short note. */
const SPENT = 200;
const cap = (t: string, n = CAP): string => (t.length > n ? t.slice(0, n) : t);
/** Facts saved by an older run, cut to the same cap, so the first save after an upgrade is small. */
export function trimFacts(f: QueueFacts): QueueFacts {
  const fat = f.reviews.some((r) => (r.body?.length ?? 0) > CAP) || (f.threads ?? []).some((t) => (t.resolved || t.outdated) && (t.lastBody.length > SPENT || (t.comments ?? []).some((c) => c.body.length > SPENT)));
  // Facts with nothing to cut stay the same object, so what is kept of them stays valid.
  if (!fat) return f;
  return {
    ...f,
    reviews: f.reviews.map((r) => (r.body && r.body.length > CAP ? { ...r, body: cap(r.body) } : r)),
    ...(f.threads ? { threads: f.threads.map((t) => (t.resolved || t.outdated) ? { ...t, lastBody: cap(t.lastBody, SPENT), ...(t.comments ? { comments: t.comments.map((c) => ({ ...c, body: cap(c.body, SPENT) })) } : {}) } : t) } : {}),
  };
}
const comment = (c: Node): PrComment => ({ author: loginOf(c.author), body: c.body ?? '', url: c.url, at: c.createdAt });

/** When the WIP label was last added, from the label events of a PR node. */
const wipAtOf = (n: Node): { wipAt?: string } => {
  const at = nodes(n.timelineItems).filter((e) => /wip/i.test(String(e.label?.name ?? ''))).map((e) => String(e.createdAt)).sort().pop();
  return at ? { wipAt: at } : {};
};

/**
 * One GraphQL PR node to facts; CI comes later.
 * @req FR:reactor/github-connection/read.output
 * @req FR:reactor/github-connection/read.sources
 * @req FR:reactor/github-connection/read.review
 */
export function factsOf(n: Node): QueueFacts {
  // The comments of a review not yet submitted are private: they count toward no thread, gate, or group. @req FR:reactor/queue/rows.blockers.unsubmitted
  const sent = (c: Node) => c.state !== 'PENDING';
  const threads: PrThread[] = nodes(n.reviewThreads).filter((t) => { const c = [...nodes(t.head), ...nodes(t.comments)]; return !c.length || c.some(sent); }).map((t) => {
    const spent = !!t.isResolved || !!t.isOutdated;
    // The first comment leads, so a thread names who started it even when it has more than three comments. @req FR:reactor/queue/rows.blockers.marker
    const lastN = nodes(t.comments).filter(sent);
    const head = nodes(t.head).filter(sent)[0];
    const all = head && !lastN.some((c) => c.url === head.url) ? [head, ...lastN] : lastN;
    const cs = all.map(comment).map((c) => (spent ? { ...c, body: cap(c.body, SPENT) } : c));
    const last = cs[cs.length - 1];
    return { ...(t.id ? { nodeId: String(t.id) } : {}), resolved: !!t.isResolved, ...(t.isOutdated ? { outdated: true } : {}), lastAuthor: last?.author ?? '', lastBody: last?.body ?? '', url: last?.url, comments: cs };
  });
  const pending = nodes(n.reviews).find((r) => r.state === 'PENDING');
  return {
    url: n.url, repo: n.repository.nameWithOwner, number: n.number, title: n.title, author: loginOf(n.author), draft: !!n.isDraft, ...(n.isCrossRepository ? { fork: true } : {}),
    createdAt: n.createdAt, updatedAt: n.updatedAt, ...(n.baseRefName ? { baseRef: n.baseRefName } : {}), ...(n.headRefName ? { headRef: n.headRefName } : {}), headOid: n.headRefOid ?? '', headAt: nodes(n.commits)[0]?.commit?.committedDate, body: n.body ?? '',
    labels: nodes(n.labels).map((l) => l.name), labelColors: Object.fromEntries(nodes(n.labels).filter((l) => l.color).map((l) => [l.name, l.color as string])), assignees: nodes(n.assignees).map((a) => a.login),
    requested: nodes(n.reviewRequests).flatMap((r) => (r.requestedReviewer?.login ? [r.requestedReviewer.login] : [])),
    ...(pending ? { pendingReview: { url: pending.url ?? n.url, body: pending.body ?? '', comments: nodes(pending.comments).map((c) => ({ path: c.path, body: c.body })) } } : {}),
    reviews: nodes(n.reviews).filter((r) => r.state !== 'PENDING').map((r) => ({ author: loginOf(r.author), state: r.state, body: cap(r.body ?? ''), commitOid: r.commit?.oid })),
    ...(n.milestone ? { milestone: { name: n.milestone.title, ...(n.milestone.dueOn ? { dueOn: n.milestone.dueOn } : {}), ...(n.milestone.closed ? { closed: true } : {}) } } : {}),
    ...wipAtOf(n),
    ...(n.reviewDecision ? { reviewDecision: String(n.reviewDecision) } : {}),
    ...(n.mergeStateStatus ? { mergeState: String(n.mergeStateStatus) } : {}),
    mergeable: n.mergeable ?? 'UNKNOWN', checks: [], threads, comments: nodes(n.comments).map(comment),
    files: nodes(n.files).map((f) => ({ path: f.path, additions: f.additions, deletions: f.deletions })),
  };
}

/** What the REST search gives for one PR; the node id is for the full read. */
export type LightPr = QueueFacts & { nodeId: string };
const lightOf = (i: Node): LightPr => ({
  nodeId: i.node_id, url: i.html_url, repo: String(i.repository_url).replace('https://api.github.com/repos/', ''), number: i.number, title: i.title,
  author: loginOf({ login: i.user?.login, __typename: i.user?.type }), draft: !!i.draft, createdAt: i.created_at, updatedAt: i.updated_at, headOid: '', body: i.body ?? '',
  labels: ((i.labels ?? []) as Node[]).map((l) => l.name), assignees: ((i.assignees ?? []) as Node[]).map((a) => a.login),
  requested: [], reviews: [], mergeable: 'UNKNOWN', checks: [],
  ...(i.milestone ? { milestone: { name: String(i.milestone.title), ...(i.milestone.due_on ? { dueOn: String(i.milestone.due_on) } : {}), ...(i.milestone.state === 'closed' ? { closed: true } : {}) } } : {}),
});

/** An advisory check informs and never blocks, so its failure is not a failing check. */
const isAdvisory = (name: unknown) => /\badvisory\b/i.test(String(name));

/**
 * Check runs to checks. Pending is any run not completed; a cancelled or stale run was replaced, so it is skipped.
 * @req FR:reactor/queue/rows.stalled
 */
export function checksOf(runs: Node[]): PrCheck[] {
  return runs.map((r) => {
    const c = r.conclusion as string | null;
    const state: PrCheck['state'] = r.status !== 'completed' ? 'pending'
      : c === 'success' ? 'pass' : c === 'neutral' || c === 'skipped' || c === 'cancelled' || c === 'stale' ? 'skip' : c === 'action_required' ? 'action' : 'fail';
    const url = r.html_url ?? r.details_url;
    return { name: r.name, state: state === 'fail' && isAdvisory(r.name) ? 'skip' : state, startedAt: r.started_at, ...(url ? { url: String(url) } : {}) };
  });
}

/** Legacy commit statuses to checks. @req FR:reactor/github-connection/read.ci.link */
export function statusesOf(list: Node[]): PrCheck[] {
  return list.map((s) => ({ name: s.context, state: s.state === 'success' ? 'pass' : s.state === 'pending' ? 'pending' : isAdvisory(s.context) ? 'skip' : 'fail', ...(s.target_url ? { url: String(s.target_url) } : {}) }));
}

/**
 * Status 429, or 403 with no quota left or a `Retry-After`, is a rate limit.
 * @req FR:reactor/github-connection/limit.signal
 */
const isRateLimit = (status: number, h: (n: string) => string | null): boolean => status === 429 || (status === 403 && (h('x-ratelimit-remaining') === '0' || !!h('retry-after')));

/**
 * A 403 whose body names a secondary (abuse) rate limit, which GitHub may send with no rate-limit headers.
 * @req FR:reactor/github-connection/limit.signal
 */
const secondaryLimit = async (res: { ok: boolean; status: number; json(): Promise<unknown> }): Promise<boolean> => {
  if (res.status !== 403) return false;
  try { return /secondary rate limit|abuse detection/i.test(String(((await res.json()) as Node)?.message ?? '')); } catch { return false; }
};

/**
 * A GraphQL answer that carries a rate limit error is a rate limit.
 * @req FR:reactor/github-connection/limit.signal
 */
/** An error that says one node cannot be read (gone or forbidden) and sits on a node that came back null. */
const goneNode = (e: Node, list: unknown): boolean => (e?.type === 'NOT_FOUND' || e?.type === 'FORBIDDEN') && Array.isArray(e.path) && e.path.length === 2 && e.path[0] === 'nodes' && typeof e.path[1] === 'number' && Array.isArray(list) && (list as unknown[])[e.path[1]] == null;
const graphqlLimited = (r: Node): boolean => !!r?.errors?.some((e: Node) => e.type === 'RATE_LIMITED' || /rate limit/i.test(String(e.message ?? '')));

/** REST answers by URL, kept with their ETag so a repeat read can be conditional. */
export type EtagCache = Map<string, { etag: string; json: unknown; /** The rough size of the answer, in bytes. */ bytes?: number }>;
/** The most bytes of answers the store keeps; the oldest go first. @req FR:reactor/github-connection/read.cond.store */
export const MAX_ETAG_BYTES = 64 * 1024 * 1024;
/** The entries of the store and their rough size in MB. @req FR:reactor/sweep-driver/memory */
export const etagStats = (c: EtagCache): { entries: number; approxMB: number } => { let b = 0; for (const e of c.values()) b += e.bytes ?? 0; return { entries: c.size, approxMB: Math.round((b / 1048576) * 10) / 10 }; };
/** The quota GitHub reported last, by rate-limit resource (`core`, `graphql`, `search`). */
export type RateBudget = Record<string, { remaining: number; limit: number; resetAt: string }>;
/** One open PR of a repo summary: the fields that show a change. */
export type SummaryNode = Node;
/** The fields of one PR in a repo summary. */
const SUMMARY = 'id url number title createdAt updatedAt headRefOid isDraft mergeable mergeStateStatus reviewDecision author { __typename login } labels(first: 30) { nodes { name color } } reviewThreads(first: 100) { nodes { isResolved } } commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }';
const SUMMARY_PAGE = 100;
/** The most requests of one client in flight at once. @req FR:reactor/github-connection/read.concurrency */
const MAX_IN_FLIGHT = 4;
/** The most pages of 100 files that one PR reads. */
const MAX_FILE_PAGES = 10;
/** The share of a quota that must be left for reads to go without a wait. */
const HEALTHY_QUOTA = 0.3;
/** How long reads keep the full gap after a secondary limit. */
const HOT_MS = 10 * 60_000;
/** The most characters of `repo:` qualifiers in one search; GitHub documents 256 for a whole query. */
const MASS_QUERY = 240;
const prsOf = (after?: string) => `pullRequests(states: OPEN, first: ${SUMMARY_PAGE}, orderBy: {field: UPDATED_AT, direction: DESC}${after ? `, after: ${JSON.stringify(after)}` : ''}) { pageInfo { hasNextPage endCursor } nodes { ${SUMMARY} } }`;
const repoOf = (alias: string, repo: string, after?: string) => { const [owner, name] = repo.split('/'); return `${alias}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${prsOf(after)} }`; };
/** Counts of one read's REST and GraphQL requests, and of those GitHub answered 304. Filled by the `GitHub` that gets it. */
/** The counts of one read; the optional fields time it, so a slow read names its cause. @req FR:reactor/github-connection/read.time */
export interface ReadStats { requests: number; notModified: number; requestMs?: number; paceMs?: number; retries?: number; slowMs?: number; slow?: string }
const MAX_ETAGS = 5000;
/** An `owner/repo` name that is safe to put in a query. */
const REPO_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/**
 * @req FR:reactor/github-connection/read.retry
 * @req FR:reactor/github-connection/read.cond
 * @req FR:reactor/github-connection/read.cond.reuse
 * @req FR:reactor/github-connection/read.cond.account
 * @req FR:reactor/github-connection/read.cond.count
 * @req FR:reactor/github-connection/limit.stop
 */
export class GitHub {
  /**
   * The requests in flight at once, for every caller of this client. A 5xx answer halves it, down to one; eight clean answers in a row raise it again, up to the most.
   * @req FR:reactor/github-connection/read.concurrency
   */
  private cap = MAX_IN_FLIGHT;
  private maxCap = MAX_IN_FLIGHT;
  private inFlight = 0;
  private clean = 0;
  private readonly line: (() => void)[] = [];
  /** Sets the most requests in flight; one makes every read serial. */
  setConcurrency(n: number): void { this.maxCap = Math.max(1, Math.trunc(n)); this.cap = Math.min(this.cap, this.maxCap); }
  private async slot<T>(work: () => Promise<T>): Promise<T> {
    while (this.inFlight >= this.cap) await new Promise<void>((ok) => this.line.push(ok));
    this.inFlight++;
    try { return await work(); } finally { this.inFlight--; this.line.shift()?.(); }
  }
  private settle(ok: boolean): void {
    if (!ok) { this.clean = 0; this.cap = Math.max(1, Math.floor(this.cap / 2)); return; }
    if (++this.clean >= 8 && this.cap < this.maxCap) { this.cap++; this.clean = 0; }
  }
  /** When the last search request began, for pacing. */
  private searchAt = 0;
  /** The quota GitHub reported last for each resource, kept here even when the caller keeps none. */
  private readonly seen = new Map<string, { remaining: number; limit: number }>();
  /** Until when reads pace at the full gap, after a secondary limit. */
  private hotUntil = 0;
  /**
   * Waits for the next free search slot. The slot is taken before the wait, so parallel callers queue and never burst.
   * The gap is zero while more than 30 percent of the quota of the resource is left and no secondary limit came lately; it is full when the quota is low or not known yet.
   * @req FR:reactor/github-connection/read.pace.adaptive
   */
  private async pace(fullGapMs: number, resource: string): Promise<void> {
    const q = this.seen.get(resource);
    const healthy = !!q && q.limit > 0 && q.remaining / q.limit >= HEALTHY_QUOTA && Date.now() >= this.hotUntil;
    const gapMs = healthy ? 0 : fullGapMs;
    const at = Math.max(Date.now(), this.searchAt + gapMs);
    this.searchAt = at;
    const wait = at - Date.now();
    if (wait > 0) { await new Promise((r) => setTimeout(r, wait)); if (this.stats && this.stats.paceMs !== undefined) this.stats.paceMs += wait; }
  }
  /** Told the time of each completed check run, by repo and check name. */
  observe?: (repo: string, name: string, ms: number) => void;
  constructor(private readonly token: string, private readonly fetchFn: Fetch, private readonly retryMs = 500, private readonly etags: EtagCache = new Map(), private readonly searchGapMs = 2100, private readonly stats?: ReadStats, private readonly budget?: RateBudget) {
    // An answer is kept per sign-in, so another account never reads the first one's saved answer.
    this.scope = createHash('sha256').update(token).digest('hex').slice(0, 12);
  }
  private readonly scope: string;

  private async call(url: string, body?: unknown): Promise<unknown> {
    return (await this.request(url, body)).json;
  }

  /**
   * Keep the quota that GitHub reports with an answer.
   * @req FR:reactor/github-connection/poll.budget
   */
  /** The clock of GitHub minus this clock, from the `Date` of the last answer; zero until one is seen. */
  private skewMs = 0;
  private track(h: (n: string) => string | null, graphql: boolean): void {
    const sent = Date.parse(h('date') ?? '');
    if (Number.isFinite(sent)) { const gap = sent - Date.now(); this.skewMs = Math.abs(gap) > 5000 ? gap : 0; }
    const remaining = Number(h('x-ratelimit-remaining'));
    const limit = Number(h('x-ratelimit-limit'));
    const reset = Number(h('x-ratelimit-reset'));
    if (h('x-ratelimit-remaining') !== null && Number.isFinite(remaining) && limit > 0) this.seen.set(h('x-ratelimit-resource') || (graphql ? 'graphql' : 'core'), { remaining, limit });
    if (!this.budget || !Number.isFinite(remaining) || h('x-ratelimit-remaining') === null || !(limit > 0)) return;
    this.budget[h('x-ratelimit-resource') || (graphql ? 'graphql' : 'core')] = { remaining, limit, resetAt: new Date(reset > 0 ? reset * 1000 : Date.now()).toISOString() };
  }

  private async request(url: string, body?: unknown): Promise<{ json: unknown; notModified: boolean }> {
    let res;
    // A REST read made before is sent with its stored ETag; GitHub answers 304 and does not count it against the quota.
    const key = `${this.scope} ${url}`;
    const known = body ? undefined : this.etags.get(key);
    const began = Date.now();
    for (let attempt = 0; ; attempt++) {
      res = await this.slot(() => this.fetchFn(url, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'catalyst-queue', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(known ? { 'If-None-Match': known.etag } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      }));
      this.settle(res.ok || !RETRY_STATUS.has(res.status));
      if (res.ok || !RETRY_STATUS.has(res.status) || attempt >= 2) break;
      if (this.stats && this.stats.retries !== undefined) this.stats.retries++;
      await new Promise((r) => setTimeout(r, this.retryMs * (attempt + 1)));
    }
    const h = (n: string) => res.headers?.get(n) ?? null;
    if (this.stats) {
      this.stats.requests++;
      if (res.status === 304) this.stats.notModified++;
      if (this.stats.requestMs !== undefined) {
        const ms = Date.now() - began;
        this.stats.requestMs += ms;
        // The slowest request, by its path and never its query or body.
        if (ms > (this.stats.slowMs ?? 0)) { this.stats.slowMs = ms; try { const u = new URL(url); this.stats.slow = body ? `graphql ${String((body as { query?: string }).query ?? '').replace(/\s+/g, ' ').slice(0, 24)}` : u.pathname.replace(/^\/repos\/[^/]+\/[^/]+/, '').replace(/\d+/g, 'N') || u.pathname; } catch { /* no address */ } }
      }
    }
    this.track(h, !!body);
    if (res.status === 304 && known) return { json: known.json, notModified: true };
    const primary = isRateLimit(res.status, h);
    const burst = !primary && (await secondaryLimit(res));
    if (primary || burst) throw this.limited(h, burst);
    // The status is safe to report; the request headers are not.
    if (!res.ok) throw new Error(`GitHub request failed (${res.status}).`);
    const json = await res.json();
    // A GraphQL rate limit arrives as a 200 with errors; it carries the same reset headers.
    if (graphqlLimited(json as Node)) throw this.limited(h);
    const etag = body ? null : h('etag');
    if (etag) { let bytes = 0; try { bytes = (JSON.stringify(json)?.length ?? 0) * 2; } catch { bytes = 0; } this.remember(key, { etag, json, bytes }); }
    return { json, notModified: false };
  }

  /**
   * Whether a repo may have changed: one conditional read of its most recently updated PR, open or not. A `304` costs no quota.
   * @req FR:reactor/github-connection/poll.gate
   */
  async latestChanged(repo: string): Promise<boolean> {
    return !(await this.request(`https://api.github.com/repos/${repo}/pulls?state=all&sort=updated&direction=desc&per_page=1`)).notModified;
  }

  /**
   * The open PRs of each repo, with the fields that show a change: one GraphQL request for each group of repos, and one more for each repo past 100 PRs.
   * A repo GitHub gives no answer for is left out of the map.
   * @req FR:reactor/github-connection/poll.repo
   * @req FR:reactor/github-connection/poll.repo.page
   */
  async repoSummaries(repos: string[], groupSize = 4, onGroup: (n: number, of: number) => void = () => undefined): Promise<Map<string, SummaryNode[]>> {
    const safe = repos.filter((r) => REPO_NAME.test(r));
    const out = new Map<string, SummaryNode[]>();
    const groups: string[][] = [];
    for (let i = 0; i < safe.length; i += Math.max(1, groupSize)) groups.push(safe.slice(i, i + Math.max(1, groupSize)));
    const more: { repo: string; after: string }[] = [];
    let began = 0;
    // The groups go out together; the client caps what is in flight and slows down when GitHub answers 5xx. @req FR:reactor/github-connection/read.concurrency
    const answers = await Promise.all(groups.map(async (group) => { onGroup(++began, groups.length); return (await this.call('https://api.github.com/graphql', { query: `query { ${group.map((repo, i) => repoOf(`r${i}`, repo)).join(' ')} }` })) as Node; }));
    for (const [g, group] of groups.entries()) {
      const r = answers[g]!;
      if (!r.data) throw new Error(`GitHub read failed: ${String(r.errors?.[0]?.message ?? 'no data').slice(0, 120)}`);
      group.forEach((repo, i) => {
        const prs = r.data[`r${i}`]?.pullRequests as Node | undefined;
        // A repo that is deleted has no open PR; a repo that failed otherwise is left out, so its PRs stay. @req FR:reactor/github-connection/read.gone.repo
        if (!prs) { if (r.data[`r${i}`] == null && (r.errors as Node[] | undefined)?.some((e) => e?.type === 'NOT_FOUND' && e.path?.[0] === `r${i}`)) out.set(repo.toLowerCase(), []); return; }
        out.set(repo.toLowerCase(), nodes(prs).filter((n) => n?.url));
        if (prs.pageInfo?.hasNextPage) more.push({ repo, after: String(prs.pageInfo.endCursor) });
      });
    }
    for (let m = more.shift(); m; m = more.shift()) {
      const r = (await this.call('https://api.github.com/graphql', { query: `query { ${repoOf('r0', m.repo, m.after)} }` })) as Node;
      const prs = r.data?.r0?.pullRequests as Node | undefined;
      if (!prs) throw new Error(`GitHub read failed: ${String(r.errors?.[0]?.message ?? 'no data').slice(0, 120)}`);
      out.get(m.repo.toLowerCase())!.push(...nodes(prs).filter((n) => n?.url));
      if (prs.pageInfo?.hasNextPage) more.push({ repo: m.repo, after: String(prs.pageInfo.endCursor) });
    }
    return out;
  }

  /**
   * The open PRs of many repos in one GraphQL search for each group of repos, 100 PRs a page, with the fields of a repo summary.
   * A group goes in a query up to 240 characters of `repo:` qualifiers; a group with more than 1000 PRs is read with `repoSummaries`, which pages each repo.
   * Every repo asked for is in the map, with an empty list when it has no open PR.
   * @req FR:reactor/github-connection/poll.mass
   */
  async searchSummaries(repos: string[], onGroup: (n: number, of: number) => void = () => undefined): Promise<Map<string, SummaryNode[]>> {
    const safe = repos.filter((r) => REPO_NAME.test(r));
    const out = new Map<string, SummaryNode[]>(safe.map((r) => [r.toLowerCase(), []]));
    const groups: string[][] = [];
    let cur: string[] = [];
    let len = 0;
    for (const r of safe) {
      if (cur.length && len + r.length + 6 > MASS_QUERY) { groups.push(cur); cur = []; len = 0; }
      cur.push(r);
      len += r.length + 6;
    }
    if (cur.length) groups.push(cur);
    const byRepo = (n: Node) => String(n.repository?.nameWithOwner ?? '').toLowerCase();
    for (const [g, group] of groups.entries()) {
      onGroup(g + 1, groups.length);
      const q = `is:pr is:open ${group.map((r) => `repo:${r}`).join(' ')}`;
      const found: Node[] = [];
      let after: string | null = null;
      let over = false;
      for (let page = 0; page < SEARCH_CAP / 100; page++) {
        await this.pace(this.searchGapMs, 'graphql');
        const r = (await this.call('https://api.github.com/graphql', { query: `query($q: String!, $after: String) { search(query: $q, type: ISSUE, first: 100, after: $after) { issueCount pageInfo { hasNextPage endCursor } nodes { ... on PullRequest { ${SUMMARY} repository { nameWithOwner } } } } }`, variables: { q, after } })) as Node;
        const s = r.data?.search as Node | undefined;
        if (!s) throw new Error(`GitHub read failed: ${String(r.errors?.[0]?.message ?? 'no data').slice(0, 120)}`);
        if (Number(s.issueCount) > SEARCH_CAP) { over = true; break; }
        found.push(...nodes(s).filter((n) => n?.url));
        if (!s.pageInfo?.hasNextPage) break;
        after = String(s.pageInfo.endCursor);
      }
      if (over) {
        for (const [k, v] of await this.repoSummaries(group)) out.set(k, v);
        continue;
      }
      for (const n of found) out.get(byRepo(n))?.push(n);
    }
    return out;
  }

  /**
   * Keep one answer with its ETag; the oldest entry goes when the store is full.
   * @req FR:reactor/github-connection/read.cond.store
   */
  private remember(url: string, entry: { etag: string; json: unknown; bytes?: number }): void {
    this.etags.delete(url);
    this.etags.set(url, entry);
    if (this.etags.size > MAX_ETAGS) this.etags.delete(this.etags.keys().next().value as string);
    // The store is capped by size too: a few large answers must not grow it without end. @req FR:reactor/sweep-driver/memory.caps
    let total = 0;
    for (const e of this.etags.values()) total += e.bytes ?? 0;
    for (const [k, e] of this.etags) { if (total <= MAX_ETAG_BYTES || this.etags.size <= 1) break; total -= e.bytes ?? 0; this.etags.delete(k); }
  }

  /**
   * The reset time from `Retry-After` (seconds or an HTTP date) or `X-RateLimit-Reset` (epoch seconds), never before now; a quarter hour when neither is sent.
   * @req FR:reactor/github-connection/limit.stop.reset
   */
  private limited(h: (n: string) => string | null, burst = false): RateLimitError {
    const now = Date.now();
    const raw = h('retry-after');
    const after = Number(raw);
    const dated = raw && !(after > 0) ? Date.parse(raw) : NaN;
    const reset = Number(h('x-ratelimit-reset'));
    // The reset time is on the clock of GitHub; this computer's clock may be off, so the gap between them is taken out. @req FR:reactor/github-connection/limit.stop.skew
    const at = after > 0 ? now + after * 1000 : dated > 0 ? dated - this.skewMs : reset > 0 ? reset * 1000 - this.skewMs : now + 15 * 60_000;
    const remaining = Number(h('x-ratelimit-remaining'));
    const resource = h('x-ratelimit-resource');
    // A secondary limit or a Retry-After keeps reads at the full gap for ten minutes. @req FR:reactor/github-connection/read.pace.adaptive
    if (burst || after > 0 || dated > 0) this.hotUntil = now + HOT_MS;
    return new RateLimitError(new Date(Math.max(at, now)), { kind: burst || after > 0 || dated > 0 ? 'secondary' : 'primary', ...(resource ? { resource } : {}), ...(h('x-ratelimit-remaining') !== null && Number.isFinite(remaining) ? { remaining } : {}) });
  }

  /**
   * What GitHub says of a repo named in full. A rename or a transfer is a redirect that the client follows, so the name in the answer is the new one.
   * @req FR:reactor/github-connection/read.moved
   */
  async repoStatus(repo: string): Promise<{ state: 'ok' } | { state: 'moved'; to: string } | { state: 'gone'; cause: string }> {
    if (!REPO_NAME.test(repo)) throw new Error('That is not a repo name.');
    try {
      const r = (await this.call(`https://api.github.com/repos/${repo}`)) as Node;
      const to = String(r.full_name ?? repo);
      return to.toLowerCase() === repo.toLowerCase() ? { state: 'ok' } : { state: 'moved', to };
    } catch (e) {
      const status = /\((\d{3})\)/.exec(e instanceof Error ? e.message : '')?.[1];
      if (status === '404') return { state: 'gone', cause: 'GitHub says the repo is not found. It was deleted or renamed, or the sign-in lost access.' };
      if (status === '410') return { state: 'gone', cause: 'GitHub says the repo was deleted.' };
      if (status === '451') return { state: 'gone', cause: 'GitHub says the repo is blocked.' };
      throw e;
    }
  }

  async login(): Promise<string> {
    return String(((await this.call('https://api.github.com/user')) as Node).login);
  }

  /**
   * The open milestones of many repos, each with its count of open PRs. A repo that cannot be read is left out.
   * @req FR:reactor/followups/facts.milestone.read
   */
  async openMilestones(repos: readonly string[]): Promise<Map<string, import('./suggestions').MilestoneFacts[]>> {
    const safe = repos.filter((r) => /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(r));
    const out = new Map<string, import('./suggestions').MilestoneFacts[]>();
    for (let i = 0; i < safe.length; i += 20) {
      const group = safe.slice(i, i + 20);
      const query = group.map((repo, n) => { const [owner, name] = repo.split('/'); return `r${n}: repository(owner: "${owner}", name: "${name}") { milestones(states: OPEN, first: 100) { nodes { number title dueOn pullRequests(states: OPEN) { totalCount } } } }`; }).join(' ');
      const r = (await this.call('https://api.github.com/graphql', { query: `query { ${query} }` })) as Node;
      if (!r.data) throw new Error(`GitHub read failed: ${String(r.errors?.[0]?.message ?? 'no data').slice(0, 120)}`);
      group.forEach((repo, n) => {
        const found = r.data[`r${n}`]?.milestones as Node | undefined;
        if (found) out.set(repo, nodes(found).map((m) => ({ number: m.number, title: m.title, openPrs: m.pullRequests?.totalCount ?? 0, ...(m.dueOn ? { dueOn: m.dueOn } : {}) })));
      });
    }
    return out;
  }

  /**
   * One search, paged past 50.
   * @req FR:reactor/github-connection/read.page
   * @req FR:reactor/github-connection/read.window.search
   */
  async search(q: string): Promise<QueueFacts[]> {
    const out: QueueFacts[] = [];
    let after: string | null = null;
    for (;;) {
      const r = (await this.call('https://api.github.com/graphql', { query: `query($q: String!, $after: String) { search(query: $q, type: ISSUE, first: ${PAGE}, after: $after) { pageInfo { hasNextPage endCursor } nodes { ... on PullRequest { ${FIELDS} } } } }`, variables: { q, after } })) as Node;
      if (r.errors?.length) throw new Error(`GitHub search failed: ${String(r.errors[0]?.message ?? 'error').slice(0, 120)}`);
      const s = r.data.search;
      const page = nodes(s).filter((n) => n.url);
      for (const n of page) await this.complete(n);
      out.push(...page.map(factsOf));
      if (!s.pageInfo.hasNextPage) break;
      // A search this long is cut by GitHub, so say so instead of showing part of it.
      if (out.length >= MAX_PRS) throw new Error(`More than ${MAX_PRS} open PRs match one search. Narrow \`queue.owners\`.`);
      after = s.pageInfo.endCursor;
    }
    return out;
  }

  /**
   * The repos with an open PR that matches `q`, by GraphQL search: 100 PRs a page, counted against the GraphQL quota and not the 30 a minute of REST search.
   * @req FR:reactor/github-connection/poll.discover.graphql
   */
  async searchRepoNames(q: string): Promise<string[]> {
    const names = new Map<string, string>();
    let after: string | null = null;
    for (let page = 0; page < SEARCH_CAP / 100; page++) {
      await this.pace(Math.min(this.searchGapMs, 500), 'graphql');
      const r = (await this.call('https://api.github.com/graphql', { query: 'query($q: String!, $after: String) { search(query: $q, type: ISSUE, first: 100, after: $after) { issueCount pageInfo { hasNextPage endCursor } nodes { ... on PullRequest { repository { nameWithOwner } } } } }', variables: { q, after } })) as Node;
      const s = r.data?.search as Node | undefined;
      if (!s) throw new Error(`GitHub read failed: ${String(r.errors?.[0]?.message ?? 'no data').slice(0, 120)}`);
      // The search stops at 1000 results; a query with more says so instead of showing a cut list.
      if (Number(s.issueCount) > SEARCH_CAP) throw new Error(`More than ${SEARCH_CAP} open PRs match one search. Narrow \`queue.owners\`.`);
      for (const n of nodes(s)) { const name = n?.repository?.nameWithOwner; if (typeof name === 'string' && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name); }
      if (!s.pageInfo?.hasNextPage) break;
      after = String(s.pageInfo.endCursor);
    }
    return [...names.values()];
  }

  /** Up to 20 `owner/repo` names that match `q`. One read. */
  async searchRepos(q: string): Promise<string[]> {
    const r = (await this.call(`https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&per_page=20`)) as { items?: { full_name?: unknown }[] };
    return (r.items ?? []).flatMap((i) => (typeof i.full_name === 'string' ? [i.full_name] : [])).slice(0, 20);
  }

  /**
   * One search through REST, 100 a page, one request at a time. Basic facts only.
   * @req FR:reactor/github-connection/read.light
   * @req FR:reactor/github-connection/read.page.serial
   * @req FR:reactor/github-connection/read.page.pace
   * @req FR:reactor/github-connection/read.window.search
   */
  async searchLight(q: string): Promise<LightPr[]> {
    const url = (page: number) => `https://api.github.com/search/issues?q=${encodeURIComponent(q)}&per_page=100&page=${page}`;
    const paced = async (page: number) => {
      await this.pace(this.searchGapMs, 'search');
      return (await this.call(url(page))) as Node;
    };
    const first = await paced(1);
    // The search stops at 1000 results; a query with more says so instead of showing a cut list.
    if ((first.total_count ?? 0) > SEARCH_CAP) throw new Error(`More than ${SEARCH_CAP} open PRs match one search. Narrow \`queue.owners\`.`);
    const pages = Math.ceil((first.total_count ?? 0) / 100);
    const rest: Node[] = [];
    for (let page = 2; page <= pages; page++) rest.push(await paced(page));
    return [first, ...rest].flatMap((r) => (r.items ?? []) as Node[]).filter((i) => i.pull_request).map(lightOf);
  }

  /**
   * One open PR by number, as light facts; undefined when it is closed or unreadable.
   * @req FR:reactor/actions/refresh.one
   */
  async pullLight(repo: string, n: number): Promise<LightPr | undefined> {
    const p = (await this.call(`https://api.github.com/repos/${repo}/pulls/${n}`)) as Node;
    return p.state === 'open' ? lightOf({ ...p, repository_url: `https://api.github.com/repos/${repo}` }) : undefined;
  }

  /** Head, requested reviewers, mergeable state, and reviews for one PR. @req FR:reactor/github-connection/read.light */
  async detail(f: LightPr): Promise<QueueFacts> {
    const base = `https://api.github.com/repos/${f.repo}/pulls/${f.number}`;
    const [pr, reviews] = (await Promise.all([this.call(base), this.call(`${base}/reviews?per_page=100`)])) as [Node, Node[]];
    return {
      ...f, draft: !!pr.draft, headOid: pr.head?.sha ?? '',
      requested: ((pr.requested_reviewers ?? []) as Node[]).map((r) => r.login),
      mergeable: pr.mergeable === true ? 'MERGEABLE' : pr.mergeable === false ? 'CONFLICTING' : 'UNKNOWN',
      reviews: reviews.filter((r) => r.state !== 'PENDING').map((r) => ({ author: r.user?.login ?? '', state: r.state, body: cap(r.body ?? ''), commitOid: r.commit_id })),
    };
  }

  /**
   * Read each list of a PR node past its first window, so a long review history, thread list, comment list, or file list is never cut.
   * @req FR:reactor/github-connection/read.window
   */
  private async complete(n: Node): Promise<void> {
    for (const name of Object.keys(LISTS) as ListName[]) {
      const list = n[name] as Node | undefined;
      const back = LISTS[name].dir === 'last';
      let info = list?.pageInfo as Node | undefined;
      // The files of a huge PR stop at 1000, so one PR of 5000 files costs 9 more requests and not 49. @req FR:reactor/github-connection/read.window.files
      let pages = 0;
      while (list && (back ? info?.hasPreviousPage : info?.hasNextPage) && !(name === 'files' && ++pages >= MAX_FILE_PAGES)) {
        const cursor = String(back ? info!.startCursor : info!.endCursor);
        const arg = `, ${back ? 'before' : 'after'}: ${JSON.stringify(cursor)}`;
        const r = (await this.call('https://api.github.com/graphql', { query: `query { node(id: ${JSON.stringify(String(n.id))}) { ... on PullRequest { ${listOf(name, 100, arg)} } } }` })) as Node;
        const more = r.data?.node?.[name] as Node | undefined;
        if (!more) throw new Error(`GitHub read failed: ${String(r.errors?.[0]?.message ?? 'no data').slice(0, 120)}`);
        list.nodes = back ? [...nodes(more), ...nodes(list)] : [...nodes(list), ...nodes(more)];
        info = more.pageInfo as Node | undefined;
      }
    }
  }

  /** Full facts (threads, comments, files, pending review) for PRs by node id, 20 a call. @req FR:reactor/github-connection/read.light */
  async hydrate(ids: string[], onBatch: (got: number) => void = () => undefined): Promise<Map<string, QueueFacts>> {
    const out = new Map<string, QueueFacts>();
    const batches: string[][] = [];
    for (let i = 0; i < ids.length; i += 20) batches.push(ids.slice(i, i + 20));
    for (const r of await Promise.all(batches.map((b) => this.call('https://api.github.com/graphql', { query: HYDRATE, variables: { ids: b } }) as Promise<Node>))) {
      // A PR in a repo that is deleted, moved out of reach, or blocked by SSO comes back as a null node with one error on its own path; the others still read. Any other error fails the read. @req FR:reactor/github-connection/read.gone
      if (!r.data?.nodes || (r.errors as Node[] | undefined)?.some((e) => !goneNode(e, r.data.nodes))) throw new Error(`GitHub read failed: ${String(r.errors?.[0]?.message ?? 'no data').slice(0, 120)}`);
      // The long lists of several PRs are read together, four at a time, and not one PR after another. @req FR:reactor/github-connection/read.window.parallel
      const found = ((r.data?.nodes ?? []) as Node[]).filter((n) => n?.url);
      await pool(found, 4, (n) => this.complete(n));
      for (const n of found) out.set(String(n.url).toLowerCase(), factsOf(n));
      onBatch(out.size);
    }
    return out;
  }

  /**
   * Which repos have a label defined, in one GraphQL request for all of them. A repo with no answer is left out of the map.
   * @req FR:reactor/github-connection/read.autopilot
   */
  async hasLabel(repos: string[], label: string): Promise<Map<string, boolean>> {
    const safe = repos.filter((r) => REPO_NAME.test(r));
    const out = new Map<string, boolean>();
    if (!safe.length) return out;
    const parts = safe.map((r, i) => { const [owner, name] = r.split('/'); return `r${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { label(name: $l) { name } }`; });
    const res = (await this.call('https://api.github.com/graphql', { query: `query($l: String!) { ${parts.join(' ')} }`, variables: { l: label } })) as Node;
    safe.forEach((r, i) => { const repo = res.data?.[`r${i}`]; if (repo) out.set(r.toLowerCase(), !!repo.label); });
    return out;
  }

  /**
   * The flag labels each repo has, in one request: a search of its labels for each flag, so a repo with many labels still answers.
   * A repo GitHub gives no answer for is left out.
   * @req FR:reactor/github-connection/read.labels
   */
  async flagLabels(repos: string[]): Promise<Map<string, FlagKind[]>> {
    const safe = repos.filter((r) => REPO_NAME.test(r));
    const out = new Map<string, FlagKind[]>();
    if (!safe.length) return out;
    const words: Record<FlagKind, string> = { live: 'live test', blocker: 'blocker', priority: 'priority', stretch: 'stretch' };
    const each = FLAG_KINDS.map((k) => `${k}: labels(first: 20, query: ${JSON.stringify(words[k])}) { nodes { name } }`).join(' ');
    const parts = safe.map((r, i) => { const [owner, name] = r.split('/'); return `r${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${each} }`; });
    const res = (await this.call('https://api.github.com/graphql', { query: `query { ${parts.join(' ')} }` })) as Node;
    safe.forEach((r, i) => {
      const repo = res.data?.[`r${i}`];
      if (!repo) return;
      out.set(r.toLowerCase(), FLAG_KINDS.filter((k) => ((repo[k]?.nodes ?? []) as { name?: string }[]).some((l) => flagOfLabel(String(l.name ?? '')) === k)));
    });
    return out;
  }

  /** The checks of one head commit node; undefined when its checks do not fit one page. */
  private checksOfCommit(repo: string, commit: Node): PrCheck[] | undefined {
    const ctx = commit.statusCheckRollup?.contexts as Node | undefined;
    if (ctx?.pageInfo?.hasNextPage) return undefined;
    const list = nodes(ctx);
    const runs = list.filter((c) => c.__typename === 'CheckRun').map((c) => ({
      name: c.name, status: c.status === 'COMPLETED' ? 'completed' : 'in_progress', conclusion: c.conclusion ? String(c.conclusion).toLowerCase() : null,
      started_at: c.startedAt, completed_at: c.completedAt, html_url: c.permalink, details_url: c.detailsUrl,
    }));
    // @req FR:reactor/github-connection/poll.learn
    for (const x of runs) { const ms = Date.parse(x.completed_at) - Date.parse(x.started_at); if (x.status === 'completed' && ms > 0) this.observe?.(repo, String(x.name), ms); }
    const statuses = list.filter((c) => c.__typename === 'StatusContext').map((c) => ({ context: c.context, state: c.state === 'SUCCESS' ? 'success' : c.state === 'PENDING' || c.state === 'EXPECTED' ? 'pending' : 'failure', target_url: c.targetUrl }));
    return [...checksOf(runs), ...statusesOf(statuses)];
  }

  /**
   * Pinned PRs by key (`owner/repo#n`), in one request with an aliased node each: the state of each, and for an open one its facts with the CI of its head commit.
   * A PR the request does not answer is left out. A key that is not a PR of a repo is never put in a query.
   * @req FR:reactor/github-connection/read.pinned
   * @req FR:reactor/github-connection/read.pinned.state
   */
  async pinned(keys: string[]): Promise<Map<string, { state: 'open' | 'merged' | 'closed'; facts?: QueueFacts }>> {
    const out = new Map<string, { state: 'open' | 'merged' | 'closed'; facts?: QueueFacts }>();
    const safe = keys.flatMap((k) => { const m = /^([^#]+)#(\d+)$/.exec(k); return m && REPO_NAME.test(m[1]!) ? [{ key: k, repo: m[1]!, number: Number(m[2]) }] : []; });
    for (let i = 0; i < safe.length; i += 40) {
      const group = safe.slice(i, i + 40);
      const parts = group.map((p, j) => { const [owner, name] = p.repo.split('/'); return `p${j}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { pullRequest(number: ${p.number}) { state ${FIELDS} head: ${CHECKS} } }`; });
      const r = (await this.call('https://api.github.com/graphql', { query: `query { ${parts.join(' ')} }` })) as Node;
      if (!r.data) throw new Error(`GitHub read failed: ${String(r.errors?.[0]?.message ?? 'no data').slice(0, 120)}`);
      for (const [j, p] of group.entries()) {
        const n = r.data[`p${j}`]?.pullRequest as Node | undefined;
        if (!n) continue;
        if (n.state !== 'OPEN') { out.set(p.key, { state: n.state === 'MERGED' ? 'merged' : 'closed' }); continue; }
        await this.complete(n);
        const facts = factsOf(n);
        const commit = nodes(n.head)[0]?.commit as Node | undefined;
        facts.checks = (commit && this.checksOfCommit(p.repo, commit)) || UNKNOWN_CI;
        out.set(p.key, { state: 'open', facts });
      }
    }
    return out;
  }

  /**
   * CI of many PRs in one GraphQL request for each 20: the check runs and commit statuses of the head commit.
   * A PR with more than 100 checks, or with no answer, is left out of the map; the caller reads it with `checks`.
   * @req FR:reactor/github-connection/read.ci.batch
   */
  async checksBatch(prs: { repo: string; number: number }[], groupSize = 20): Promise<Map<string, PrCheck[]>> {
    const out = new Map<string, PrCheck[]>();
    const safe = prs.filter((p) => REPO_NAME.test(p.repo) && Number.isInteger(p.number));
    const groupsOf: { repo: string; number: number }[][] = [];
    for (let i = 0; i < safe.length; i += groupSize) groupsOf.push(safe.slice(i, i + groupSize));
    // The groups go out together under the cap of the client. @req FR:reactor/github-connection/read.concurrency
    await Promise.all(groupsOf.map(async (group) => {
      const parts = group.map((p, j) => { const [owner, name] = p.repo.split('/'); return `p${j}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { pullRequest(number: ${p.number}) { ${CHECKS} } }`; });
      const r = (await this.call('https://api.github.com/graphql', { query: `query { ${parts.join(' ')} }` })) as Node;
      if (!r.data) throw new Error(`GitHub read failed: ${String(r.errors?.[0]?.message ?? 'no data').slice(0, 120)}`);
      group.forEach((p, j) => {
        const commit = r.data[`p${j}`]?.pullRequest?.commits?.nodes?.[0]?.commit as Node | undefined;
        if (!commit) return;
        const key = `${p.repo.toLowerCase()}#${p.number}`;
        const got = this.checksOfCommit(p.repo, commit);
        if (got) out.set(key, got);
      });
    }));
    return out;
  }

  /** CI for one head, read apart from the search: all check-run pages, then commit statuses. @req FR:reactor/github-connection/read.ci */
  async checks(repo: string, sha: string): Promise<PrCheck[]> {
    if (!sha) return [];
    const runs: Node[] = [];
    for (let page = 1; page <= 10; page++) {
      const r = (await this.call(`https://api.github.com/repos/${repo}/commits/${sha}/check-runs?per_page=100&page=${page}`)) as Node;
      runs.push(...(r.check_runs ?? []));
      if ((r.check_runs ?? []).length < 100) break;
    }
    // @req FR:reactor/github-connection/poll.learn
    for (const x of runs) { const ms = Date.parse(x.completed_at) - Date.parse(x.started_at); if (x.status === 'completed' && ms > 0) this.observe?.(repo, String(x.name), ms); }
    const st = (await this.call(`https://api.github.com/repos/${repo}/commits/${sha}/status`)) as Node;
    return [...checksOf(runs), ...statusesOf(st.statuses ?? [])];
  }
}

/** The search qualifier of an owners entry: `repo:` for `owner/repo`, else `user:`. */
const qualifier = (o: string): string => (o.includes('/') ? `repo:${o}` : `user:${o}`);

/**
 * Queries for the owner's concern: authored, review-requested, and every PR in the owners' repos.
 * @req FR:reactor/github-connection/read.light.scope
 * @req FR:reactor/github-connection/read.light.scope.repo
 */
export const queriesFor = (user: string, owners: string[], scope: ReadScope = {}): string[] => searchPlan(user, owners, scope).map((x) => x.q);

/** What a read leaves out. */
export interface ReadScope {
  /** Repos (`owner/repo`) whose PRs are dropped before any head read. */
  exclude?: string[];
}

/**
 * Every search of a read, each with the owner it lists.
 * @req FR:reactor/queue/policy.owners.new
 * @req FR:reactor/queue/policy.owners
 */
export function searchPlan(user: string, owners: string[], _scope: ReadScope = {}): { q: string; who: string }[] {
  const mine = owners.map((o) => ` ${qualifier(o)}`).join('');
  return [
    { q: `is:pr is:open author:${user} archived:false${mine}`, who: user },
    { q: `is:pr is:open review-requested:${user} archived:false${mine}`, who: user },
    ...(owners.length ? owners : [user]).map((o) => ({ q: `is:pr is:open ${qualifier(o)} archived:false`, who: o })),
  ];
}

/** The open PRs of one milestone of an owner. @req FR:reactor/github-connection/poll.view.milestone */
export const milestoneQuery = (owner: string, milestone: string): string => `is:pr is:open ${qualifier(owner)} milestone:"${milestone.replace(/"/g, '')}" archived:false`;

/** A CI read that failed counts as running, never as passing or absent. */
export const UNKNOWN_CI: PrCheck[] = [{ name: 'CI read failed', state: 'pending' }];

/** Run `work` over `items`, `limit` at a time. */
export async function pool<T>(items: T[], limit: number, work: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  let failed = false;
  // After one failure no worker starts another item, so a rate limit sends no more requests.
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length && !failed) { try { await work(items[i++]!); } catch (e) { failed = true; throw e; } }
  }));
}

/** All facts for a user, deduplicated, with CI read at most `limit` at a time. */
export async function readFacts(gh: GitHub, user: string, owners: string[], limit = 6): Promise<QueueFacts[]> {
  const byUrl = new Map<string, QueueFacts>();
  for (const found of await Promise.all(queriesFor(user, owners).map((q) => gh.search(q)))) for (const f of found) byUrl.set(f.url.toLowerCase(), f);
  const all = [...byUrl.values()];
  await pool(all, limit, async (f) => { f.checks = await gh.checks(f.repo, f.headOid).catch(rethrowLimit(UNKNOWN_CI)); });
  return all;
}

/** A rate limit stops the read; any other CI failure counts as running. */
const rethrowLimit = <T>(fallback: T) => (e: unknown): T => { if (e instanceof RateLimitError) throw e; return fallback; };

/**
 * The light read: REST for every PR, then threads, comments, files, and CI only for PRs `keep` passes.
 * A PR kept out stays in the list as light facts, so the hidden count holds.
 * @req FR:reactor/github-connection/read.light
 * @req FR:reactor/github-connection/read.light.detail
 * @req FR:reactor/github-connection/read.light.degrade
 * @req FR:reactor/queue/hidden.unread
 * @req FR:reactor/github-connection/step.report
 * @req FR:reactor/github-connection/step.report.order
 * @req FR:reactor/github-connection/step.report.none
 */
export async function readFactsLight(gh: GitHub, user: string, owners: string[], keep: (f: QueueFacts) => boolean, onStep: (s: ReadStep) => void = () => undefined, scope: ReadScope = {}): Promise<QueueFacts[]> {
  const byUrl = new Map<string, LightPr>();
  const plan = searchPlan(user, owners, scope);
  // One search at a time: GitHub allows 30 search requests a minute.
  for (const [i, { q, who }] of plan.entries()) { onStep({ step: 'list', owner: who, n: i + 1, of: plan.length }); for (const f of await gh.searchLight(q)) byUrl.set(f.url.toLowerCase(), f); }
  const light = [...byUrl.values()].filter((f) => !repoExcluded(f.repo, scope.exclude ?? []));
  const detailed: LightPr[] = [];
  let done = 0;
  // A head read that fails for any reason but a rate limit leaves that PR as light facts, so it counts as hidden and the queue still loads.
  await pool(light, 8, async (f) => { onStep({ step: 'read', n: ++done, of: light.length }); detailed.push({ ...(await gh.detail(f).catch(rethrowLimit({ ...f, unread: true }))), nodeId: f.nodeId }); });
  const kept = detailed.filter(keep);
  onStep({ step: 'detail', of: kept.length });
  // A rate limit stops the whole read, so the caller keeps its last good list and shows the reset time.
  const full = await gh.hydrate(kept.map((k) => k.nodeId));
  const out: QueueFacts[] = detailed.map((d) => {
    const f = full.get(d.url.toLowerCase());
    // Keep the REST head and reviews; the full read adds threads, comments, files, and the pending review.
    return f ? { ...d, ...f, headOid: d.headOid, reviews: d.reviews, requested: d.requested, mergeable: d.mergeable } : d;
  });
  const keptUrls = new Set(kept.map((k) => k.url.toLowerCase()));
  await pool(out.filter((f) => keptUrls.has(f.url.toLowerCase())), 6, async (f) => { f.checks = await gh.checks(f.repo, f.headOid).catch(rethrowLimit(UNKNOWN_CI)); });
  return out;
}

/** A catch handler that answers empty for any failure but a rate limit, which must reach the caller and hold the read. */
const keepLimit = <T>(empty: T) => (e: unknown): T => { if (e instanceof RateLimitError) throw e; return empty; };

/**
 * The flag labels of each repo, kept in memory for 10 minutes a repo, so a read asks only once for the repos it has no fresh answer for.
 * @req FR:reactor/github-connection/read.labels
 * @req FR:reactor/github-connection/read.labels.cache
 * @req FR:reactor/github-connection/read.labels.unknown
 * @req FR:reactor/github-connection/read.labels.limit
 */
export class LabelCache {
  private readonly known = new Map<string, { at: number; flags: FlagKind[] }>();
  constructor(private readonly ttlMs = 10 * 60_000, private readonly now: () => number = Date.now) {}
  /** The flag labels of each lowercase repo with an answer. A failed or empty answer is left out, and is not kept. */
  async flags(gh: Pick<GitHub, 'flagLabels'>, repos: string[]): Promise<Map<string, FlagKind[]>> {
    const all = [...new Set(repos.map((r) => r.toLowerCase()))];
    const fresh = (r: string) => { const k = this.known.get(r); return !!k && this.now() - k.at <= this.ttlMs; };
    const ask = all.filter((r) => !fresh(r));
    if (ask.length) {
      const got = await gh.flagLabels(ask).catch(keepLimit(new Map<string, FlagKind[]>()));
      for (const [r, flags] of got) this.known.set(r, { at: this.now(), flags });
    }
    return new Map(all.filter(fresh).map((r) => [r, this.known.get(r)!.flags]));
  }
}

/**
 * Which repos have the Autopilot label, kept in memory for 10 minutes a repo, so a read asks only once for the repos it has no fresh answer for.
 * @req FR:reactor/github-connection/read.autopilot
 * @req FR:reactor/github-connection/read.autopilot.cache
 * @req FR:reactor/github-connection/read.autopilot.unknown
 * @req FR:reactor/github-connection/read.autopilot.set
 */
export class AutopilotCache {
  private readonly known = new Map<string, { at: number; has: boolean }>();
  constructor(private readonly ttlMs = 10 * 60_000, private readonly now: () => number = Date.now) {}
  /** The key of one answer: a new label name asks again. */
  private key(repo: string, label: string): string { return `${label}\n${repo.toLowerCase()}`; }
  /** The lowercase repos that do not have the label. A failed or empty answer counts as having it, and is not kept. */
  async missing(gh: Pick<GitHub, 'hasLabel'>, repos: string[], label: string): Promise<Set<string>> {
    const all = [...new Set(repos.map((r) => r.toLowerCase()))];
    const fresh = (r: string) => { const k = this.known.get(this.key(r, label)); return !!k && this.now() - k.at <= this.ttlMs; };
    const ask = all.filter((r) => !fresh(r));
    if (ask.length) {
      const got = await gh.hasLabel(ask, label).catch(keepLimit(new Map<string, boolean>()));
      for (const [r, has] of got) this.known.set(this.key(r, label), { at: this.now(), has });
    }
    return new Set(all.filter((r) => fresh(r) && !this.known.get(this.key(r, label))!.has));
  }
  /** Marks a repo as having the label, for example after the owner added it. */
  set(repo: string, label: string, has = true): void { this.known.set(this.key(repo, label), { at: this.now(), has }); }
}
