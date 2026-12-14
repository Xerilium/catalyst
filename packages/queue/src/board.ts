/**
 * Board rules: scope, group, detail, and group order of each PR. Pure; no I/O.
 */
import type { Action, GroupId, PrAction, PrReport, QueueFacts, RowDetail, SavedActions } from './schema';
import { approvedByMe, isAutopilot, projectOf, same, stateOf, type RuleCtx } from './rules';
import { words } from './strings';

const norm = (s: string) => s.replace(/[\p{Extended_Pictographic}︎️‍]/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();
const label = (pr: QueueFacts, l: string) => pr.labels.some((x) => norm(x) === norm(l));
export const keyOf = (pr: Pick<QueueFacts, 'repo' | 'number'>) => `${pr.repo}#${pr.number}`;
const inList = (list: string[], repo: string) => list.some((e) => same(e, repo));
/**
 * The report of a PR, only when it covers the current head.
 * @req FR:reactor/queue/overlay.head
 */
const reportOf = (pr: QueueFacts, ctx: RuleCtx): PrReport | undefined => {
  const r = ctx.reports?.get(pr.url.toLowerCase());
  return r && r.headSha && pr.headOid && (pr.headOid.toLowerCase().startsWith(r.headSha.toLowerCase()) || r.headSha.toLowerCase().startsWith(pr.headOid.toLowerCase())) ? r : undefined;
};
const startedThread = (pr: QueueFacts, user: string) => (pr.threads ?? []).some((t) => !t.resolved && same(t.comments?.[0]?.author ?? '', user));
const startedAny = (pr: QueueFacts, user: string) => (pr.threads ?? []).some((t) => same(t.comments?.[0]?.author ?? '', user));

/** The session link of a report: an open session before an archived one. */
const agentOf = (r: PrReport | undefined): string | undefined => (r?.sessions?.find((x) => !x.archived) ?? r?.sessions?.[0])?.url;

/** The action the saved state puts on a PR, with the snooze already expired. */
export interface SavedFor { action?: PrAction; comment?: { text: string; at: string }; snoozed: boolean }
/** @req FR:reactor/queue/list.input */
export function savedFor(pr: QueueFacts, saved: SavedActions, now: Date): SavedFor {
  const key = keyOf(pr).toLowerCase();
  const action = saved.actions.find((a) => a.key.toLowerCase() === key);
  const comment = saved.comments.find((c) => c.key.toLowerCase() === key);
  const snoozed = action?.kind === 'snooze' && Date.parse(action.until ?? '') > now.getTime();
  return { ...(action && !(action.kind === 'snooze' && !snoozed) ? { action } : {}), ...(comment ? { comment } : {}), snoozed };
}

/**
 * True when the owner's concern includes the PR, and the policy does not drop it.
 * @req FR:reactor/queue/mine.others
 * @req FR:reactor/queue/mine.focus
 * @req FR:reactor/queue/mine.focus.sweep
 * @req FR:reactor/queue/mine.focus.milestone
 * @req FR:reactor/queue/mine.scope
 */
export function inScope(pr: QueueFacts, ctx: RuleCtx): boolean {
  const p = ctx.policy;
  const user = ctx.user;
  if (p.exclude.some((e) => [`${pr.repo}#${pr.number}`.toLowerCase(), pr.url.toLowerCase()].includes(e.trim().toLowerCase()))) return false;
  const mine = same(pr.author, user);
  if (!mine && (pr.draft || approvedByMe(pr, user))) return false;
  const inMilestone = p.focusMilestones.some((m) => same(m.repo, pr.repo) && same(m.name, pr.milestone?.name));
  if (inList(p.focus, pr.repo) && !mine && !pr.reviews.some((r) => same(r.author, user)) && !ctx.reports?.has(pr.url.toLowerCase()) && !inMilestone) return false;
  return true;
}

/** The group a report forces, when it names a known one. @req FR:reactor/queue/overlay.group */
const FORCED: Record<string, GroupId> = { decision: 'decision', review: 'review', approval: 'approval', live: 'live', fit: 'fit', paused: 'paused', changes: 'changes' };

/**
 * The first group a PR fits.
 * @req FR:reactor/queue/groups.first
 * @req FR:reactor/queue/groups.pending
 * @req FR:reactor/actions/comment.pending
 * @req FR:reactor/queue/groups.pending.except
 * @req FR:reactor/queue/groups.pending.live
 * @req FR:reactor/queue/groups.pending.threads
 * @req FR:reactor/queue/groups.pending.unreviewed
 * @req FR:reactor/queue/groups.fit.focus
 * @req FR:reactor/queue/groups.paused
 * @req FR:reactor/queue/groups.decision
 * @req FR:reactor/queue/groups.decision.ack
 * @req FR:reactor/queue/groups.decision.ai
 * @req FR:reactor/queue/groups.live
 * @req FR:reactor/queue/groups.approval
 * @req FR:reactor/queue/groups.review
 * @req FR:reactor/queue/groups.changes
 * @req FR:reactor/queue/groups.autopilot
 * @req FR:reactor/queue/groups.autopilot-approved
 * @req FR:reactor/queue/groups.sweep
 * @req FR:reactor/queue/groups.autopilot-review
 * @req FR:reactor/queue/groups.fit
 * @req FR:reactor/queue/groups.approved
 * @req FR:reactor/queue/overlay.group
 * @req FR:reactor/queue/overlay.answered
 * @req FR:reactor/queue/groups.holder.fallback
 */
export function boardGroupOf(pr: QueueFacts, ctx: RuleCtx, s: SavedFor): GroupId {
  const p = ctx.policy;
  const user = ctx.user;
  const mine = same(pr.author, user);
  const r = reportOf(pr, ctx);
  // A live test mark moves the PR to its group only once a server runs. @req FR:reactor/queue/groups.pending.except
  if (s.action?.kind === 'live') return r?.server ? 'live' : 'pending';
  if (s.action || s.comment) return 'pending';
  const forced = r?.group ? FORCED[r.group] : undefined;
  const paused = label(pr, p.labels.paused);
  if (paused) return 'paused';
  if (forced === 'decision' || (!r?.answered && (r?.verdict === 'escalate' || r?.state === 'escalated'))) return 'decision';
  const st = stateOf(pr, ctx);
  const asks = st.source === 'rule' && st.owner === 'me' && !st.noAsk && !pr.checks.some((c) => c.state === 'action');
  if (asks && !r?.answered && !r) return 'decision';
  if (label(pr, 'Needs: Live test')) return 'live';
  if (forced) return forced;
  if (!mine) {
    if (startedThread(pr, user)) return 'changes';
    if (!approvedByMe(pr, user) && !startedAny(pr, user)) return r?.verdict === 'approve' ? 'approval' : r?.verdict ? 'review' : 'pending';
    return 'fit';
  }
  // Staff merge a focus-repo PR, so no Autopilot group fits it.
  if (inList(p.focus, pr.repo)) return 'fit';
  // The sweep must resolve the owner's own threads before the PR reaches a Needs Autopilot group.
  if (!isAutopilot(pr, p) && startedThread(pr, user)) return 'pending';
  const approved = pr.reviews.some((v) => v.state === 'APPROVED' && !same(v.author, user)) || pr.reviews.some((v) => same(v.author, user) && v.state === 'APPROVED');
  if (!isAutopilot(pr, p)) return approved ? 'autopilot-approved' : 'autopilot';
  const holderMe = r?.holder ? r.holder.trim().toLowerCase() === 'me' || same(r.holder, user) : label(pr, 'Needs: Attention');
  return holderMe ? 'sweep' : 'autopilot-review';
}

const GROUP_ACTION: Record<GroupId, Action> = {
  pending: 'wait', approval: 'approve', decision: 'decide', review: 'review', live: 'validate', 'autopilot-approved': 'autopilot', autopilot: 'autopilot',
  sweep: 'sweep', 'autopilot-review': 'review', paused: 'wait', changes: 'wait', waiting: 'wait', fit: 'wait',
};
export const actionOfGroup = (g: GroupId): Action => GROUP_ACTION[g];

const TYPES: Record<string, NonNullable<RowDetail['type']>> = { feat: 'feat', feature: 'feat', fix: 'fix', song: 'song', album: 'album', ai: 'AI', fr: 'feat' };
/**
 * Type, feature, and subject from a title.
 * @req FR:reactor/queue/rows.type
 * @req FR:reactor/queue/rows.type.focus
 * @req FR:reactor/queue/rows.feature
 */
export function parseTitle(title: string): Pick<RowDetail, 'subject' | 'type' | 'feature'> {
  const num = /^(FR|AI)\s+(#\d+):\s*(.+)$/i.exec(title);
  if (num) return { type: TYPES[num[1]!.toLowerCase()]!, feature: num[2]!, subject: num[3]!.trim() };
  const m = /^(\w+)(?:\(([^)]*)\))?!?:\s*(.+)$/.exec(title);
  const type = m ? TYPES[m[1]!.toLowerCase()] : undefined;
  if (m && type) return { type, ...(m[2] ? { feature: m[2] } : {}), subject: m[3]!.trim() };
  return { subject: title };
}

/** Why no group fits a PR: the rule that left it out. @req FR:reactor/queue/groups.fit.reason */
function fitWhy(pr: QueueFacts, ctx: RuleCtx, r: PrReport | undefined): string {
  if (same(pr.author, ctx.user) && inList(ctx.policy.focus, pr.repo)) return 'Staff merge this PR. Autopilot is off here.';
  if (r?.group === 'fit') return 'The AI review put it here.';
  if (approvedByMe(pr, ctx.user)) return 'You approved it.';
  if (startedAny(pr, ctx.user)) return 'You started a thread. None is open.';
  return 'No group fits it.';
}

const xeLinesOf = (pr: QueueFacts): number | undefined => (pr.files ? pr.files.filter((f) => f.path.startsWith('.xe/')).reduce((n, f) => n + f.additions + f.deletions, 0) : undefined);
const linesOf = (pr: QueueFacts): number | undefined => (pr.files ? pr.files.reduce((n, f) => n + f.additions + f.deletions, 0) : undefined);
const cut = (t: string | undefined, n: number) => (t ? words(t, n) : undefined);
const some = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length))) as Partial<T>;

