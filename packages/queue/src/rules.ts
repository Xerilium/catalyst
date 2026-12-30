/**
 * Pure PR rules: group, state, next action, score, and order. No I/O. Policy comes in through the context.
 */
import { flagOfLabel } from './schema';
import type { Action, CiState, FlagKind, PrCheck, PrComment, QueueFacts, PrReport, PrState, PrThread } from './schema';
import { entryMatches, type PrPolicy } from './policy';
import { isAgentText } from './policy';
export { isAgentText };

export const PR_GROUPS = ['processing', 'waiting', 'pending', 'paused'] as const;
export type PrGroup = (typeof PR_GROUPS)[number];

export interface RuleCtx {
  policy: PrPolicy;
  user: string;
  /** Lowercase `owner/repo#n` of PRs by others that count as the owner's own: bot PRs adopted by policy or by the owner. @req FR:reactor/queue/rows.adopted */
  adopted?: ReadonlySet<string>;
  /** Lowercase `owner/repo#n` of PRs the owner handed off, with the login each went to. The mark holds even when `catalyst pr` resets the assignee. @req FR:reactor/queue/groups.assignee.mark */
  handedOff?: ReadonlyMap<string, string>;
  now: Date;
  /** Lowercase `owner/repo#n` of PRs a run of Reactor holds now: running, queued, or claimed by the sweep. @req FR:reactor/queue/groups.wip.mine */
  busy?: ReadonlySet<string>;
  /** The runs of Reactor by lowercase `owner/repo#n`, with when each began and ended. @req FR:reactor/queue/groups.wip.mine */
  runs?: ReadonlyMap<string, { startedAt: string; endedAt?: string }[]>;
  /** Lowercase PR urls an active agent works on. */
  agentPrs: Set<string>;
  /** Reports by lowercase PR url. */
  reports?: Map<string, PrReport>;
  /** Ask tags by lowercase `owner/repo#n`. @req FR:reactor/queue/rows.tag.file */
  tags?: Map<string, string>;
  /** Lowercase `owner/repo` names of the repos without the Autopilot label; a repo not named supports Autopilot. @req FR:reactor/queue/groups.autopilot.repo */
  noAutopilot?: Set<string>;
  /** The flag labels each lowercase `owner/repo` has; a repo not named is unknown. @req FR:reactor/queue/rows.labels */
  repoFlags?: Map<string, FlagKind[]>;
  /** Lowercase `owner/repo#n` of the pinned PRs: each gets a row even when a list rule would hide it. @req FR:reactor/queue/groups.pinned.always */
  pinned?: Set<string>;
}

/**
 * True unless the read found that the repo has no Autopilot label.
 * @req FR:reactor/queue/groups.autopilot.repo
 */
export const autopilotIn = (repo: string, ctx: Pick<RuleCtx, 'noAutopilot'>): boolean => !ctx.noAutopilot?.has(repo.toLowerCase());

