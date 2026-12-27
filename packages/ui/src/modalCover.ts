/**
 * The shared signal that a dialog is open over the pane. The shell paints its view above the page, so it hides the view and the page shows a snapshot under the scrim.
 * A modal is any dialog surface; a popover or flyout counts only while it overlaps the pane's slot.
 * @req FR:reactor/app/pane.cover
 */
import { useEffect, useRef } from 'react';
import type { PaneHost } from './pane';

/** A surface that is always modal: its scrim covers the window. */
export const MODAL_SELECTOR = '.fui-DialogSurface,[aria-modal="true"],[data-rx-modal]';
/** A surface that covers the pane only when it overlaps the slot. Any new floating kind goes here, never in the component. */
const LAYER_SELECTOR = ['[role="dialog"]', '[role="alertdialog"]', '[role="menu"]', '[role="listbox"]', '[role="tooltip"]', '[role="status"]', '[role="alert"]', '.fui-MenuPopover', '.fui-PopoverSurface', '.fui-Tooltip__content', '.fui-DialogSurface', '.rx-toast', '.rx-toast2', '.rx-quitdim', '.rx-picker', '.rx-iv-scrim', '.rx-gate', '.rx-float'].join(',');

const overlaps = (a: DOMRect, b: DOMRect) => a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0 && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/** True while a surface covers the slot of the pane. */
export function coversSlot(doc: Document = document): boolean {
  if (doc.querySelector(MODAL_SELECTOR)) return true;
  const slot = doc.querySelector('.rx-slot');
  if (!slot) return false;
  const box = slot.getBoundingClientRect();
  return [...doc.querySelectorAll(LAYER_SELECTOR)].some((el) => !slot.contains(el) && overlaps(el.getBoundingClientRect(), box));
}

/** Tells the shell when a dialog opens or closes over the pane. */
export function useModalCover(pane: PaneHost | undefined): void {
  const sent = useRef(false);
  useEffect(() => {
    if (!pane) return;
    const check = () => {
      const on = coversSlot();
      if (on === sent.current) return;
      sent.current = on;
      pane.command({ type: 'cover', on });
    };
    // A menu mounts with no size and is placed after, by style, so style changes count too; one frame batches them.
    let frame = 0;
    const later = () => { if (frame) return; frame = requestAnimationFrame(() => { frame = 0; check(); }); };
    const ob = new MutationObserver((list) => { if (list.some((m) => m.type !== 'attributes' || m.attributeName !== 'style')) check(); later(); });
    ob.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'aria-modal', 'role', 'hidden', 'style'] });
    return () => { ob.disconnect(); cancelAnimationFrame(frame); if (sent.current) { sent.current = false; pane.command({ type: 'cover', on: false }); } };
  }, [pane]);
}
