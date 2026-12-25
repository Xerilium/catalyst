import { useMemo, useState } from 'react';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Play24Regular } from '../genesis';
import { S, t } from '../strings';
import { preDefault, preKpis, preRows, type PreChoice, type PreInput, type PreOptions } from './preset';

/**
 * The questions before Focus starts: what to include, with the live count of the cards it makes.
 * @req FR:reactor/focus/pre
 * @req FR:reactor/focus/pre.start
 */
export function PreFocus({ input, options, cards, onStart, onClose }: {
  input: PreInput; options: PreOptions;
  /** The cards the rows make, for the count. */
  cards: (rows: QueueRow[]) => QueueRow[];
  onStart: (rows: QueueRow[]) => void; onClose: () => void;
}) {
  const [c, setC] = useState<PreChoice>(() => preDefault(options));
  const rows = useMemo(() => cards(preRows(input, c)), [input, c, cards]);
  const k = preKpis(rows);
  const box = (id: string, label: string, on: boolean, set: (v: boolean) => void) => (
    <label key={id} className="rx-pf-opt" data-testid={`pre-${id}`}>
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface className="rx-pf" aria-label={S.preTitle} data-testid="pre-focus">
        <DialogBody>
          <DialogTitle>{S.preTitle}</DialogTitle>
          <DialogContent>
            <p className="rx-pf-kpi" data-testid="pre-kpis">{t('preKpis', { n: k.prs, files: k.files, lines: k.lines })}</p>
            <div className="rx-pf-opts">
              {options.pinned && box('pinned', S.preIncludePinned, c.pinned, (v) => setC({ ...c, pinned: v }))}
              {options.milestones.map((m) => box(`ms-${m}`, t('preIncludeMs', { name: m }), c.ms[m] === true, (v) => setC({ ...c, ms: { ...c.ms, [m]: v } })))}
              {options.noMilestone && box('none', S.preIncludeNone, c.noMs, (v) => setC({ ...c, noMs: v }))}
              {options.others.map((m) => box(`other-${m}`, t('preIncludeOther', { name: m }), c.other[m] === true, (v) => setC({ ...c, other: { ...c.other, [m]: v } })))}
              {options.all && box('all', S.preIncludeAll, c.all, (v) => setC({ ...c, all: v }))}
            </div>
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" data-testid="pre-cancel" onClick={onClose}>{S.preCancel}</Button>
            <Button appearance="primary" data-testid="pre-start" icon={<Play24Regular />} disabled={rows.length === 0} title={rows.length === 0 ? S.focusNothing : undefined} onClick={() => onStart(rows)}>{t('preStart', { n: rows.length })}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
