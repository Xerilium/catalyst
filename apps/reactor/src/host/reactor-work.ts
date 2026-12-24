/**
 * Queued for AI is the one home of all the work Reactor does or will do. This puts each PR Reactor holds there, with its subgroup,
 * and flags a My WIP row that has no run of Reactor.
 * @req FR:reactor/queue/groups.pending.reactor
 * @req FR:reactor/queue/groups.pending.sub
 */
import { QUEUED_SUBS, approvedClean, type QueueList, type QueuedSub } from '@xerilium/catalyst-queue/schema';
import { questionFromProse, replySet } from '@xerilium/catalyst-queue/question';
import { noEffectSet } from '@xerilium/catalyst-queue/valid';

/** The question of a PR that waits for the owner: the options of its text, else a reply. The effect is the comment of the owner. @req FR:reactor/decisions/structured.actions.reply */
const askSet = (key: string, text: string) => { const s = questionFromProse(key, text); return s ? { ...s, action: 'comment' as const } : replySet(key, text); };

/** One piece of work Reactor does or will do on a PR. */
export interface ReactorWork { decide?: 'no-effect'; label?: string; tried?: string; key: string; sub?: QueuedSub; kind?: string; why?: string; rank?: number; origin?: 'asked' | 'auto'; autopilot?: boolean; approved?: boolean; /** An author reply the owner must decide: the reason. */ escalate?: string }

/** The groups that already ask the owner or hold the PR apart: a parked PR does not move out of them. */
const NOT_DECIDED = new Set<string | undefined>(['decision', 'pinned', 'snoozed', 'paused', 'my-wip', 'waiting-wip', 'draft-review', 'pending']);

export const WIP_NOTE = 'WIP label, no Reactor run';

export function withReactorWork(list: QueueList, work: ReactorWork[]): QueueList {
  // One subgroup for a PR: the first in the order of the subgroups wins.
  const best = new Map<string, ReactorWork>();
  const escalated = new Map<string, string>();
  const noEffect = new Map<string, ReactorWork>();
  for (const w of work) {
    const k = w.key.toLowerCase();
    if (w.decide) { noEffect.set(k, w); continue; }
    if (w.escalate) { escalated.set(k, w.escalate); continue; }
    const have = best.get(k);
    if (!w.sub || (have?.sub && QUEUED_SUBS.indexOf(w.sub) >= QUEUED_SUBS.indexOf(have.sub))) continue;
    best.set(k, w);
  }
  let changed = false;
  const queued = (r: QueueList['rows'][number], q: NonNullable<NonNullable<QueueList['rows'][number]['detail']>['queued']>) => {
    changed = true;
    return { ...r, group: 'pending' as const, detail: { ...(r.detail ?? {}), queued: q } as NonNullable<typeof r.detail> };
  };
  const rows = list.rows.map((r) => {
    const key = `${r.repo}#${r.number}`.toLowerCase();
    const w = best.get(key);
    // An author reply the AI cannot handle, or handled with no answer, goes to Needs decision, so the owner never misses it. @req FR:reactor/queue/groups.changes.replied
    const why = escalated.get(key);
    if (!w && r.detail?.authorReplied && r.group === 'changes') { changed = true; return { ...r, group: 'decision' as const, detail: { ...(r.detail ?? {}), ask: why ?? 'The author replied and nobody answered.', tag: 'Decide', question: askSet(`${r.repo}#${r.number}`, why ?? 'The author replied and nobody answered.') } as NonNullable<typeof r.detail> }; }
    // A run that changed nothing on a PR with the owner's blockers: the blockers by name, forward options, and the deep context apart. @req FR:reactor/decisions/structured.actions.noeffect
    const ne = noEffect.get(key);
    if (!w && ne && !NOT_DECIDED.has(r.group)) { changed = true; const set = noEffectSet(`${r.repo}#${r.number}`, r, ne.label ?? `${r.repo}#${r.number}`, ne.tried); return { ...r, group: 'decision' as const, detail: { ...(r.detail ?? {}), ask: set.summary, tag: 'Decide', question: set, ...(set.more ? { moreContext: set.more } : {}) } as NonNullable<typeof r.detail> }; }
    // An Autopilot PR that waits on a reviewer, and that Reactor starts nothing on, waits on others. @req FR:reactor/queue/groups.others.review
    if (r.group === 'sweep' && r.detail?.waitingReview && !w) { changed = true; return { ...r, group: 'waiting-review' as const }; }
    // A parked or gave-up PR is the owner's: Needs decision, with a precise question. @req FR:reactor/sweep-driver/queue.waiting.gone
    if (!w && why && !NOT_DECIDED.has(r.group)) { changed = true; return { ...r, group: 'decision' as const, detail: { ...(r.detail ?? {}), ask: why, tag: 'Decide', question: askSet(`${r.repo}#${r.number}`, why) } as NonNullable<typeof r.detail> }; }
    // Reactor's own agents add the WIP label: a PR with the label that Reactor holds shows in Queued for AI > WIP. @req FR:reactor/queue/groups.pending.wip
    if (w) return queued(r, { sub: r.detail?.wip ? 'wip' : w.sub!, ...(w.kind ? { kind: w.kind } : {}), ...(w.why ? { why: w.why } : {}), ...(w.rank ? { rank: w.rank } : {}), ...(w.origin ? { origin: w.origin } : {}), ...(w.autopilot || r.group === 'sweep' ? { autopilot: true, approved: approvedClean(r) } : {}) });
    // The WIP label of the owner's PR with no run of Reactor and no agent session: the row says why it stays. @req FR:reactor/queue/groups.pending.reactor
    if (r.group === 'my-wip' && r.detail?.wip && !r.detail.agent) { changed = true; return { ...r, detail: { ...(r.detail ?? {}), wipNote: WIP_NOTE } as NonNullable<typeof r.detail> }; }
    return r;
  });
  // The rows of Queued for AI go in processing order: the ranked ones first by rank, the rest after in their place. @req FR:reactor/sweep-driver/queue.rank
  if (changed) {
    const slots = rows.map((r, i) => (r.group === 'pending' ? i : -1)).filter((i) => i >= 0);
    const sorted = slots.map((i) => rows[i]!).sort((a, b) => (a.detail?.queued?.rank ?? Infinity) - (b.detail?.queued?.rank ?? Infinity));
    slots.forEach((i, n) => { rows[i] = sorted[n]!; });
  }
  return changed ? { ...list, rows } : list;
}
