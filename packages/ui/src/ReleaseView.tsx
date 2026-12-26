/**
 * The release header: the name and due date of the one milestone the board shows. Focus is the one way to work a release.
 * @req FR:reactor/releases/view.@page
 * @req FR:reactor/releases/view.lean
 * @req FR:reactor/releases/view.due
 */
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { StatusIcon } from './statusIcon';
import { S, t } from './strings';

const DAY = 86_400_000;

/** The due line: the date and the days left or overdue, with whether it is past. */
export function dueLine(dueOn: string | undefined, now: number): { text: string; past: boolean } {
  if (!dueOn) return { text: S.relNoDue, past: false };
  const due = Date.parse(dueOn.length === 10 ? `${dueOn}T00:00:00Z` : dueOn);
  const today = Math.floor(now / DAY) * DAY;
  const days = Math.round((due - today) / DAY);
  const date = new Date(due).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  if (days === 0) return { text: t('relDueToday', { date }), past: false };
  if (days > 0) return { text: days === 1 ? t('relDueOne', { date }) : t('relDue', { date, n: days }), past: false };
  return { text: days === -1 ? t('relOverdueOne', { date }) : t('relOverdue', { date, n: -days }), past: true };
}

export function ReleaseView({ name, rows, now }: { name: string; rows: QueueRow[]; now: number }) {
  const due = dueLine(rows.find((r) => r.detail?.milestone?.dueOn)?.detail?.milestone?.dueOn, now);
  return (
    <section className="rx-rel" role="region" aria-label={t('relRegion', { name })}>
      <div className="rx-relh">
        <h2>{name}</h2>
        <span className="rx-m rx-reld" data-past={due.past || undefined}>{due.past && <StatusIcon tone="warning" />}{due.text}</span>
        <span className="rx-grow" />
      </div>
    </section>
  );
}
