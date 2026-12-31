/**
 * The way through a focus queue: Back, one segment per card, and Skip. A long queue draws one bar.
 * @req FR:reactor/focus/progress.track
 * @req FR:reactor/focus/back.show
 */
import { S } from '../strings';
import { Button, ChevronLeft16Regular, ChevronRight16Regular } from '../genesis';

/** The most cards that get a segment each. */
export const MAX_STEPS = 40;

export function FocusRail({ keys, at, done, onBack, onSkip }: { keys: string[]; at: string; done: string[]; onBack?: () => void; onSkip: () => void }) {
  const here = keys.indexOf(at);
  const state = (k: string, i: number) => (done.includes(k) ? 'cleared' : k === at ? 'cur' : i < here ? 'passed' : 'step');
  return (
    <div className="rx-fo-rail" data-testid="focus-rail">
      {onBack
        ? <Button appearance="subtle" size="small" icon={<ChevronLeft16Regular />} data-testid="focus-back-card" aria-label={S.focusBackCard} title={S.focusBackCard} onClick={onBack} />
        : <span className="rx-fo-railgap" />}
      <div className="rx-sh" aria-hidden>
        {keys.length <= MAX_STEPS
          ? keys.map((k, i) => <span key={k} className="rx-sh-seg" data-testid="focus-step" data-s={state(k, i)}><i /></span>)
          : <progress className="rx-fo-bar" max={keys.length} value={Math.max(here, done.length)} />}
      </div>
      <Button appearance="subtle" size="small" icon={<ChevronRight16Regular />} data-testid="focus-skip" aria-label={S.focusSkip} title={S.focusSkip} onClick={onSkip} />
    </div>
  );
}
