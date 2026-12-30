/**
 * Board rules: scope, group, detail, and group order of each PR. Pure; no I/O.
 */
import { FLAG_KINDS, GROUP_ORDER, LEGACY_GROUP_ID, flagOfLabel, isNeedsMe, type Action, type FlagKind, type LabelActionKind, type GroupId, type HiddenWhy, type PrAction, type PrReport, type QueueFacts, type RowBlockers, type RowDetail, type RowType, type SavedActions } from './schema';
import { cardOf, isBare, isQuestion } from './card';
import { cleanText } from './clean';
import { parseComment, severityLine, type Severity } from './marker';
import { specLinesOf, approvedByMe, autopilotIn, awaitsLive, ciOf, firstIndex, isAutopilot, handedTo, owned, same, stateOf, withOther, type RuleCtx, approveAgain, botPr, takenOver } from './rules';
import { words } from './strings';
import { placeOf } from './need';
import { prExcluded } from './exclude';
import type { PrPolicy } from './policy';

const norm = (s: string) => s.replace(/[\p{Extended_Pictographic}︎️‍]/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();
/**
 * The flags the labels of a PR set, whatever the repo names them.
 * @req FR:reactor/queue/rows.fields.flags
 */
export function flagsOf(pr: QueueFacts): FlagKind[] | undefined {
  const on = new Set(pr.labels.map(flagOfLabel));
  const out = FLAG_KINDS.filter((k) => on.has(k));
  return out.length ? out : undefined;
}

/**
 * The live test of a PR for the Test details flyout: the steps as plain text, the report's context as the summary,
 * and `done` when the PR body has checkboxes in its validation section and every one is checked.
 * @req FR:reactor/queue/rows.fields.livetest
 */
export function liveTestOf(pr: QueueFacts, r: PrReport | undefined): { steps: string[]; summary?: string; done?: boolean } | undefined {
  if (!awaitsLive(pr)) return undefined;
  const plain = (s: string) => s.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/gm, '').replace(/[*_`]/g, '').replace(/\s*\n\s*/g, ' ').trim();
  const steps = (r?.steps ?? []).map(plain).filter(Boolean);
  const lines = (pr.body ?? '').split('\n');
  const at = lines.findIndex((l) => /^\s{0,3}#{1,6}\s.*(live )?validat/i.test(l));
  let boxes: string[] = [];
  if (at >= 0) {
    const end = lines.findIndex((l, i) => i > at && /^\s{0,3}#{1,6}\s/.test(l));
    boxes = lines.slice(at + 1, end < 0 ? undefined : end).filter((l) => /^\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]/.test(l));
  }
  const summary = r?.context?.trim() || undefined;
  if (!steps.length && !summary && !boxes.length) return undefined;
  return { steps, ...(summary ? { summary } : {}), ...(boxes.length ? { done: boxes.every((l) => /\[[xX]\]/.test(l)) } : {}) };
}

/**
 * The importance label of a PR: the highest of Blocker, Priority, and Stretch its labels set. Setting one swaps it, and removing it clears it.
 * @req FR:reactor/queue/rows.fields.importance
 */
export function importanceOf(pr: QueueFacts): 'blocker' | 'priority' | 'stretch' | undefined {
  const on = new Set(pr.labels.map(flagOfLabel));
  return (['blocker', 'priority', 'stretch'] as const).find((k) => on.has(k));
}

/**
 * Each action label the PR has, Autopilot first.
 * @req FR:reactor/queue/rows.fields.applied
 */
function appliedOf(pr: QueueFacts, ctx: RuleCtx): LabelActionKind[] | undefined {
  const out: LabelActionKind[] = [...(isAutopilot(pr, ctx.policy) ? (['autopilot'] as const) : []), ...(flagsOf(pr) ?? [])];
  return out.length ? out : undefined;
}

const label = (pr: QueueFacts, l: string) => pr.labels.some((x) => norm(x) === norm(l));
export const keyOf = (pr: Pick<QueueFacts, 'repo' | 'number'>) => `${pr.repo}#${pr.number}`;
/**
 * The report of a PR, only when it covers the current head.
 * @req FR:reactor/queue/overlay.head
 */
const reportOf = (pr: QueueFacts, ctx: RuleCtx): PrReport | undefined => {
  const r = ctx.reports?.get(pr.url.toLowerCase());
  // A decision the host raised holds for any head. @req FR:reactor/queue/overlay.pinned
  if (r?.pinned) return r;
  return r && r.headSha && pr.headOid && (pr.headOid.toLowerCase().startsWith(r.headSha.toLowerCase()) || r.headSha.toLowerCase().startsWith(pr.headOid.toLowerCase())) ? r : undefined;
};
const startedThread = (pr: QueueFacts, user: string) => (pr.threads ?? []).some((t) => !t.resolved && same(t.comments?.[0]?.author ?? '', user));
/** True when the last comment of a thread the owner started is the author's, and nobody answered. @req FR:reactor/queue/groups.changes.replied */
export const authorReplied = (pr: QueueFacts, user: string): boolean => !same(pr.author, user) && (pr.threads ?? []).some((t) => !t.resolved && same(t.comments?.[0]?.author ?? '', user) && !!t.lastAuthor && same(t.lastAuthor, pr.author));
/** True when the owner's review left comments that block: an open thread of the owner, a pending review comment, or a request for changes. */
const blocking = (pr: QueueFacts, user: string): boolean => startedThread(pr, user) || !!pr.pendingReview?.comments.length || pr.reviews.some((v) => same(v.author, user) && v.state === 'CHANGES_REQUESTED');
/**
 * The owner's review of another person's PR: the open threads the owner started, the state of the last review, and the last note with its link.
 * @req FR:reactor/queue/rows.reviewed
 */
export function reviewedOf(pr: QueueFacts, user: string): { threads: number; state: string; note?: string; url?: string } | undefined {
  const mine = (pr.threads ?? []).filter((t) => !t.resolved && same(t.comments?.[0]?.author ?? '', user));
  const rv = [...pr.reviews].reverse().find((v) => same(v.author, user) && v.state !== 'PENDING');
  if (!mine.length && !rv) return undefined;
  const last = mine.at(-1);
  const note = cleanText(rv?.body || last?.comments?.[0]?.body || '').slice(0, 160);
  const url = last?.url;
  return { threads: mine.length, state: (rv?.state ?? 'COMMENTED').toLowerCase().replace(/_/g, ' '), ...(note ? { note } : {}), ...(url ? { url } : {}) };
}
const startedAny = (pr: QueueFacts, user: string) => (pr.threads ?? []).some((t) => same(t.comments?.[0]?.author ?? '', user));

/** The session of a report: an open session before an archived one. */
const sessionOf = (r: PrReport | undefined) => r?.sessions?.find((x) => !x.archived) ?? r?.sessions?.[0];

/** The action the saved state puts on a PR, with the snooze already expired. */
export interface SavedFor { action?: PrAction; comment?: { text: string; at: string }; snoozed: boolean }
/** @req FR:reactor/queue/list.input */
export function savedFor(pr: QueueFacts, saved: SavedActions, now: Date): SavedFor {
  const key = keyOf(pr).toLowerCase();
  const action = saved.actions.find((a) => a.key.toLowerCase() === key);
  const comment = saved.comments.find((c) => c.key.toLowerCase() === key);
  // A snooze whose end passed no longer holds the PR. @req FR:reactor/queue/groups.snoozed.expire
  const snoozed = action?.kind === 'snooze' && Date.parse(action.until ?? '') > now.getTime();
  return { ...(action && !(action.kind === 'snooze' && !snoozed) ? { action } : {}), ...(comment ? { comment } : {}), snoozed };
}

/**
 * True when the owner's concern includes the PR, and the policy does not drop it.
 * @req FR:reactor/queue/mine.waiting
 * @req FR:reactor/queue/mine.scope
 * @req FR:reactor/queue/mine.waiting.unasked
 * @req FR:reactor/queue/mine.excluded
 */
export const inScope = (pr: QueueFacts, ctx: RuleCtx): boolean => !scopeDrop(pr, ctx);

/**
 * Why the policy drops a PR from the owner's concern, or undefined when it keeps the PR.
 * @req FR:reactor/queue/hidden.why
 */
export function scopeDrop(pr: QueueFacts, ctx: RuleCtx): Extract<HiddenWhy, 'excluded'> | undefined {
  return prExcluded(pr, ctx.policy) ? 'excluded' : undefined;
}

/** Board group numbers a report may use in place of a group name. */
const BOARD_NUMBER: Record<string, GroupId> = { 12: 'pending', 1: 'approval', 2: 'decision', 3: 'review', 4: 'live', 5: 'autopilot-approved', 6: 'autopilot', 7: 'pending', 8: 'pending', 9: 'paused', 10: 'changes', 13: 'waiting', 0: 'fit' };
/** Group names older reports use. */
const LEGACY_GROUP: Record<string, GroupId> = LEGACY_GROUP_ID;
/**
 * The group a report forces, when it names a known one, by name or board number.
 * @req FR:reactor/queue/overlay.group
 * @req FR:reactor/queue/overlay.group.any
 */
const forcedGroup = (g: string | undefined): GroupId | undefined => {
  // The Autopilot group is gone: a report that names it (by id or board number) leaves the PR to the rules. @req FR:reactor/queue/groups.sweep
  if (g === 'sweep' || g === '7' || g === '8' || g === 'autopilot-review') return undefined;
  return g ? (BOARD_NUMBER[g] ?? LEGACY_GROUP[g] ?? ((GROUP_ORDER as readonly string[]).includes(g) ? (g as GroupId) : undefined)) : undefined;
};

/**
 * The first group a PR fits.
 * @req FR:reactor/queue/groups.first
 * @req FR:reactor/queue/groups.pending
 * @req FR:reactor/actions/comment.pending
 * @req FR:reactor/queue/groups.pending.except
 * @req FR:reactor/queue/groups.pending.live
 * @req FR:reactor/queue/groups.review.pending
 * @req FR:reactor/queue/groups.review.approve
 * @req FR:reactor/queue/groups.review.changes
 * @req FR:reactor/queue/groups.autopilot.attention
 * @req FR:reactor/queue/groups.autopilot.draft
 * @req FR:reactor/queue/groups.autopilot.review
 * @req FR:reactor/queue/groups.wip.mine
 * @req FR:reactor/queue/groups.others.merge
 * @req FR:reactor/queue/groups.others.draft
 * @req FR:reactor/queue/groups.paused
 * @req FR:reactor/queue/groups.decision
 * @req FR:reactor/decisions/card.shape
 * @req FR:reactor/queue/groups.decision.ai
 * @req FR:reactor/queue/groups.live
 * @req FR:reactor/queue/groups.changes
 * @req FR:reactor/queue/groups.review
 * @req FR:reactor/queue/groups.changes
 * @req FR:reactor/queue/groups.autopilot
 * @req FR:reactor/queue/groups.autopilot-approved
 * @req FR:reactor/queue/groups.sweep
 * @req FR:reactor/queue/groups.fit
 * @req FR:reactor/queue/groups.approved
 * @req FR:reactor/queue/overlay.group
 * @req FR:reactor/queue/overlay.answered
 * @req FR:reactor/queue/groups.others
 * @req FR:reactor/queue/groups.others.never
 * @req FR:reactor/queue/groups.others.mine
 * @req FR:reactor/queue/groups.autopilot.off
 * @req FR:reactor/queue/groups.autopilot.draft.mine
 * @req FR:reactor/queue/groups.autopilot.repo
 * @req FR:reactor/queue/groups.fit.rare
 * @req FR:reactor/queue/overlay.group.any
 * @req FR:reactor/queue/groups.live.checklist
 */
/** Needs live test splits in two: a server runs or starts, or the PR waits. @req FR:reactor/queue/groups.live.active */
const liveOf = (r: PrReport | undefined): GroupId => (r?.serverState === 'running' || r?.serverState === 'starting' ? 'live-active' : 'live');

/** The time after a run ends in which the WIP label it added still counts as the run's marker. */
export const LEAK_GRACE_MS = 10 * 60_000;

/** True when the WIP label was added while a run of Reactor held the PR, and that run ended less than the grace ago (or runs). */
export function leftByRun(pr: QueueFacts, ctx: Pick<RuleCtx, 'runs' | 'now'>): boolean {
  const at = Date.parse(pr.wipAt ?? '');
  if (!Number.isFinite(at)) return false;
  return (ctx.runs?.get(`${pr.repo}#${pr.number}`.toLowerCase()) ?? []).some((u) => {
    const end = u.endedAt ? Date.parse(u.endedAt) : Infinity;
    return at >= Date.parse(u.startedAt) - 1000 && at <= end + LEAK_GRACE_MS && ctx.now.getTime() <= end + LEAK_GRACE_MS;
  });
}

/**
 * The Waiting on others leaf of a PR that the owner handed off: its own facts pick it, and Pending changes is where none applies. The person is on the row.
 * @req FR:reactor/queue/groups.handoff
 */
function heldLeaf(pr: QueueFacts, ctx: RuleCtx, mine: boolean): GroupId {
  if (label(pr, ctx.policy.labels.wip)) return 'waiting-wip';
  if (pr.draft) return 'waiting-draft';
  if (!mine && approvedByMe(pr, ctx.user)) return 'waiting';
  // A review is asked and nobody asked for changes: the PR waits on that review. @req FR:reactor/queue/groups.handoff.review
  const asked = pr.requested.some((l) => !same(l, ctx.user) && !/\[bot\]$/i.test(l));
  const open = pr.reviews.some((v) => v.state === 'CHANGES_REQUESTED') || (pr.threads ?? []).some((t) => !t.resolved);
  return asked && !open ? 'waiting-review' : 'changes';
}

export function boardGroupOf(pr: QueueFacts, ctx: RuleCtx, s: SavedFor): GroupId {
  const p = ctx.policy;
  const user = ctx.user;
  const mine = owned(pr, ctx);
  // A live snooze holds the PR in its own group. @req FR:reactor/queue/groups.snoozed @req FR:reactor/actions/snooze.group
  if (s.snoozed) return 'snoozed';
  const r = reportOf(pr, ctx);
  // A live test mark moves the PR to its group only once a server runs. @req FR:reactor/queue/groups.pending.except
  if (s.action?.kind === 'live') return r?.server ? liveOf(r) : 'pending';
  if (s.action || s.comment) return 'pending';
  // The owner handed it off: nothing for the owner or Reactor to do. @req FR:reactor/queue/groups.handoff
  if (withOther(pr, ctx) && !label(pr, p.labels.paused)) return heldLeaf(pr, ctx, mine);
  const forced = forcedGroup(r?.group);
  const paused = label(pr, p.labels.paused);
  if (paused) return 'paused';
  // A decision is a specific question of the agent, or a fix that Reactor raised; an escalation with no question goes back to be reviewed. @req FR:reactor/decisions/quality.thin
  const escalated = r?.verdict === 'escalate' || r?.state === 'escalated';
  if (forced === 'decision') return 'decision';
  // @req FR:reactor/decisions/quality.sweep
  if (escalated && !r?.answered) return cardOf({ question: r?.question, ask: r?.ask, proposal: r?.proposal, problem: r?.problem, context: r?.context }) ? 'decision' : 'unreviewed';
  const st = stateOf(pr, ctx);
  // The label alone asks for a live test: a report cannot. @req FR:reactor/queue/groups.live.label
  if (awaitsLive(pr)) return liveOf(r);
  if (forced && forced !== 'live' && forced !== 'live-active') return forced;
  // A PR with the WIP label waits for its author. @req FR:reactor/queue/groups.wip.others
  const wip = label(pr, p.labels.wip);
  if (!mine) {
    if (wip) return 'waiting-wip';
    if (pr.draft) return 'waiting-draft';
    if (startedThread(pr, user)) return 'changes';
    // Another person's PR the owner approved waits for a merge. @req FR:reactor/queue/groups.others.merge
    if (approvedByMe(pr, user)) return 'waiting';
    // An earlier thread of the owner, once resolved, leaves the PR where it was. @req FR:reactor/queue/groups.review.approve
    // The owner's draft review shows first; one Reactor saved and nobody published stays in Publish. @req FR:reactor/queue/groups.review.draft @req FR:reactor/queue/groups.review.publish
    if (pr.pendingReview) return r?.verdict === 'publish' ? 'publish' : 'draft-review';
    // The AI recommends to wait for the author: no ack needed. @req FR:reactor/queue/groups.review.wait
    if (r?.verdict === 'wait') return 'recommend-wait';
    if (r?.verdict === 'approve') return 'approval';
    // A publish verdict with no draft review left means the review was published or deleted: the PR waits for its author. @req FR:reactor/queue/groups.review.published
    if (r?.verdict === 'publish') return 'changes';
    // A verdict outside the set is a request for changes only when the review left blocking comments; else the owner decides. @req FR:reactor/queue/groups.review.unknown
    if (r?.verdict === 'unknown') return blocking(pr, user) ? 'review' : 'decision';
    return r?.verdict ? 'review' : 'unreviewed';
  }
  // The owner's own PR never waits on others: a repo without the Autopilot label still lands in Needs Autopilot, with the reason on the row.
  // @req FR:reactor/queue/groups.others.mine
  // @req FR:reactor/queue/groups.autopilot.off
  // The owner's PR with the WIP label the owner added is work in progress, Autopilot label or not; an open agent session alone is not. @req FR:reactor/queue/groups.wip.mine
  // Agents run under the sign-in of the owner, so only the run record tells a label of the owner from one of a run. @req FR:reactor/queue/groups.wip.mine
  if (wip) {
    const k = `${pr.repo}#${pr.number}`.toLowerCase();
    if (ctx.busy?.has(k)) return 'pending';
    if (!leftByRun(pr, ctx)) return 'my-wip';
  }
  // The owner's draft is always Needs Autopilot > Draft, label or not. @req FR:reactor/queue/groups.autopilot.draft.mine
  if (pr.draft) return 'autopilot-draft';
  // A repo without the Autopilot label has no sweep to wait for: the owner decides and merges. @req FR:reactor/queue/groups.autopilot.off
  if (!isAutopilot(pr, p) && !autopilotIn(pr.repo, ctx)) return 'decision';
  if (!isAutopilot(pr, p)) {
    if (pr.draft) return 'autopilot-draft';
    // The sweep resolves these once the PR has the Autopilot label. @req FR:reactor/queue/groups.autopilot.attention
    if (startedThread(pr, user) || ciOf(pr.checks) === 'failing' || pr.mergeable === 'CONFLICTING') return 'autopilot-attention';
    const approved = pr.reviews.some((v) => v.state === 'APPROVED');
    return approved ? 'autopilot-approved' : 'autopilot';
  }
  return autopilotGroup(pr, ctx, st);
}

/**
 * The group of an open Autopilot PR from the facts alone: work or due goes to Queued for AI, a named gate to its Waiting group. The host refines it with the runs on record.
 * @req FR:reactor/queue/groups.sweep
 */
function autopilotPlace(pr: QueueFacts, ctx: RuleCtx, st: ReturnType<typeof stateOf>): { p: ReturnType<typeof placeOf>; gate: 'reviewer' | 'check' | undefined } {
  const b = blockersOf(pr, ctx.user);
  // GitHub says which checks block: CLEAN and UNSTABLE hold no required check, so a running check waits for nothing; DIRTY and BEHIND are the agent's work. @req FR:reactor/queue/groups.claims
  const ms = pr.mergeState;
  const open = ms === 'CLEAN' || ms === 'UNSTABLE';
  const work = (!!b && !!(b.conflict || b.threads || b.checks || b.changes || b.stale)) || ms === 'DIRTY' || ms === 'BEHIND';
  // A check that waits over an hour is stuck: the sweep looks at it, nothing is awaited. @req FR:reactor/queue/groups.claims
  const stuck = st.owner === 'runner' && !open;
  const gate = st.owner === 'reviewer' ? 'reviewer' : ciOf(pr.checks) === 'pending' && !stuck && !open ? 'check' : undefined;
  return { p: placeOf({ work: work || stuck, ...(gate ? { gate } : {}) }), gate };
}
function autopilotGroup(pr: QueueFacts, ctx: RuleCtx, st: ReturnType<typeof stateOf>): GroupId {
  const { p } = autopilotPlace(pr, ctx, st);
  // With no work left, the owner's new approval is the next move. @req FR:reactor/queue/rows.bot.approve-again
  const b = blockersOf(pr, ctx.user);
  if (approveAgain(pr, ctx) && !(b?.conflict || b?.threads || b?.checks || b?.changes)) return 'approval';
  // A PR that waits on a gate has no run to act on it, so it is not in Queued for AI. @req FR:reactor/queue/groups.sweep
  return p.place === 'waiting' ? 'waiting-review' : 'pending';
}

const GROUP_ACTION: Record<GroupId, Action> = {
  pinned: 'wait', pending: 'wait', 'draft-review': 'publish', publish: 'publish', 'recommend-wait': 'wait', approval: 'approve', unreviewed: 'wait', decision: 'decide', review: 'review', 'live-active': 'validate', live: 'validate', 'autopilot-approved': 'autopilot', 'autopilot-attention': 'autopilot', autopilot: 'autopilot',
  'autopilot-draft': 'autopilot', 'my-wip': 'wait', 'waiting-wip': 'wait', paused: 'wait', snoozed: 'wait', changes: 'wait', waiting: 'wait', 'waiting-review': 'wait', 'waiting-draft': 'wait', fit: 'wait',
};
export const actionOfGroup = (g: GroupId): Action => GROUP_ACTION[g];

const TYPES: Record<string, RowType> = {
  feat: 'feat', feature: 'feat', fix: 'fix', song: 'song', album: 'album', ai: 'AI', fr: 'FR', docs: 'docs', chore: 'chore', ci: 'CI', refactor: 'refactor',
  spec: 'spec', perf: 'perf', test: 'test', build: 'build', style: 'style', revert: 'revert',
};
/**
 * Type, feature, and subject from a title.
 * @req FR:reactor/queue/rows.type
 * @req FR:reactor/queue/rows.type.focus
 * @req FR:reactor/queue/rows.type.other
 * @req FR:reactor/queue/rows.feature
 */
export function parseTitle(title: string): Pick<RowDetail, 'subject' | 'type' | 'feature'> {
  const num = /^(FR|AI)\s+(#\d+):\s*(.+)$/i.exec(title);
  if (num) return { type: TYPES[num[1]!.toLowerCase()]!, feature: num[2]!, subject: num[3]!.trim() };
  const m = /^(\w+)(?:\(([^)]*)\))?!?:\s*(.+)$/.exec(title);
  const type = m ? TYPES[m[1]!.toLowerCase()] : undefined;
  if (m && type) return { type, ...(m[2] ? { feature: m[2] } : {}), subject: m[3]!.trim() };
  return { type: 'other', subject: title };
}

/** The reason on the owner's PR in a repo without the Autopilot label. @req FR:reactor/queue/groups.autopilot.off */
const NO_AUTOPILOT = "Autopilot isn't available in this repo.";

/** Why no group fits a PR: the report put it here, else no rule places it. @req FR:reactor/queue/groups.fit.reason */
const fitWhy = (r: PrReport | undefined): string => (forcedGroup(r?.group) === 'fit' ? 'The AI review put it here.' : 'No group fits it.');

const xeLinesOf = (pr: QueueFacts): number | undefined => (pr.files ? pr.files.filter((f) => f.path.startsWith('.xe/')).reduce((n, f) => n + f.additions + f.deletions, 0) : undefined);
const linesOf = (pr: QueueFacts): number | undefined => (pr.files ? pr.files.reduce((n, f) => n + f.additions + f.deletions, 0) : undefined);
const sizeOf = (pr: QueueFacts) => (pr.files ? { added: pr.files.reduce((n, f) => n + f.additions, 0), deleted: pr.files.reduce((n, f) => n + f.deletions, 0), files: pr.files.length } : {});
/** The reviews, comments, and thread comments read, so a reader tells a change from a new label. @req FR:reactor/queue/rows.fields.activity */
const talkOf = (pr: QueueFacts): number => pr.reviews.length + (pr.comments?.length ?? 0) + (pr.threads ?? []).reduce((n, t) => n + Math.max(1, t.comments?.length ?? 0), 0);
/** The newest comment of a person: a comment of Reactor or of an agent is no answer. @req FR:reactor/decisions/card.fresh */
const saidAt = (pr: QueueFacts): string | undefined => [...(pr.comments ?? []), ...(pr.threads ?? []).flatMap((t) => t.comments ?? [])].filter((c) => c.at && !/^\s*(🤖|⚛|<!--)/u.test(c.body)).map((c) => c.at!).sort().at(-1);
/** The labels the decision logic reads, normalized and sorted: the policy labels and any `Needs:` label. Release and importance labels only show. */
export const labelKeyOf = (pr: QueueFacts, p: PrPolicy): string | undefined => {
  const read = [p.labels.autopilot, p.labels.paused, p.labels.wip].map(norm);
  const k = pr.labels.map(norm).filter((l) => read.includes(l) || /^needs\b/.test(l)).sort().join('|');
  return k || undefined;
};
const attention = (pr: QueueFacts) => pr.labels.some((l) => /needs:?\s*attention/i.test(l));
/**
 * Blockers from the current PR data, read again with each row, so they follow the PR's update time.
 * @req FR:reactor/queue/rows.blockers
 * @req FR:reactor/queue/rows.blockers.label
 */
/**
 * The threads that block a PR: not resolved, and not answered by the owner side after someone else wrote. An outdated thread that is not resolved still blocks the merge, so it counts.
 * One source for the group, the reason, the details, and the sweep need.
 * @req FR:reactor/queue/rows.blockers.answered
 */
/** The open threads by the severity their first comment states, with the words for the row. @req FR:reactor/queue/rows.blockers.marker */
function severitiesOf(open: NonNullable<QueueFacts['threads']>): { severity?: Partial<Record<Severity, number>>; severityLine?: string } {
  const c: Partial<Record<Severity, number>> = {};
  for (const t of open) { const s = parseComment(t.comments?.[0]?.body).severity; if (s) c[s] = (c[s] ?? 0) + 1; }
  return Object.keys(c).length ? { severity: c, severityLine: severityLine(c) } : {};
}
export function openThreadsOf(pr: Pick<QueueFacts, 'threads'>, user: string): NonNullable<QueueFacts['threads']> {
  // A thread an agent started is open until resolved, whatever the login that wrote it. @req FR:reactor/queue/rows.blockers.marker
  const answered = (t: NonNullable<QueueFacts['threads']>[number]) => !parseComment(t.comments?.[0]?.body).isAgent && same(t.lastAuthor, user) && (!t.comments || t.comments.some((c) => !same(c.author, user)));
  return (pr.threads ?? []).filter((t) => !t.resolved && !answered(t));
}
export function blockersOf(pr: QueueFacts, user: string): RowBlockers | undefined {
  const checks = pr.checks.filter((c) => c.state === 'fail' || c.state === 'action').map((c) => ({ name: c.name, state: c.state, ...(c.url ? { url: c.url } : {}) }));
  // A thread the push outdated, or that someone else started and the owner side answered last, blocks nothing. A thread that only the owner side wrote is open: nobody else can answer it. @req FR:reactor/queue/rows.blockers.answered
  const open = openThreadsOf(pr, user);
  const first = open[0];
  const latest = new Map<string, string>();
  for (const v of pr.reviews) if (v.state !== 'COMMENTED') latest.set(v.author.toLowerCase(), v.state);
  const changes = [...new Set(pr.reviews.filter((v) => latest.get(v.author.toLowerCase()) === 'CHANGES_REQUESTED' && !same(v.author, user)).map((v) => v.author))];
  const b: RowBlockers = {
    ...(checks.length ? { checks } : {}),
    ...(first ? { threads: { count: open.length, ...severitiesOf(open), ...(open.some((t) => t.outdated) ? { outdated: open.filter((t) => t.outdated).length } : {}), ...(first.lastAuthor ? { author: first.lastAuthor } : {}), ...(first.lastBody ? { snippet: words(first.lastBody.replace(/\s+/g, ' '), 8) } : {}), ...(first.url ? { url: first.url } : {}) } } : {}),
    ...(pr.mergeable === 'CONFLICTING' ? { conflict: true } : {}),
    ...(changes.length ? { changes } : {}),
    ...(pr.reviewDecision === 'REVIEW_REQUIRED' ? { review: true } : {}),
  };
  if (Object.keys(b).length) return b;
  return attention(pr) ? { stale: true } : undefined;
}
/**
 * A `Needs:` label that a blocker stops, with the reason in plain words: unresolved threads, failing checks, or a merge conflict.
 * A Needs attention label is not stale here: it asks the owner to look.
 * @req FR:reactor/queue/rows.stale
 */
export function staleOf(pr: QueueFacts, user = ''): { stale: true; staleReason: string } | undefined {
  const label = pr.labels.find((l) => /^needs\b:?/i.test(l.trim()) && !/attention/i.test(l));
  if (!label) return undefined;
  const threads = openThreadsOf(pr, user).length;
  const failing = pr.checks.filter((c) => c.state === 'fail').length;
  const parts = [
    ...(threads ? [`${threads} open thread${threads === 1 ? '' : 's'}`] : []),
    ...(failing ? [`${failing} failing check${failing === 1 ? '' : 's'}`] : []),
    ...(pr.mergeable === 'CONFLICTING' ? ['a merge conflict'] : []),
  ];
  if (!parts.length) return undefined;
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
  return { stale: true, staleReason: `The label says ${label.trim()}, but the PR has ${list}.` };
}
const cut = (t: string | undefined, n: number) => (t ? words(t, n) : undefined);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number) => String(n).padStart(2, '0');
/**
 * An ETA as `Mmm d hh:mm` in local time; text that is not a time stays as written.
 * @req FR:reactor/queue/overlay.eta
 */
export function formatEta(v: string | undefined): string | undefined {
  if (!v || /^[A-Z][a-z]{2} \d{1,2} \d{2}:\d{2}$/.test(v)) return v;
  const d = /\d{4}-\d{2}-\d{2}/.test(v) ? new Date(v) : undefined;
  return d && Number.isFinite(d.getTime()) ? `${MONTHS[d.getMonth()]} ${d.getDate()} ${two(d.getHours())}:${two(d.getMinutes())}` : v;
}
const firstWords = (t: string, n: number) => t.trim().split(/\s+/).slice(0, n).join(' ');
/** An ask that holds only a link or a pointer to a thread. */
const pointsElsewhere = (t: string): boolean => {
  const s = t.replace(/https?:\/\/\S+/g, '').replace(/[\s.,;:()[\]#-]+/g, ' ').trim();
  return !s || (s.split(' ').length <= 6 && /^(see|read|check|reply|answer|respond|in|per)\b.*\b(thread|comment|above|below|link|discussion)\b/i.test(s));
};
/**
 * The ask text of a row before the tag rules cut it: the report ask, or the rule ask of a decision.
 * @req FR:reactor/queue/overlay.ask.self
 */
export function rawAskOf(pr: QueueFacts, ctx: RuleCtx, group: GroupId): string | undefined {
  const r = reportOf(pr, ctx);
  if (r?.answered) return undefined;
  const t = (r?.ask && !isBare(r.ask) ? r.ask : group === 'decision' ? stateOf(pr, ctx).blocker : undefined)?.trim();
  return t && !isBare(t) && !pointsElsewhere(t) ? t : undefined;
}
const some = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length))) as Partial<T>;

/**
 * Everything the board shows about one PR beyond its row line.
 * @req FR:reactor/queue/rows.fields
 * @req FR:reactor/queue/rows.fields.xe
 * @req FR:reactor/queue/rows.fields.age
 * @req FR:reactor/queue/rows.milestone
 * @req FR:reactor/queue/groups.author
 * @req FR:reactor/queue/overlay.fields
 * @req FR:reactor/queue/overlay.fields.words
 * @req FR:reactor/queue/groups.decision.fields
 * @req FR:reactor/queue/groups.decision.items
 * @req FR:reactor/queue/groups.review.blocker
 * @req FR:reactor/queue/groups.live.server
 * @req FR:reactor/queue/groups.live.steps
 * @req FR:reactor/queue/rows.emoji
 * @req FR:reactor/queue/groups.review.eta
 * @req FR:reactor/queue/rows.agent
 * @req FR:reactor/queue/rows.agent.source
 * @req FR:reactor/queue/rows.agent.source.head
 * @req FR:reactor/queue/rows.agent.title
 * @req FR:reactor/queue/rows.draft
 * @req FR:reactor/queue/rows.tag
 * @req FR:reactor/queue/rows.tag.source
 * @req FR:reactor/queue/overlay.ask
 * @req FR:reactor/queue/overlay.eta
 * @req FR:reactor/queue/rows.stalled
 */
/** The PR is approved: GitHub's decision, or an approval and no request for changes when GitHub gives none. */
const approvedOf = (pr: QueueFacts): boolean => pr.reviewDecision ? pr.reviewDecision === 'APPROVED' : pr.reviews.some((v) => v.state === 'APPROVED') && !pr.reviews.some((v) => v.state === 'CHANGES_REQUESTED');

export function detailOf(pr: QueueFacts, ctx: RuleCtx, group: GroupId, s: SavedFor): RowDetail {
  const r = reportOf(pr, ctx);
  const st = stateOf(pr, ctx);
  const answered = !!r?.answered;
  const key = keyOf(pr).toLowerCase();
  // An open Autopilot PR of the owner has exactly one state: it is queued, or it waits on a named gate. @req FR:reactor/queue/groups.sweep
  const autopilotRow = owned(pr, ctx) && !pr.draft && isAutopilot(pr, ctx.policy) && !s.action && !s.comment && !withOther(pr, ctx) && (group === 'pending' || group === 'waiting' || group === 'waiting-review');
  const rawAsk = rawAskOf(pr, ctx, group);
  // A decision shows its whole text: the owner must read the question to answer it. @req FR:reactor/queue/overlay.full
  const full = (t: string | undefined) => (group === 'decision' ? t?.trim() || undefined : cut(t, 19));
  const proposal = full(r?.proposal);
  // An ask longer than a tag is a proposal, when the row has none. @req FR:reactor/queue/overlay.ask
  const longAsk = !!rawAsk && rawAsk.split(/\s+/).length > 3;
  const tag = [r?.tag, ctx.tags?.get(key)].find((x) => x && !isBare(x)) ?? (group === 'decision' ? 'Decide' : undefined);
  const session = sessionOf(ctx.reports?.get(pr.url.toLowerCase()));
  const blocker = group === 'review' || group === 'changes' ? cut(r?.blocker ?? (st.blocker || undefined), 19) : undefined;
  return {
    ...parseTitle(pr.title),
    ...some({
      draft: pr.draft && owned(pr, ctx) ? true : undefined, needsMe: isNeedsMe(group) ? true : undefined, tag: tag ? firstWords(tag, 3) : undefined,
      author: same(pr.author, ctx.user) ? undefined : pr.author, lines: linesOf(pr), xeLines: xeLinesOf(pr), ...sizeOf(pr), blockers: blockersOf(pr, ctx.user), updatedAt: pr.updatedAt, headAt: pr.headAt, saidAt: saidAt(pr), wip: label(pr, ctx.policy.labels.wip) || undefined, labelKey: labelKeyOf(pr, ctx.policy), ci: ciOf(pr.checks), decisionKind: r?.decisionKind, draftReview: pr.pendingReview ? true : undefined, authorReplied: authorReplied(pr, ctx.user) || undefined, wipAt: pr.wipAt, head: pr.headOid || undefined, talk: talkOf(pr),
      emoji: ctx.policy.emoji?.[pr.repo.toLowerCase()] ?? ctx.policy.emoji?.[pr.repo.slice(0, pr.repo.indexOf('/')).toLowerCase()], agent: session?.url, agentTitle: session?.title,
      milestone: pr.milestone,
      verdict: r?.verdict, why: cut(r?.why ?? (group === 'fit' ? fitWhy(r) : owned(pr, ctx) && !autopilotIn(pr.repo, ctx) && !isAutopilot(pr, ctx.policy) ? NO_AUTOPILOT : undefined), 19), blocker,
      stalled: st.stalled ? `${st.blocker.replace(/^No agent:\s*/, '')}. No agent works on it.` : undefined,
      items: r?.items?.map((i) => words(i, 9)),
      ...(r?.cta ? { cta: r.cta } : {}),
      ...(r?.question ? { question: r.question } : {}), context: full(r?.context), problem: full(r?.problem), proposal: proposal ?? (longAsk ? cut(rawAsk, 19) : undefined),
      ask: answered || (longAsk && !proposal) ? undefined : cut(rawAsk, 19),
      liveTest: liveTestOf(pr, r), steps: r?.steps, server: r?.server, serverState: r?.serverState, serverStartedAt: r?.serverStartedAt, ack: r?.ack, serverNote: r?.serverNote, noTestPlan: r?.noTestPlan ? true : undefined, holder: r?.holder, eta: (group === 'unreviewed' || group === 'review') && !r?.verdict ? formatEta(r?.eta) : undefined,
      pending: s.action && !s.snoozed ? { kind: s.action.kind, at: s.action.at } : s.comment ? { kind: 'comment', at: s.comment.at } : undefined,
      // The page titles the Snoozed group by this end. @req FR:reactor/queue/groups.snoozed.until
      snoozedUntil: s.snoozed ? s.action?.until : undefined,
      flags: flagsOf(pr),
      approved: approvedOf(pr) || undefined,
      waitingReview: autopilotRow && st.owner === 'reviewer' ? st.login : undefined,
      ...(pr.mergeState ? { mergeState: pr.mergeState } : {}),
      checksStuck: autopilotRow && st.owner === 'runner' ? true : undefined,
      ...(autopilotRow ? { autopilot: true as const, ...(group === 'waiting-review' && (() => { const a = autopilotPlace(pr, ctx, st); return a.p.place === 'waiting' && a.gate === 'check'; })() ? { gate: 'a running check' } : group === 'waiting-review' && st.login ? { gate: `a required reviewer (${st.login})` } : {}) } : {}),
      importance: importanceOf(pr),
      mine: owned(pr, ctx) ? true : undefined,
      assignee: handedTo(pr, ctx) || (pr.assignees.length && !pr.assignees.some((a) => same(a, ctx.user)) ? pr.assignees[0] : undefined), assignedToMe: pr.assignees.some((a) => same(a, ctx.user)) || undefined, handedOff: handedTo(pr, ctx) !== undefined || undefined, adopted: !same(pr.author, ctx.user) && owned(pr, ctx) ? 'bot' as const : undefined,
      applied: appliedOf(pr, ctx),
      // @req FR:reactor/queue/rows.bot @req FR:reactor/queue/rows.bot.approve-again
      bot: botPr(pr, ctx) || undefined, takenOver: takenOver(pr, ctx) || undefined, approveAgain: approveAgain(pr, ctx) || undefined,
    }),
  };
}

/**
 * The earliest-due milestone not more than 14 days past due that has open PRs, per repo.
 * @req FR:reactor/queue/rows.milestone.latest
 * @req FR:reactor/queue/rows.milestone.latest.grace
 */
export function latestMilestones(facts: QueueFacts[], now: Date): Map<string, string> {
  const best = new Map<string, { name: string; due: number }>();
  for (const f of facts) {
    const due = Date.parse(f.milestone?.dueOn ?? '');
    if (!f.milestone || !(due >= now.getTime() - 14 * 86_400_000)) continue;
    const cur = best.get(f.repo);
    if (!cur || due < cur.due) best.set(f.repo, { name: f.milestone.name, due });
  }
  return new Map([...best].map(([k, v]) => [k, v.name]));
}

/**
 * The sort key inside a group: lower first.
 * @req FR:reactor/queue/groups.pending.sort
 * @req FR:reactor/queue/groups.review.sort
 * @req FR:reactor/queue/groups.live.sort
 * @req FR:reactor/queue/groups.autopilot.sort
 * @req FR:reactor/queue/groups.sweep
 * @req FR:reactor/queue/groups.sort.repo
 * @req FR:reactor/queue/groups.others.sort
 * @req FR:reactor/queue/policy.first-repos
 */
export function groupKey(group: GroupId, pr: QueueFacts, d: RowDetail, s: SavedFor, ctx?: RuleCtx): (number | string)[] {
  const big = Number.POSITIVE_INFINITY;
  const t = (x?: string) => Date.parse(x ?? '') || 0;
  switch (group) {
    case 'pending': return [t(s.action?.at ?? s.comment?.at ?? (d.autopilot ? pr.updatedAt : undefined))];
    case 'draft-review': case 'publish': case 'recommend-wait': case 'approval': case 'review': case 'unreviewed': case 'changes': case 'waiting': case 'waiting-draft': return [d.lines ?? big];
    case 'live-active': case 'live': return [d.server ? 0 : 1, d.lines ?? big];
    case 'autopilot': case 'autopilot-approved': case 'autopilot-attention': case 'autopilot-draft': return [d.xeLines ?? big, d.lines ?? big];
    case 'pinned': case 'my-wip': case 'waiting-wip': return [t(pr.updatedAt)];
    case 'snoozed': return [t(s.action?.until), pr.repo.toLowerCase(), pr.number];
    case 'decision': case 'paused': case 'fit': {
      const p = ctx?.policy;
      // A repo that no first repo names comes first. @req FR:reactor/queue/groups.sort.repo
      const first = p ? (firstIndex(p, pr.repo) === p.firstRepos.length ? -1 : firstIndex(p, pr.repo)) : 0;
      return [first, pr.repo.toLowerCase(), pr.number];
    }
    default: return [t(pr.createdAt)];
  }
}

const TEST_FILE = /(^|\/)(tests?|__tests__|e2e)\/|\.(test|spec)\.[cm]?[jt]sx?$|Tests?\.(cs|ps1)$/;
/** The facts of a PR in words: the changed spec and code lines, and its tests. @req FR:reactor/focus/layout.question.plain.autopilot.draft */
export function factsLine(pr: QueueFacts): string {
  const spec = specLinesOf(pr);
  if (spec === null) return '';
  const code = (pr.files ?? []).reduce((n, f) => n + (f.additions || 0) + (f.deletions || 0), 0) - spec;
  const ci = ciOf(pr.checks);
  const tests = !(pr.files ?? []).some((f) => TEST_FILE.test(f.path)) ? 'No tests.' : ci === 'passing' ? 'Tests included and passing.' : ci === 'failing' ? 'Tests included, checks failing.' : 'Tests included.';
  return `${spec} spec lines, ${code} code lines. ${tests}`;
}
