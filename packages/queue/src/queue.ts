/**
 * The queue: which PRs wait on the owner, in one order, one action each.
 */
import type { Action, QueueList, QueueRow, QueueFacts } from './schema';
import { ciOf, compareRank, groupOf, isAgentText, isAutopilot, minutesOf, nextActionOf, projectOf, same, scoreOf, shaAtHead, specLinesOf, stateOf, type RuleCtx } from './rules';
import { reasonOf } from './strings';

/**
 * An agent reviewed the current head: a prefixed review on the head commit, or a report record for the head.
 * @req FR:reactor/queue/mine.reviewed
 * @req FR:reactor/queue/mine.reviewed.match
 * @req FR:reactor/queue/mine.reviewed.report
 */
export function reviewedAtHead(pr: QueueFacts, ctx: RuleCtx): boolean {
  const head = pr.headOid.toLowerCase();
  if (!head) return false;
  // Only the owner's login (agents post under it) counts, never a dismissed review.
  if (pr.reviews.some((v) => same(v.author, ctx.user) && v.state !== 'DISMISSED' && v.body && isAgentText(v.body, ctx.policy) && v.commitOid?.toLowerCase() === head)) return true;
  return shaAtHead(ctx.reports?.get(pr.url.toLowerCase())?.headSha, head);
}

/**
 * All rows in one flat order: lowest score first, then project order, first repos, oldest.
 * @req FR:reactor/queue/list.order
 * @req FR:reactor/queue/list.order.tie
 */
const ranked = <T extends Parameters<typeof compareRank>[0]>(rows: T[], policy: RuleCtx['policy']): T[] => [...rows].sort((a, b) => compareRank(a, b, policy));

/**
 * Facts to the queue. Pure.
 * @req FR:reactor/queue/list.reason
 * @req FR:reactor/queue/list.reason.once
 * @req FR:reactor/queue/list.action.set
 * @req FR:reactor/queue/list.action.only
 * @req FR:reactor/queue/hidden.live
 * @req FR:reactor/queue/hidden.stalled
 * @req FR:reactor/queue/hidden.count
 * @req FR:reactor/queue/hidden.unread
 */
export function buildQueue(facts: QueueFacts[], ctx: RuleCtx): QueueList {
  const seen = new Set<string>();
  const rows: (QueueRow & { score: number; unknown: boolean; createdAt: string })[] = [];
  const pendingLive: string[] = [];
  let stalled = 0;
  let total = 0;
  let unread = 0;
  for (const pr of facts) {
    const key = pr.url.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    total++;
    if (pr.unread) unread++;
    const group = groupOf(pr, ctx);
    if (!group) continue;
    const st = stateOf(pr, ctx);
    if (st.stalled) stalled++;
    // @req FR:reactor/queue/mine.autopilot
    if (group === 'processing' && same(pr.author, ctx.user)) continue;
    // @req FR:reactor/queue/mine.other
    if (st.owner === 'reviewer') continue;
    const next = nextActionOf(pr, ctx, group);
    // @req FR:reactor/queue/list.action
    const action: Action | null = next ?? (st.owner === 'me' ? 'decide' : null);
    // The label alone names no ask: hide it until an agent writes one. @req FR:reactor/queue/mine.ask
    if (st.noAsk) continue;
    // @req FR:reactor/queue/mine.owner
    if (!action) continue;
    // @req FR:reactor/queue/mine.reviewed
    if (!reviewedAtHead(pr, ctx)) continue;
    if (action === 'validate') { pendingLive.push(pr.url); continue; }
    const lines = specLinesOf(pr);
    rows.push({
      url: pr.url, repo: pr.repo, number: pr.number, title: pr.title, action,
      reason: reasonOf(action, st.blocker, { ci: ciOf(pr.checks), unresolved: (pr.threads ?? []).filter((t) => !t.resolved).length, reviewComments: pr.pendingReview?.comments.length ?? 0 }),
      minutes: minutesOf(action, lines, ctx.policy), project: projectOf(pr.repo, ctx.policy),
      score: scoreOf(action, lines, ctx.policy), unknown: lines === null, createdAt: pr.createdAt,
    });
  }
  return {
    v: 1, at: ctx.now.toISOString(), user: ctx.user,
    rows: ranked(rows, ctx.policy).map(({ score: _s, unknown: _u, createdAt: _c, ...r }) => r),
    pendingLive, stalled, hidden: total - rows.length - pendingLive.length, ...(unread ? { unread } : {}),
  };
}
