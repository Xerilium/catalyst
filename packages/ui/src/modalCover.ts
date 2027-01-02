/**
 * The shared signal that a dialog is open over the pane. The shell paints its view above the page, so it hides the view and the page shows a snapshot under the scrim.
 * A modal is any dialog surface; a popover or flyout counts only while it overlaps the pane's slot.
 * @req FR:reactor/app/pane.cover
 */
import { useEffect, useRef } from 'react';
import type { PaneHost } from './pane';

/**
 * A floating surface that covers the pane for as long as it is open, wherever it lands: dialogs, Fluent menus and popovers, listboxes, flyouts, balloons, pickers, and toasts. There is no geometry test for these.
 * @req FR:reactor/app/pane.cover
 */
export const MODAL_SELECTOR = ['.fui-DialogSurface', '[aria-modal="true"]', '[data-rx-modal]', '.fui-MenuPopover', '.fui-PopoverSurface', '[role="menu"]', '[role="listbox"]', '.rx-flyp', '.rx-fly', '.rx-rfpop', '.rx-npop', '.rx-balloon', '.rx-agcard', '.rx-infop', '.fui-InfoLabel__info', '.rx-slash', '.rx-picker', '.rx-iv-scrim', '.rx-gate', '.rx-float', '.rx-quitdim'].join(',');
/** Hover tooltips and bare dialog or status surfaces cover the pane only while they overlap the slot. */
const LAYER_SELECTOR = ['[role="tooltip"]', '.fui-Tooltip__content', '[role="dialog"]', '[role="alertdialog"]', '[role="status"]', '[role="alert"]', '.rx-toast:not(:empty)', '.rx-toast2:not(:empty)'].join(',');

/** A control of the top bar, the pane toolbar, or the rail that holds a menu or popover open. */
export const OPEN_TRIGGER_SELECTOR = '.rx-head [aria-haspopup][aria-expanded="true"], .rx-tb [aria-haspopup][aria-expanded="true"], .rx-rail [aria-haspopup][aria-expanded="true"]';

const overlaps = (a: DOMRect, b: DOMRect) => a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0 && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/** Why a surface covers the slot of the pane: the selector that matched, or null when none does. The shell logs it. */
export function coverReason(doc: Document = document): string | null {
  const hit = doc.querySelector(MODAL_SELECTOR);
  if (hit) return `open:${hit.getAttribute('role') ?? hit.className}`;
  if (doc.querySelector(OPEN_TRIGGER_SELECTOR)) return OPEN_TRIGGER_SELECTOR;
  const slot = doc.querySelector('.rx-slot');
  if (!slot) return null;
  const box = slot.getBoundingClientRect();
  const near = [...doc.querySelectorAll(LAYER_SELECTOR)].find((el) => !slot.contains(el) && overlaps(el.getBoundingClientRect(), box));
  return near ? `layer:${near.getAttribute('role') ?? near.className}` : null;
}

/** True while a surface covers the slot of the pane. */
export const coversSlot = (doc: Document = document): boolean => coverReason(doc) !== null;

/** Tells the shell when a dialog opens or closes over the pane. */
export function useModalCover(pane: PaneHost | undefined): void {
  const sent = useRef(false);
  useEffect(() => {
    if (!pane) return;
    const check = () => {
      const reason = coverReason();
      const on = reason !== null;
      if (on === sent.current) return;
      sent.current = on;
      pane.command({ type: 'cover', on, ...(reason ? { reason } : {}) });
    };
    // A menu mounts with no size and is placed after, by style, so style changes count too; one frame batches them.
    let frame = 0;
    const later = () => { if (frame) return; frame = requestAnimationFrame(() => { frame = 0; check(); }); };
    const ob = new MutationObserver((list) => { if (list.some((m) => m.type !== 'attributes' || m.attributeName !== 'style')) check(); later(); });
    ob.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'aria-modal', 'role', 'hidden', 'style', 'aria-expanded', 'data-state'] });
    return () => { ob.disconnect(); cancelAnimationFrame(frame); if (sent.current) { sent.current = false; pane.command({ type: 'cover', on: false }); } };
  }, [pane]);
}
