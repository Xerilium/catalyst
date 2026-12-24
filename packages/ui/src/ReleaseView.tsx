/**
 * The release view: one milestone of the board with its progress, due date, open PRs, publish state, and the Focus action.
 * @req FR:reactor/releases/view.@page
 * @req FR:reactor/releases/view.progress
 * @req FR:reactor/releases/view.due
 * @req FR:reactor/releases/view.left
 * @req FR:reactor/releases/publish.state.set
 * @req FR:reactor/releases/focus.button
 * @req FR:reactor/releases/focus.button.publishing
 */
import type { GroupId, QueueRow } from '@xerilium/catalyst-queue/schema';
import { Button } from './genesis';
import { StatusIcon } from './statusIcon';
import { S, groupTitle, t } from './strings';
import { SecondaryToggle } from './toggles';

export type PublishState = 'planned' | 'publishing';

const DAY = 86_400_000;
const LEFT_MAX = 8;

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

export function ReleaseView({ name, rows, groups, state, now, focusCount, onState, onFocus }: {
  name: string; rows: QueueRow[]; groups: { id: GroupId; rows: QueueRow[] }[]; state: PublishState; now: number; focusCount: number;
  onState: (s: PublishState) => void; onFocus: () => void;
}) {
  const due = dueLine(rows.find((r) => r.detail?.milestone?.dueOn)?.detail?.milestone?.dueOn, now);
  const left = groups.flatMap((g) => g.rows.map((r) => [g.id, r] as const));
  return (
    <section className="rx-rel" role="region" aria-label={t('relRegion', { name })} data-state={state}>
      <div className="rx-relh">
        <h2>{name}</h2>
        <span className="rx-m rx-reld" data-past={due.past || undefined}>{due.past && <StatusIcon tone="warning" />}{due.text}</span>
        <span className="rx-grow" />
        <SecondaryToggle label={S.relState} items={[['planned', S.relPlanned], ['publishing', S.relPublishing]] as const} value={state} onPick={onState} />
        {state === 'publishing'
          ? <Button size="small" appearance="primary" className="rx-relp" onClick={onFocus} disabled={focusCount === 0}>{S.relFocusRelease}</Button>
          : <Button size="small" onClick={onFocus} disabled={focusCount === 0}>{t('relFocus', { n: focusCount })}</Button>}
      </div>
      <ul className="rx-relc" aria-label={S.relGroups}>
        {groups.map((g) => <li key={g.id}><b>{g.rows.length}</b> {groupTitle(g.id)}</li>)}
      </ul>
      <ul className="rx-rell" aria-label={S.relLeft}>
        {left.slice(0, LEFT_MAX).map(([g, r]) => <li key={`${r.repo}#${r.number}`}><span className="rx-relt">{r.title}</span><span className="rx-m">{groupTitle(g)}</span></li>)}
        {left.length > LEFT_MAX && <li className="rx-m">{t('relMore', { n: left.length - LEFT_MAX })}</li>}
      </ul>
    </section>
  );
}
