/**
 * What a run handled: the end of the last run of a PR and what the board showed after it, so only a real change brings the PR back.
 */
import type { QueueRow } from '@xerilium/catalyst-queue/schema';

/** The end of the last run (ms), and the activity and update time the first board read after it showed. */
export interface HandledMark { end: number; fp?: string; upd?: string }

/**
 * What a run can act on: the head commit, the reviews and comments, and the blockers. A new label leaves it the same.
 * Undefined when the row carries no activity, as a list saved by an older host.
 * @req FR:reactor/sweep-driver/auto.handled
 * @req FR:reactor/queue/rows.fields.activity
 */
export function activityOf(r: QueueRow): string | undefined {
  const x = r.detail;
  if (!x || (x.head === undefined && x.talk === undefined)) return undefined;
  return JSON.stringify([x.head ?? '', x.talk ?? 0, x.blockers ?? {}]);
}

/**
 * Whether the PR changed after the run of the mark. The first board read after the run sets the baseline, so the commits and comments of the run itself do not count.
 * Answers the new mark when the baseline was set now.
 * @req FR:reactor/sweep-driver/auto.handled
 * @req FR:reactor/sweep-driver/auto.handled.baseline
 */
export function changedSince(m: HandledMark, r: QueueRow, boardAt: number): { changed: boolean; mark?: HandledMark } {
  const upd = r.detail?.updatedAt;
  if (m.fp === undefined) {
    if (!(boardAt > m.end)) return { changed: false };
    return { changed: false, mark: { ...m, fp: activityOf(r) ?? '', ...(upd ? { upd } : {}) } };
  }
  const fp = activityOf(r);
  if (fp !== undefined && m.fp !== '') return { changed: fp !== m.fp };
  // With no activity to compare, a later update time counts.
  return { changed: Date.parse(upd ?? '') > Date.parse(m.upd ?? '') || (!m.upd && Date.parse(upd ?? '') > m.end) };
}
