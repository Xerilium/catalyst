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

/** The words of a draft review of the owner, the same on every surface. @req FR:reactor/sweep-driver/queue.held.owner */
export const DRAFT_HELD = 'You have a draft review';

/**
 * Where a PR that no run will act on belongs, by why it waits; undefined when a run will act on it.
 * With no place, the PR list already shows the state.
 * @req FR:reactor/sweep-driver/queue.held
 * @req FR:reactor/sweep-driver/queue.held.owner
 */
export function heldOf(why: string | undefined): { place?: QueueItem['place'] } | undefined {
  const text = why ?? '';
  const waits = (gate: string) => ({ place: { group: 'waiting-review' as const, gate } });
  const owner = (cause: string) => ({ place: { group: 'decision' as const, cause } });
  if (/draft review|review that isn't published/.test(text)) return { place: { group: 'draft-review', gate: DRAFT_HELD } };
  if (/WIP label|still (being )?working on|still being worked on|with another person/.test(text)) return {};
  if (/^waiting for the PR to change|^gave up after |could not fix the conflict|waiting for your answer/.test(text)) return owner(text);
  // A short wait holds the start: the PR is not queued until it ends. @req FR:reactor/sweep-driver/queue.process
  // Reactor's own wait waits on nobody: the PR keeps its group, with the wait on the row. @req FR:reactor/sweep-driver/queue.held.own-wait
  if (/^cooldown |^waiting after a /.test(text)) return {};
  if (/^Waiting on CI: |set up cloud runs/.test(text)) return waits(text);
  const merge = /^Not merged yet: (.*)$/s.exec(text)?.[1];
  if (merge === undefined) return undefined;
  // A run is queued for these, or will be. @req FR:reactor/sweep-driver/merge.waits.loop @req FR:reactor/sweep-driver/merge.read.sweep
  if (/pr-loop|PR loop|waits for AI/.test(merge)) return {};
  return /code owner|approval from|more approvals|checks failed|checks to finish|still running|waiting on its author|asked for changes|review thread|GitHub is|It's stacked|merge queue|still merging|It's paused|marked blocked|by hand/i.test(merge) ? waits(text) : owner(text);
}
