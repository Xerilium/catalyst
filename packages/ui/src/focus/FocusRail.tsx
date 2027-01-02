/**
 * The way through a focus queue: Back, one segment per card, and Skip. A long queue draws one bar.
 * @req FR:reactor/focus/progress.track
 * @req FR:reactor/focus/back.show
 */
import type { ReactNode } from 'react';
import { S, t } from '../strings';
import { Button, ChevronLeft16Regular, ChevronRight16Regular } from '../genesis';

/** The most cards that get a segment each. */
export const MAX_STEPS = 40;

export function FocusRail({ keys, at, done, onBack, onSkip, track }: { keys: string[]; at: string; done: string[]; onBack?: () => void; onSkip?: () => void; track?: ReactNode }) {
  const here = keys.indexOf(at);
  const passed = keys.filter((k) => done.includes(k)).length;
  const state = (k: string, i: number) => (done.includes(k) ? 'cleared' : k === at ? 'cur' : i < here ? 'passed' : 'step');
  return (
    <div className="rx-fo-rail" data-testid="focus-rail">
      {onBack
        ? <Button appearance="subtle" size="small" icon={<ChevronLeft16Regular />} data-testid="focus-back-card" aria-label={S.focusBackCard} title={S.focusBackCard} onClick={onBack} />
        : <span className="rx-fo-railgap" />}
      {/* @req FR:reactor/focus/progress.track.one */}
      {track ?? (
        // @req FR:reactor/focus/progress.track.a11y
        <div className="rx-sh" role="progressbar" aria-label={S.focusProgress} aria-valuemin={0} aria-valuemax={keys.length} aria-valuenow={passed} aria-valuetext={t('focusProgressText', { n: passed, m: keys.length })}>
          {keys.length <= MAX_STEPS
            ? keys.map((k, i) => <span key={k} className="rx-sh-seg" data-testid="focus-step" data-s={state(k, i)}><i /></span>)
            : <progress className="rx-fo-bar" aria-hidden max={keys.length} value={Math.max(here, done.length)} />}
        </div>
      )}
      {onSkip
        ? <Button appearance="subtle" size="small" icon={<ChevronRight16Regular />} iconPosition="after" data-testid="focus-skip" title={S.focusSkip} onClick={onSkip}>{S.focusSkip /* @req FR:reactor/focus/back.show.word */}</Button>
        : <span className="rx-fo-railgap" />}
    </div>
  );
}
