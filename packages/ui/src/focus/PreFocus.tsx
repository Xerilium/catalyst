import { useMemo, useState } from 'react';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Play24Regular } from '../genesis';
import { S, t } from '../strings';
import { numText } from '../format';
import { preKpis, preRows, type PreBox } from './preset';

/**
 * The questions before Focus starts: what to include, with the live count of the cards it makes.
 * @req FR:reactor/focus/pre
 * @req FR:reactor/focus/pre.start
 * @req FR:reactor/focus/pre.kpis
 */
export function PreFocus({ boxes, cards, onStart, onClose }: {
  boxes: PreBox[];
  /** The cards the rows make, for the counts. */
  cards: (rows: QueueRow[]) => QueueRow[];
  onStart: (rows: QueueRow[]) => void; onClose: () => void;
}) {
  const [on, setOn] = useState<Record<string, boolean>>({});
  const rows = useMemo(() => cards(preRows(boxes, on)), [boxes, on, cards]);
  const k = preKpis(rows);
  const label = (b: PreBox, n: number) => {
    const text = b.kind === 'pair' ? t('preIncludeMs', { name: `${b.alias} ${b.milestone}` }) : b.kind === 'other' ? t('preIncludeOther', { name: b.alias ?? '' }) : b.kind === 'pinned' ? S.preIncludePinned : b.kind === 'repos' ? S.preIncludeRepos : b.id === 'all' ? S.preIncludeAllView : S.preIncludeNone;
    return b.kind === 'pair' || b.id === 'all' ? text : t('preWithCount', { text, n });
  };
  const shown = boxes.map((b) => ({ b, n: cards(b.rows).length })).filter((x) => x.n > 0);
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface className="rx-pf" aria-label={S.preTitle} data-testid="pre-focus">
        <DialogBody>
          <DialogTitle>{S.preTitle}</DialogTitle>
          <DialogContent>
            <p className="rx-pf-kpi" data-testid="pre-kpis">{[t('preKpiPrs', { n: k.prs }), k.files ? t('preKpiFiles', { n: numText(k.files) }) : '', k.lines ? t('preKpiLines', { n: numText(k.lines) }) : '', k.spec ? t('preKpiSpec', { n: numText(k.spec) }) : ''].filter(Boolean).join(' · ')}</p>
            <div className="rx-pf-opts">
              {shown.map(({ b, n }) => <Checkbox key={b.id} data-testid={`pre-${b.id}`} label={label(b, n)} checked={(b.kind === 'other' && on.allrepos === true) || (on[b.id] ?? b.on)} disabled={b.kind === 'other' && on.allrepos === true} onChange={(_, d) => setOn({ ...on, [b.id]: !!d.checked })} />)}
            </div>
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" data-testid="pre-cancel" onClick={onClose}>{S.preCancel}</Button>
            {/* @req FR:reactor/focus/pre.start */}
            <Button appearance="primary" data-testid="pre-start" icon={<Play24Regular />} disabled={rows.length === 0} title={rows.length === 0 ? S.focusNothing : undefined} onClick={() => onStart(rows)}>{t('preStart', { n: rows.length })}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
