/**
 * The totals of Queued for AI, from one list of items. The nav, the Sweep flyout, and the Monitoring queue line all read these.
 * @req FR:reactor/sweep-driver/queue.totals
 * @req FR:reactor/sweep-driver/queue.totals.one
 */
import type { QueueItem, QueueTotals } from './types';

export function queueTotals(items: QueueItem[]): QueueTotals {
  const held = items.filter((i) => i.sub && !i.blocked);
  const inProgress = held.filter((i) => i.state === 'running').length;
  // A PR that waits for CI, a review, or a merge is no item, so nothing here is watched. @req FR:reactor/sweep-driver/queue.totals.idle
  const pending = held.filter((i) => i.state !== 'running').length;
  return { inProgress, pending, total: inProgress + pending };
}

/** The cause and the way out of an item that no run can move now, by why it waits. @req FR:reactor/sweep-driver/queue.totals.blocked */
export function blockedOf(why: string | undefined): { cause: string; unblock: string } | undefined {
  const text = why ?? '';
  const merge = /^Merge waits: (.*)$/s.exec(text)?.[1];
  if (merge) return { cause: text, unblock: /no checks/.test(merge) ? 'Add a CI check to the repo, or merge on GitHub' : /^Hold:/.test(merge) ? 'Remove the hold' : /checks are/.test(merge) ? 'Green checks' : 'Reactor tries again in 30 minutes' };
  if (/WIP label/.test(text)) return { cause: text, unblock: 'Remove the WIP label' };
  if (/^parked: /.test(text)) return { cause: text.slice(8), unblock: 'A change to the PR starts it again' };
  if (/^gave up after /.test(text)) return { cause: text, unblock: 'Select Retry' };
  if (/draft review/.test(text)) return { cause: text, unblock: 'Publish or delete your draft review' };
  if (/^Waiting on CI: /.test(text)) return { cause: text, unblock: 'CI finishes' };
  return undefined;
}