/**
 * Everything the board shows about one PR beyond its row line.
 * @req FR:reactor/queue/rows.fields
 * @req FR:reactor/queue/rows.fields.xe
 * @req FR:reactor/queue/rows.fields.age
 * @req FR:reactor/queue/rows.milestone
 * @req FR:reactor/queue/rows.ignored
 * @req FR:reactor/queue/groups.author
 * @req FR:reactor/queue/overlay.fields
 * @req FR:reactor/queue/overlay.fields.words
 * @req FR:reactor/queue/groups.decision.fields
 * @req FR:reactor/queue/groups.decision.items
 * @req FR:reactor/queue/groups.review.blocker
 * @req FR:reactor/queue/groups.live.server
 * @req FR:reactor/queue/groups.live.steps
 * @req FR:reactor/queue/rows.emoji
 * @req FR:reactor/queue/rows.ignored
 * @req FR:reactor/queue/mine.ignored
 * @req FR:reactor/queue/groups.review.eta
 * @req FR:reactor/queue/rows.agent
 * @req FR:reactor/queue/rows.agent.source
 * @req FR:reactor/queue/rows.agent.source.head
 * @req FR:reactor/queue/groups.fit.reason
 */
export function detailOf(pr: QueueFacts, ctx: RuleCtx, group: GroupId, s: SavedFor): RowDetail {
  const r = reportOf(pr, ctx);
  const st = stateOf(pr, ctx);
  const answered = !!r?.answered;
  const blocker = group === 'review' || group === 'changes' ? cut(r?.blocker ?? (st.blocker || undefined), 19) : undefined;
  return {
    ...parseTitle(pr.title),
    ...some({
      author: same(pr.author, ctx.user) ? undefined : pr.author, lines: linesOf(pr), xeLines: xeLinesOf(pr), updatedAt: pr.updatedAt, wipAt: pr.wipAt,
      emoji: ctx.policy.emoji?.[pr.repo.toLowerCase()] ?? ctx.policy.emoji?.[pr.repo.slice(0, pr.repo.indexOf('/')).toLowerCase()], agent: agentOf(ctx.reports?.get(pr.url.toLowerCase())),
      milestone: pr.milestone, ignored: inList(ctx.policy.ignore, pr.repo) ? true : undefined,
      verdict: r?.verdict, why: cut(r?.why ?? (group === 'fit' ? fitWhy(pr, ctx, r) : undefined), 19), blocker,
      items: r?.items?.map((i) => words(i, 9)),
      context: cut(r?.context, 19), problem: cut(r?.problem, 19), proposal: cut(r?.proposal, 19),
      ask: answered ? undefined : cut(r?.ask ?? (group === 'decision' ? st.blocker : undefined), 19),
      steps: r?.steps?.map((t) => words(t, 9)), server: r?.server, holder: r?.holder, eta: (group === 'review' || group === 'pending') && !r?.verdict ? r?.eta : undefined,
      pending: s.action ? { kind: s.action.kind, at: s.action.at } : s.comment ? { kind: 'comment', at: s.comment.at } : undefined,
    }),
  };
}