const HOUR = 3_600_000;
/** Label text without case, emoji, or variation selectors. */
const norm = (s: string) => s.replace(/[\p{Extended_Pictographic}︎️‍]/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();
export const same = (a: string | undefined, b: string | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const hasLabel = (pr: QueueFacts, label: string) => pr.labels.some((l) => norm(l) === norm(label));
const needsAttention = (pr: QueueFacts) => pr.labels.some((l) => /needs:?\s*attention/.test(norm(l)));
export const isAutopilot = (pr: QueueFacts, p: PrPolicy) => hasLabel(pr, p.labels.autopilot);
const unbot = (login: string) => login.replace(/\[bot\]$/i, '');
const isBot = (login: string) => /\[bot\]$/i.test(login);
const unquoted = (body: string) => body.split('\n').filter((l) => !/^\s*>/.test(l)).join('\n');
const firstLine = (s: string, n = 120) => { const l = (s.split('\n').find((x) => x.trim()) ?? '').trim().replace(/\s+/g, ' '); return l.length > n ? `${l.slice(0, n - 1).trimEnd()}…` : l; };

/** The owner's words, not an agent speaking under the owner's login. */
export const isHuman = (author: string, body: string, user: string, p: PrPolicy) => same(author, user) && !isAgentText(body, p);

// The pattern is built once for each policy, not once for each comment. @req NFR:reactor/queue/perf.build
const waitCache = new WeakMap<PrPolicy, RegExp>();
const waitRe = (p: PrPolicy): RegExp => {
  let re = waitCache.get(p);
  if (!re) { re = new RegExp(`\\b(${p.waitPhrases.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'i'); waitCache.set(p, re); }
  return re;
};
/** A report or review sha names the head when it is at least 7 characters and a prefix of it, or the other way around. */
export const shaAtHead = (sha: string | undefined, head: string): boolean => {
  const a = (sha ?? '').toLowerCase(), h = head.toLowerCase();
  return a.length >= 7 && h.length >= 7 && (h.startsWith(a) || a.startsWith(h));
};
/** An outdated thread is answered by the push. @req FR:reactor/queue/rows.blockers.answered */
const unresolvedOf = (pr: QueueFacts) => (pr.threads ?? []).filter((t) => !t.resolved && !t.outdated);

export function ciOf(checks: PrCheck[]): CiState {
  const live = checks.filter((c) => c.state !== 'skip');
  if (live.length === 0) return 'none';
  if (live.some((c) => c.state === 'fail' || c.state === 'action')) return 'failing';
  if (live.some((c) => c.state === 'pending')) return 'pending';
  return 'passing';
}

function reportOwner(o: string, user: string): { owner: PrState['owner']; login?: string } {
  const w = o.trim().toLowerCase();
  if (w === 'me' || same(w, user)) return { owner: 'me' };
  if (w === 'ci' || w === 'runner' || w === 'none' || w === '') return { owner: (w || 'none') as PrState['owner'] };
  return { owner: 'reviewer', login: o.trim() };
}

/**
 * Who must act on one PR. A report that matches the head wins; else the rule, first match wins.
 * @req FR:reactor/queue/mine.state
 * @req FR:reactor/queue/mine.state.me
 * @req FR:reactor/queue/mine.state.reviewer
 * @req FR:reactor/queue/mine.state.runner
 * @req FR:reactor/queue/mine.state.ci
 * @req FR:reactor/queue/mine.state.none
 * @req FR:reactor/queue/mine.state.report
 * @req FR:reactor/queue/rows.stalled
 */
export function stateOf(pr: QueueFacts, ctx: RuleCtx): PrState {
  const r = ctx.reports?.get(pr.url.toLowerCase());
  if (r && shaAtHead(r.headSha, pr.headOid)) {
    const o = reportOwner(r.owner, ctx.user);
    const blocker = firstLine(r.blocker || r.nextAction || '', 160);
    return { ...o, blocker, link: r.link ?? pr.url, stalled: false, source: 'report' };
  }
  const me = (blocker: string, link: string): PrState => ({ owner: 'me', blocker, link, stalled: false, source: 'rule' });
  const p = ctx.policy;
  if (needsAttention(pr)) return { ...me('Needs attention label', pr.url), noAsk: true };
  const comments = pr.comments ?? [];
  const asks = (body: string) => unquoted(body).includes('🧭');
  const strip = (b: string) => b.replace(/^\s*(🤖️? \[AI\]|⚛️? \[Catalyst\])\s*/u, '').replace(/^\s*🧭\s*/u, '');
  const agentAsk = (c: PrComment) => asks(c.body) && same(c.author, ctx.user) && isAgentText(c.body, p);
  const lastCompass = comments.map((c, i) => ({ c, i })).filter(({ c }) => agentAsk(c)).pop();
  if (lastCompass && !comments.slice(lastCompass.i + 1).some((c) => isHuman(c.author, c.body, ctx.user, p))) {
    const t = firstLine(strip(lastCompass.c.body));
    return me(t, lastCompass.c.url ?? pr.url);
  }
  const openAsk = (t: PrThread): PrComment | undefined => {
    const list = t.comments?.length ? t.comments : [{ author: t.lastAuthor, body: t.lastBody, url: t.url }];
    const i = list.map((c) => agentAsk(c as PrComment)).lastIndexOf(true);
    return i >= 0 && !list.slice(i + 1).some((c) => isHuman(c.author, c.body, ctx.user, p)) ? list[i] : undefined;
  };
  const compass = unresolvedOf(pr).map((t) => ({ t, ask: openAsk(t) })).find((x) => x.ask);
  if (compass) { const t = firstLine(strip(compass.ask!.body)); return me(t, compass.ask!.url ?? compass.t.url ?? pr.url); }
  const hold = signoffThreads(pr, ctx)[0];
  if (hold) return me(`Sign-off: ${firstLine(holdText(hold, ctx) ?? hold.lastBody, 100)}`, hold.url ?? pr.url);
  if (pr.checks.some((c) => c.state === 'action')) return me('Approve the workflow run', `${pr.url}/checks`);
  const changes = pr.reviews.find((v) => v.state === 'CHANGES_REQUESTED' && !same(v.author, ctx.user) && !isBot(v.author));
  const asked = pr.requested.find((l) => !same(l, ctx.user) && !isBot(l));
  const who = changes?.author ?? asked;
  if (who) return { owner: 'reviewer', login: who, blocker: `Waiting on ${who}`, link: pr.url, stalled: false, source: 'rule' };
  const now = ctx.now.getTime();
  const pending = pr.checks.filter((c) => c.state === 'pending');
  if (pending.some((c) => { const t = Date.parse(c.startedAt ?? pr.headAt ?? ''); return Number.isFinite(t) && now - t > HOUR; })) return { owner: 'runner', blocker: 'Checks queued over 1 h', link: `${pr.url}/checks`, stalled: false, source: 'rule' };
  const failing = pr.checks.find((c) => c.state === 'fail');
  const waiting = unresolvedOf(pr).find((t) => !same(t.lastAuthor, ctx.user));
  const signal = failing ? `Failing check ${failing.name}` : pr.mergeable === 'CONFLICTING' ? 'Merge conflict' : waiting ? 'Thread waits for a reply' : '';
  if (signal) {
    // Only the owner's own live PR is stalled: agents drive it, and a recent push has not had time to fail. @req FR:reactor/queue/rows.stalled
    const drives = owned(pr, ctx) && !pr.draft && !hasLabel(pr, p.labels.paused) && now - (Date.parse(pr.updatedAt) || now) > HOUR;
    const link = failing ? `${pr.url}/checks` : pr.mergeable !== 'CONFLICTING' && waiting?.url ? waiting.url : pr.url;
    return ctx.agentPrs.has(pr.url.toLowerCase())
      ? { owner: 'none', blocker: `Agent on it: ${signal}`, link, stalled: false, source: 'rule' }
      : { owner: 'none', blocker: `No agent: ${signal}`, link, stalled: drives, source: 'rule' };
  }
  if (pending.length) return { owner: 'ci', blocker: 'Checks running', link: `${pr.url}/checks`, stalled: false, source: 'rule' };
  return { owner: 'none', blocker: '', link: pr.url, stalled: false, source: 'rule' };
}

/**
 * An entry is `owner/repo#n` or a PR url; a bare `#n` names no repo and matches nothing.
 * @req FR:reactor/queue/mine.scope.exclude.repo
 */
export function excluded(pr: QueueFacts, list: string[] = []): boolean {
  return list.some((e) => {
    const x = e.trim().toLowerCase();
    return x === `${pr.repo.toLowerCase()}#${pr.number}` || x === pr.url.toLowerCase();
  });
}

/** True when the repo belongs to an owner the policy reads (the user's own when none). */
/** A bot wrote the PR; GitHub's author type gives the login its `[bot]` end. @req FR:reactor/queue/rows.bot */
export const botPr = (pr: Pick<QueueFacts, 'author'>, ctx: Pick<RuleCtx, 'user'>): boolean => /\[bot\]$/i.test(pr.author) && !same(pr.author, ctx.user);

/** The owner took over this bot PR with Approve and merge. @req FR:reactor/queue/rows.bot */
export const takenOver = (pr: QueueFacts, ctx: RuleCtx): boolean => botPr(pr, ctx) && !!ctx.adopted?.has(`${pr.repo}#${pr.number}`.toLowerCase()) && isAutopilot(pr, ctx.policy);

/** A push came after the owner's approval of a PR they took over, so it holds until they approve again. @req FR:reactor/queue/rows.bot.approve-again */
export const approveAgain = (pr: QueueFacts, ctx: RuleCtx): boolean => takenOver(pr, ctx) && !approvedByMe(pr, ctx.user) && pr.reviews.some((v) => same(v.author, ctx.user) && ['APPROVED', 'DISMISSED'].includes(v.state));

/** The PR is the owner's: they wrote it, or adopted it. @req FR:reactor/queue/rows.adopted */
export const owned = (pr: Pick<QueueFacts, 'author' | 'repo' | 'number' | 'fork'>, ctx: Pick<RuleCtx, 'user' | 'adopted' | 'policy'>): boolean => same(pr.author, ctx.user) || !!ctx.adopted?.has(`${pr.repo}#${pr.number}`.toLowerCase()) || botOwned(pr, ctx);

/** A bot PR in a repo of the owner counts as the owner's own when the policy adopts bots, unless its branch is in a fork. @req FR:reactor/queue/rows.adopted @req FR:reactor/queue/rows.adopted.fork */
export const botOwned = (pr: Pick<QueueFacts, 'author' | 'repo' | 'fork'>, ctx: Pick<RuleCtx, 'user' | 'policy'>): boolean => !pr.fork && !!ctx.policy.adoptBots && !same(pr.author, ctx.user) && ctx.policy.bots.some((b) => same(unbot(b), unbot(pr.author))) && ownsRepo(pr.repo, ctx);

/**
 * The person the owner handed a PR to, while the mark holds. GitHub assignees do not end it: they may be out of date.
 * @req FR:reactor/queue/groups.assignee.mark
 */
export const handedTo = (pr: Pick<QueueFacts, 'repo' | 'number'>, ctx: Pick<RuleCtx, 'handedOff'>): string | undefined => ctx.handedOff?.get(`${pr.repo}#${pr.number}`.toLowerCase());
/** The owner handed the PR to another person. A GitHub assignee alone only asks for attention, and holds nothing. @req FR:reactor/queue/groups.handoff */
export const withOther = (pr: Pick<QueueFacts, 'repo' | 'number'>, ctx: Pick<RuleCtx, 'handedOff'>): boolean => handedTo(pr, ctx) !== undefined;

export const ownsRepo = (repo: string, ctx: Pick<RuleCtx, 'user' | 'policy'>): boolean => {
  const owner = repo.slice(0, repo.indexOf('/'));
  const list = ctx.policy.owners;
  if (!list.length) return same(owner, ctx.user);
  return list.some((e) => same(e, repo) || same(e, owner));
};

/** The owner's last approval or change request, current only when it covers the head; a comment review does not undo an approval. */
export const approvedByMe = (pr: QueueFacts, user: string): boolean => {
  const last = pr.reviews.filter((v) => same(v.author, user) && ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(v.state)).pop();
  return last?.state === 'APPROVED' && (!last.commitOid || !pr.headOid || last.commitOid.toLowerCase() === pr.headOid.toLowerCase());
};

/**
 * One PR's group, or null when it is not the owner's concern.
 * @req FR:reactor/queue/mine.scope
 * @req FR:reactor/queue/mine.scope.processing
 * @req FR:reactor/queue/mine.scope.waiting
 * @req FR:reactor/queue/mine.scope.pending
 * @req FR:reactor/queue/mine.scope.paused
 * @req FR:reactor/queue/mine.scope.exclude
 * @req FR:reactor/queue/mine.scope.waiting.approved
 */
export function groupOf(pr: QueueFacts, ctx: RuleCtx): PrGroup | null {
  if (excluded(pr, ctx.policy.exclude)) return null;
  const authored = owned(pr, ctx);
  if (authored && hasLabel(pr, ctx.policy.labels.paused)) return 'paused';
  if (isAutopilot(pr, ctx.policy) && authored) return 'processing';
  if (!authored && !pr.draft) {
    const askedMe = pr.requested.some((l) => same(l, ctx.user));
    if (!approvedByMe(pr, ctx.user) && (askedMe || ownsRepo(pr.repo, ctx))) return 'waiting';
  }
  if (authored) return 'pending';
  return null;
}

/**
 * Position of a repo in `queue.first-repos`; repos not listed come after.
 * @req FR:reactor/queue/policy.order
 */
export function firstIndex(p: PrPolicy, repo: string): number {
  const i = p.firstRepos.findIndex((f) => same(f, repo.split('/')[1] ?? ''));
  return i < 0 ? p.firstRepos.length : i;
}

/**
 * The collection of a repo: the first policy collection that names the repo, else the first that names its owner, else the owner.
 * @req FR:reactor/queue/policy.projects.default
 * @req FR:reactor/queue/policy.projects.specific
 */
export function collectionOf(repo: string, policy: PrPolicy): string {
  const owner = repo.split('/')[0] ?? '';
  const named = (slash: boolean) => policy.collections.find((pj) => pj.match.some((m) => m.includes('/') === slash && entryMatches(m, repo)));
  return (named(true) ?? named(false))?.name ?? owner;
}

const isSpecPath = (p: string) => p.startsWith('.xe/') || /(^|\/)spec\.md$/.test(p) || (p.startsWith('docs/') && /\.md$/i.test(p));
export const specLinesOf = (pr: QueueFacts): number | null => (pr.files ? pr.files.filter((f) => isSpecPath(f.path)).reduce((n, f) => n + (f.additions || 0) + (f.deletions || 0), 0) : null);

/** True when the PR carries the live test label: nothing in its body asks for a live test. @req FR:reactor/queue/groups.live.label */
export const awaitsLive = (pr: QueueFacts): boolean => pr.labels.some((l) => flagOfLabel(l) === 'live');

/** The owner's own words in a thread that ask an agent to wait, or undefined. One reading for the state and the action. */
function holdText(t: PrThread, ctx: RuleCtx): string | undefined {
  const wait = waitRe(ctx.policy);
  const list = t.comments?.length ? t.comments : [{ author: t.lastAuthor, body: t.lastBody }];
  return list.find((c) => isHuman(c.author, c.body, ctx.user, ctx.policy) && wait.test(unquoted(c.body)))?.body;
}

/** Unresolved threads where the owner asked to wait. */
export function signoffThreads(pr: QueueFacts, ctx: RuleCtx): PrThread[] {
  return unresolvedOf(pr).filter((t) => holdText(t, ctx) !== undefined);
}

/**
 * The one next action for the owner on a PR, first match wins; null when none.
 * @req FR:reactor/queue/list.action
 */
export function nextActionOf(pr: QueueFacts, ctx: RuleCtx, group: PrGroup): Action | null {
  if (group === 'pending' && awaitsLive(pr) && !pr.draft && owned(pr, ctx)) return 'validate';
  if (signoffThreads(pr, ctx).length) return 'signoff';
  const rv = pr.pendingReview;
  if (rv && (rv.body.trim() || rv.comments.length)) return 'publish';
  const ci = ciOf(pr.checks);
  // Only another person's PR waits for the owner's approval; the owner never approves their own. @req FR:reactor/queue/groups.others.mine
  if (group === 'waiting' && !same(pr.author, ctx.user) && !pr.draft && (ci === 'passing' || ci === 'none') && pr.mergeable !== 'CONFLICTING' && !approvedByMe(pr, ctx.user)) return 'approve';
  if (botPr(pr, ctx) && owned(pr, ctx) && !approvedByMe(pr, ctx.user) && !pr.draft) return 'approve';
  if (owned(pr, ctx) && !isAutopilot(pr, ctx.policy) && !hasLabel(pr, ctx.policy.labels.paused) && !pr.draft) {
    // An outdated thread that is not resolved still blocks the merge, so it is open here too. @req FR:reactor/queue/rows.blockers.answered
    const open = (pr.threads ?? []).filter((t) => !t.resolved);
    const only = open[0];
    if (open.length === 0 || (only && open.length === 1 && !isHuman(only.lastAuthor, only.lastBody, ctx.user, ctx.policy))) return 'autopilot';
  }
  return null;
}

/**
 * Owner minutes: the action table plus changed spec lines; unknown lines sort last in the same minute. @req FR:reactor/queue/list.order
 * @req FR:reactor/queue/policy.minutes
 * @req FR:reactor/queue/policy.minutes.lines
 * @req FR:reactor/queue/list.order.unknown
 */
export function scoreOf(action: Action | null, specLines: number | null | undefined, p: PrPolicy): number {
  if (!action) return Infinity;
  const per = p.specLinesPerMinute;
  return p.minutes[action] + (typeof specLines === 'number' ? specLines / per : (per - 0.5) / per);
}
export const minutesOf = (action: Action | null, specLines: number | null | undefined, p: PrPolicy): number => Math.floor(scoreOf(action, specLines, p));

export interface Rankable { score: number; unknown?: boolean; repo: string; collection: string; createdAt: string; url: string }
/**
 * Lowest whole minutes first, then collection order, first repos, oldest.
 * @req FR:reactor/queue/list.order
 * @req FR:reactor/queue/list.order.tie
 */
export function compareRank(a: Rankable, b: Rankable, p: PrPolicy): number {
  // Owner minutes are whole minutes; at equal minutes unknown spec lines sort last, then the tiebreaks apply.
  const m = Math.floor(a.score) - Math.floor(b.score);
  if (m) return m < 0 ? -1 : 1;
  if (!!a.unknown !== !!b.unknown) return a.unknown ? 1 : -1;
  const at = (x: string) => { const i = p.collections.findIndex((pj) => pj.name === x); return i < 0 ? p.collections.length : i; };
  const d = at(a.collection) - at(b.collection);
  if (d) return d;
  const first = (r: string) => firstIndex(p, r);
  const f = first(a.repo) - first(b.repo);
  if (f) return f;
  return (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0) || a.score - b.score || a.url.localeCompare(b.url);
}
