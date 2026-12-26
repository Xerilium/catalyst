/**
 * The totals of Queued for AI, from one list of items. The nav, the Sweep flyout, and the Monitoring queue line all read these.
 * @req FR:reactor/sweep-driver/queue.totals
 * @req FR:reactor/sweep-driver/queue.totals.one
 */
import type { QueueItem, QueueTotals } from './types';

export function queueTotals(items: QueueItem[]): QueueTotals {
  const held = items.filter((i) => i.sub);
  const inProgress = held.filter((i) => i.state === 'running').length;
  // A PR that waits for CI, a review, or a merge is no item, so nothing here is watched. @req FR:reactor/sweep-driver/queue.totals.idle
  const pending = held.filter((i) => i.state !== 'running').length;
  return { inProgress, pending, total: inProgress + pending };
}