/**
 * The earliest-due milestone not yet past that has open PRs, per repo.
 * @req FR:reactor/queue/rows.milestone.latest
 */
export function latestMilestones(facts: QueueFacts[], now: Date): Map<string, string> {
  const best = new Map<string, { name: string; due: number }>();
  for (const f of facts) {
    const due = Date.parse(f.milestone?.dueOn ?? '');
    if (!f.milestone || !(due >= now.getTime())) continue;
    const cur = best.get(f.repo);
    if (!cur || due < cur.due) best.set(f.repo, { name: f.milestone.name, due });
  }
  return new Map([...best].map(([k, v]) => [k, v.name]));
}

/**
 * The sort key inside a group: lower first.
 * @req FR:reactor/queue/groups.pending.sort
 * @req FR:reactor/queue/groups.approval.sort
 * @req FR:reactor/queue/groups.review.sort
 * @req FR:reactor/queue/groups.live.sort
 * @req FR:reactor/queue/groups.autopilot.sort
 * @req FR:reactor/queue/groups.autopilot-approved.sort
 * @req FR:reactor/queue/groups.sweep.sort
 * @req FR:reactor/queue/groups.autopilot-review.sort
 * @req FR:reactor/queue/groups.sort.repo
 */
export function groupKey(group: GroupId, pr: QueueFacts, d: RowDetail, s: SavedFor, ctx?: RuleCtx): (number | string)[] {
  const big = Number.POSITIVE_INFINITY;
  const t = (x?: string) => Date.parse(x ?? '') || 0;
  switch (group) {
    case 'pending': return [t(s.action?.at ?? s.comment?.at)];
    case 'approval': case 'review': case 'changes': return [d.lines ?? big];
    case 'live': return [d.server ? 0 : 1, d.lines ?? big];
    case 'autopilot': case 'autopilot-approved': return [d.xeLines ?? big, d.lines ?? big];
    case 'sweep': case 'autopilot-review': return [t(pr.updatedAt)];
    case 'decision': case 'paused': case 'fit': {
      const p = ctx?.policy;
      const project = p ? p.projects.findIndex((x) => x.name === projectOf(pr.repo, p)) : -1;
      const first = p ? Number(!p.firstRepos.some((f) => same(f, pr.repo.split('/')[1] ?? ''))) : 0;
      return [project < 0 ? Number.MAX_SAFE_INTEGER : project, first, pr.repo.toLowerCase(), pr.number];
    }
    default: return [t(pr.createdAt)];
  }
}
