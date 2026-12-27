/**
 * The one-line cost note of the first Loop of a session: Start or Cancel, with a box that stops it for good. The box writes the host setting.
 * @req FR:reactor/actions/loop.cost
 */
import { useState } from 'react';
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle } from './genesis';
import { S } from './strings';

/** Whether this window already confirmed a Loop. Nothing else is kept between sessions. */
let confirmed = false;
export const loopConfirmed = (): boolean => confirmed;
export const resetLoopConfirmed = (): void => { confirmed = false; };

/** The host setting: `false` turns the note off. */
export const LOOP_CONFIRM = 'queue.loop.confirm';
export const loopNoteOff = (values: Record<string, string> | undefined): boolean => (values?.[LOOP_CONFIRM] ?? '').trim().toLowerCase() === 'false';

export function LoopCostDialog({ onStart, onCancel }: { onStart: (dontAsk: boolean) => void; onCancel: () => void }) {
  const [skip, setSkip] = useState(false);
  return (
    <Dialog open modalType="alert" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface data-testid="loop-cost">
        <DialogBody>
          <DialogTitle>{S.loopCostTitle}</DialogTitle>
          <DialogContent>
            <p>{S.loopCostBody}</p>
            <Checkbox checked={skip} onChange={(_, d) => setSkip(!!d.checked)} label={S.loopCostAsk} data-testid="loop-cost-skip" />
          </DialogContent>
          <DialogActions>
            <Button appearance="primary" data-testid="loop-cost-start" onClick={() => { confirmed = true; onStart(skip); }}>{S.loopCostStart}</Button>
            <Button appearance="secondary" data-testid="loop-cost-cancel" onClick={onCancel}>{S.loopCostCancel}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
