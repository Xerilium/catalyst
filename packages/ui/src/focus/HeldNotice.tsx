/**
 * The one line for the newest held action, in Focus and on the board, over the bottom of the view.
 * @req FR:reactor/focus/undo.hold.notice
 * @req FR:reactor/focus/undo.hold.notice.overlay
 * @req FR:reactor/focus/undo.hold.one
 * @req FR:reactor/focus/undo.hold.keep.notice
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Callout } from '../callout';
import { Button } from '../genesis';
import { repoName } from '../board';
import { S, t } from '../strings';
import { HOLD_MS, type HoldStore } from './holds';
import './focus.css';

export function HeldNotice({ holds, onUndo }: { holds: HoldStore; onUndo: () => void }) {
  const held = useSyncExternalStore(holds.subscribe, holds.held);
  const h = held.at(-1);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!h) return undefined;
    const id = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(id);
  }, [h]);
  const pr = h ? `${repoName(h.row.repo)} ${h.row.number}` : '';
  return (
    <>
      {/* The words do not change with the countdown, so they are read once. @req FR:reactor/focus/undo.hold.notice.count @req FR:reactor/focus/a11y.announce */}
      <span className="rx-sr" aria-live="polite" data-testid="focus-held-said">{h ? t('focusHeldSaid', { action: h.label, pr }) : ''}</span>
      {h && (
        <Callout tone="info" className="rx-fo-held" role="group" aria-label={S.focusHeldGroup}>
          <span className="rx-sbt">{t('focusHeld', { action: h.label, pr, s: Math.min(HOLD_MS / 1000, Math.max(1, Math.ceil((h.at + HOLD_MS - Date.now()) / 1000))) })}{held.length > 1 ? ` ${t('focusHeldMore', { n: held.length - 1 })}` : ''}</span>
          <Button size="small" appearance="secondary" data-testid="focus-held-undo" aria-keyshortcuts="Meta+Z Control+Z" onClick={onUndo}>{S.focusUndo}</Button>
          <Button size="small" appearance="subtle" data-testid="focus-send-now" onClick={holds.flush}>{S.focusSendNow}</Button>
        </Callout>
      )}
    </>
  );
}
