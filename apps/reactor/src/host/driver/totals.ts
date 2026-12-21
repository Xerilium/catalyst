/**
 * The totals of Queued for AI, from one list of items. The nav, the Sweep flyout, and the Monitoring queue line all read these.
 * @req FR:reactor/sweep-driver/queue.totals
 */
import type { QueueItem, QueueTotals } from './types';

export function queueTotals(items: QueueItem[]): QueueTotals {
  const held = items.filter((i) => i.sub);
  const inProgress = held.filter((i) => i.state === 'running').length;
  const pending = held.length - inProgress;
  return { inProgress, pending, total: inProgress + pending };
}
