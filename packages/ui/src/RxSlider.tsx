/**
 * The one slider of the app: the same track, fill, thumb, value label, and disabled look everywhere.
 * Every slider in the app is this component, so none can differ.
 * @req FR:reactor/board-page/look.slider
 */
import type { ReactElement } from 'react';
import { Slider } from './genesis';

export function RxSlider({ min, max, step = 1, value, label, disabled, onChange, onCommit }: {
  min: number; max: number; step?: number; value: number; label: string; disabled?: boolean;
  /** The value while the owner drags. */ onChange: (n: number) => void;
  /** The owner let go. */ onCommit: () => void;
}): ReactElement {
  return (
    <div className="rx-slw" data-disabled={disabled || undefined} onPointerUp={onCommit} onKeyUp={onCommit}>
      <Slider min={min} max={max} step={step} disabled={disabled} value={Math.min(Math.max(value, min), max)} input={{ 'aria-label': label }} onChange={(_, d) => onChange(d.value)} />
    </div>
  );
}
