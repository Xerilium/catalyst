/**
 * The path to ship: what each PR of a milestone is to the owner. A PR is a step only when its main button changes the PR.
 * @req FR:reactor/focus/path.step
 */
import { isNeedsMe, type GroupId, type QueueRow } from './schema';

export type StepKind = 'decision' | 'approve' | 'request-changes' | 'publish' | 'live' | 'autopilot' | 'stalled' | 'followup';
export type PathState = 'step' | 'ai' | 'others' | 'later';

export interface PathClass { state: PathState; step?: StepKind }

const AUTOPILOT_LEAVES: readonly GroupId[] = ['autopilot-approved', 'autopilot-attention', 'autopilot', 'autopilot-draft'];

const groupOf = (r: QueueRow): GroupId | undefined => (r.detail?.pinned ? r.detail.pinnedFrom : r.group);

/** True when the PR holds a real question: each question has at least two options. @req FR:reactor/focus/path.ready */
// @req FR:reactor/focus/path.ready.vague
export const realQuestion = (r: QueueRow): boolean => {
  const d = r.detail;
  const qs: { question?: string; options?: unknown[] }[] = [...(d?.question?.questions ?? []), ...(d?.decision?.questions ?? [])];
  // A fix that Reactor offers is one button. @req FR:reactor/focus/review.fix
  if (!qs.length && d?.cta) return true;
  return qs.length > 0 && qs.every((q) => !!q.question?.trim() && (q.options?.length ?? 0) >= 2);
};

/** The verdict of the AI review, once the review is ready. */
const reviewVerdict = (r: QueueRow): 'approve' | 'request-changes' | undefined => {
  const d = r.detail;
  const g = groupOf(r);
  if (d?.preparing) return undefined;
  const v = `${d?.verdict ?? ''}`;
  if (!v && !d?.brief) return undefined;
  if (/discuss|talk|unsure|not sure/i.test(v)) return undefined;
  if (/request(ing)? changes|changes? (are )?(needed|required)|not (safe|ready)|do not approve|block/i.test(v)) return 'request-changes';
  if (/approv|safe to merge|looks good|lgtm/i.test(v)) return 'approve';
  // The group says the verdict when the text does not. @req FR:reactor/focus/path.ready
  return g === 'approval' ? 'approve' : g === 'review' ? 'request-changes' : undefined;
};

/**
 * Where a PR sits on the path: a step for the owner, work of the AI, a wait on others, or later.
 * @req FR:reactor/focus/path.step
 * @req FR:reactor/focus/path.step.never
 * @req FR:reactor/focus/path.ai
 * @req FR:reactor/focus/path.ready
 * @req FR:reactor/focus/path.nomerge
 */
export function classify(r: QueueRow): PathClass {
  const d = r.detail;
  const g = groupOf(r);
  if ('followup' in r && (r as { followup?: unknown }).followup) return { state: 'step', step: 'followup' };
  if (d?.stalled) return { state: 'step', step: 'stalled' };
  // A question that waits for an answer is a step, whatever else runs on the PR. @req FR:reactor/focus/queue.one
  if (g === 'decision' && (d?.question?.state === 'open' || d?.question?.state === 'stale') && realQuestion(r)) return { state: 'step', step: 'decision' };
  if (d?.queued || d?.tori || g === 'pending' || d?.preparing) return { state: 'ai' };
  // A PR that Autopilot holds is no step for the owner, whichever surface set it. @req FR:reactor/focus/queue.live.gone
  // A question of an Autopilot PR still waits on the owner: Autopilot cannot go on without the answer. @req FR:reactor/focus/path.step.asks
  if (!d?.stalled && (d?.applied?.includes('autopilot') || d?.autopilot) && !(g === 'decision' && d.autopilot && realQuestion(r))) return { state: 'others' };
  if (!isNeedsMe(g)) return { state: g === 'snoozed' ? 'later' : 'others' };
  if (d?.question || d?.decision || g === 'decision') return realQuestion(r) ? { state: 'step', step: 'decision' } : { state: 'ai' };
  if (g === 'draft-review' || g === 'publish') return { state: 'step', step: 'publish' };
  if (g === 'live' || g === 'live-active') return { state: 'step', step: 'live' };
  // Autopilot cannot finish a PR before the one it waits on. @req FR:reactor/focus/path.step.waits
  if (d?.mine && d.waitsOn?.length && ((g && AUTOPILOT_LEAVES.includes(g)) || r.action === 'autopilot')) return { state: 'others' };
  if (g && AUTOPILOT_LEAVES.includes(g)) return d?.autopilot || d?.applied?.includes('autopilot') ? { state: 'others' } : { state: 'step', step: 'autopilot' };
  if (r.action === 'autopilot' && !d?.applied?.includes('autopilot')) return { state: 'step', step: 'autopilot' };
  const v = reviewVerdict(r);
  if (v) return { state: 'step', step: v };
  return { state: 'ai' };
}

/** True when the PR is a step for the owner. */
export const isStep = (r: QueueRow): boolean => classify(r).state === 'step';
