/**
 * The marks of a flow of steps: one label over one bar per step. The count is for screen readers only.
 * @req FR:reactor/setup/wizard.indicator
 */
import { t } from './strings';

export function StepProgress({ steps, current, label }: { steps: string[]; /** The step in view, from 1. */ current: number; label: string }) {
  return (
    <ol className="rx-sp" aria-label={label}>
      {steps.map((name, i) => {
        const n = i + 1;
        const state = n < current ? 'done' : n === current ? 'current' : 'todo';
        return (
          <li key={name} data-state={state} aria-current={state === 'current' ? 'step' : undefined}>
            <span className="rx-sp-bar" aria-hidden />
            <span className="rx-sp-name"><span className="rx-sr">{t('setupStepOf', { n, total: steps.length })}: </span>{name}</span>
          </li>
        );
      })}
    </ol>
  );
}
