/**
 * The totals of Queued for AI, from one list of items. The nav, the Sweep flyout, and the Monitoring queue line all read these.
 * @req FR:reactor/sweep-driver/queue.totals
 */
import type { QueueItem, QueueTotals } from './types';

export function queueTotals(items: QueueItem[]): QueueTotals {
  const held = items.filter((i) => i.sub);
  const inProgress = held.filter((i) => i.state === 'running').length;
  // An idle item waits for CI, a review, or a merge, so it is watched and no pending work. @req FR:reactor/sweep-driver/queue.totals.idle
  const pending = held.filter((i) => i.state !== 'running' && !i.idle).length;
  const watching = held.filter((i) => i.state !== 'running' && i.idle).length;
  return { inProgress, pending, watching, total: inProgress + pending };
}
