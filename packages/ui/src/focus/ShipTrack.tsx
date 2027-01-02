import { S, t } from '../strings';
import type { Seg, ShipInfo } from './ship';

/**
 * One segment for each PR of the milestone, by who owns each part. A click jumps to the step.
 * @req FR:reactor/focus/path.track
 * @req FR:reactor/focus/path.track.a11y
 */
export function ShipTrack({ info, line, onPick }: { info: ShipInfo; line: string; onPick: (s: Seg) => void }) {
  const word = (s: Seg) => ({ cleared: S.focusSegCleared, passed: S.focusSegPassed, cur: S.focusSegNeeds, step: S.focusSegNeeds, ai: S.focusSegAi, others: S.focusSegOthers, snoozed: S.focusSegSnoozed })[s.state];
  const label = (s: Seg) => (s.row ? t('focusSegTip', { pr: `${s.row.repo.split('/').pop()} ${s.row.number}`, title: s.row.detail?.subject ?? s.row.title, state: word(s) }) : t('focusSegGone', { pr: s.key }));
  return (
    <div className="rx-sh" data-testid="focus-track" role="group" aria-label={line}>
      {info.segs.map((s) => (
        <button key={s.key} type="button" className="rx-sh-seg" data-s={s.state} data-testid="focus-seg" aria-label={label(s)} title={label(s)} onClick={() => onPick(s) /* @req FR:reactor/focus/path.track.click */}><i /></button>
      ))}
    </div>
  );
}
