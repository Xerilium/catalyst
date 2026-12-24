/**
 * A popover with an Escape and light dismiss: a press outside, a focus that leaves, and a window that loses the focus close it.
 * @req FR:reactor/board-page/popover.dismiss
 */
import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';

/**
 * Closes a custom popover when the owner leaves it. A press counts in the capture phase, so a handler that stops it cannot hide it,
 * and a press in the native pane, which the page never sees, shows as the window losing the focus.
 * `inside` says which nodes belong to the popover, such as its panel and the control that opened it.
 */
export function useLightDismiss(active: boolean, inside: (node: Node) => boolean, close: () => void, escape = true, blurClose = true): void {
  const insideRef = useRef(inside);
  const closeRef = useRef(close);
  insideRef.current = inside;
  closeRef.current = close;
  useEffect(() => {
    if (!active) return;
    const away = (e: Event) => {
      const el = e.target as Node | null;
      if (!el || !(el instanceof Node) || insideRef.current(el) || (el as Element).closest?.('.fui-MenuPopover, .fui-PopoverSurface, .fui-Tooltip__content, .rx-flyl, .rx-layer, .fui-DialogSurface, [role=dialog], [role=alertdialog]')) return;
      closeRef.current();
    };
    const blur = () => { if (blurClose && (!document.hasFocus || !document.hasFocus())) closeRef.current(); };
    const key = (e: KeyboardEvent) => { if (escape && e.key === 'Escape' && !e.defaultPrevented) closeRef.current(); };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('mousedown', away, true);
    document.addEventListener('focusin', away);
    document.addEventListener('keydown', key);
    window.addEventListener('blur', blur);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('mousedown', away, true);
      document.removeEventListener('focusin', away);
      document.removeEventListener('keydown', key);
      window.removeEventListener('blur', blur);
    };
  }, [active, escape, blurClose]);
}

export function Pop({ label, className, onClose, anchor, within, role = 'group', style, children }: { label: string; className: string; onClose: () => void; anchor: HTMLElement | null; /** More nodes that belong to it, such as the chevron beside the tile that opened it. */ within?: (node: Node) => boolean; role?: 'group' | 'dialog'; style?: CSSProperties; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLightDismiss(true, (n) => !!ref.current?.contains(n) || !!anchor?.contains(n) || !!within?.(n), onClose);
  return <div ref={ref} role={role} aria-label={label} className={className} style={style} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); anchor?.focus(); } }}>{children}</div>;
}
