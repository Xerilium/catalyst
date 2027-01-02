/**
 * The flyout: a full-height panel from the end edge of the board region. It never covers the PR pane, because it lives in the
 * region beside the pane, and its scrim dims that region only.
 */
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button, Dismiss16Regular } from './genesis';
import { S } from './strings';
import './flyout.css';

/** The element of the board region that holds flyouts; undefined where there is no board region, such as in a test. */
const Root = createContext<HTMLElement | null | undefined>(undefined);
/** Gives the flyouts under it the region they open in. @req FR:reactor/app/pane.layer.region */
export const FlyoutRoot = Root.Provider;
/** The board region element, for a layer that places itself in it; undefined outside one. */
export const useFlyoutRoot = () => useContext(Root);

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface FlyoutProps {
  open: boolean;
  onClose: () => void;
  /** The heading. Without one, give `label`. */
  title?: ReactNode;
  /** The accessible name when the title is not plain text. */
  label?: string;
  /** `md` is 400px, `lg` is 560px; both stop at the region width. */
  width?: 'md' | 'lg';
  /** Controls at the end of the header, before Close. */
  actions?: ReactNode;
  /** A line under the header that stays while the body scrolls, such as a search box. */
  toolbar?: ReactNode;
  className?: string;
  /** Sits beside the content, with no scrim, while the region is wide enough, so the rows behind it stay clickable. */
  pin?: boolean;
  children?: ReactNode;
}

/** The width from which a pinned flyout sits beside the content: the `xlarge` breakpoint of Genesis. @req FR:reactor/sweep-driver/monitor.flyout.pin */
function pinWidth(): number {
  const v = typeof document === 'undefined' ? '' : getComputedStyle(document.documentElement).getPropertyValue('--gen-breakpoint-xlarge');
  return parseInt(v, 10) || 1024;
}

/** True while the region is at least the pin width. */
function useWide(root: HTMLElement | null, on: boolean): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (!on || !root) { setWide(false); return; }
    const read = () => setWide(root.clientWidth >= pinWidth());
    read();
    window.addEventListener('resize', read);
    const ro = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(read);
    ro?.observe(root);
    return () => { window.removeEventListener('resize', read); ro?.disconnect(); };
  }, [root, on]);
  return wide;
}

/**
 * The flyout: `Esc`, Close, or a click outside closes it; `Tab` stays inside it; the focus goes back on close.
 * @req FR:reactor/app/pane.layer.region
 * @req FR:reactor/board-page/look.flyout
 * @req FR:reactor/board-page/look.flyout.keys
 * @req FR:reactor/sweep-driver/monitor.flyout.pin
 */
export function Flyout({ open, onClose, title, label, width = 'md', actions, toolbar, className, pin, children }: FlyoutProps) {
  // A flyout held above the board, such as the groups guide, finds the board region in the page.
  const root = useContext(Root) ?? (typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('.rx-flyroot'));
  const panel = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const heading = useId();
  // A pinned flyout lets the page work beside it: no scrim, no trap, and a press outside keeps it.
  const pinned = useWide(root ?? null, !!pin && open);
  const pinnedRef = useRef(pinned);
  pinnedRef.current = pinned;

  useEffect(() => {
    if (!open) return;
    back.current = document.activeElement as HTMLElement | null;
    const id = requestAnimationFrame(() => {
      const el = panel.current;
      if (!el || el.contains(document.activeElement)) return;
      (el.querySelector<HTMLElement>('[data-autofocus]') ?? el.querySelector('.rx-flyx, .rx-flyb')?.querySelector<HTMLElement>(FOCUSABLE) ?? el).focus();
    });
    // A press outside the panel closes it, but not a press inside a layer that opened from it, such as a tooltip or a menu.
    const away = (e: Event) => {
      const t = e.target as Element | null;
      if (pinnedRef.current || !t || panel.current?.contains(t) || t.closest?.('.rx-layer')) return;
      closeRef.current();
    };
    // Esc closes the flyout also when the focus is not in it yet, such as when the control that opened it went away.
    const esc = (e: KeyboardEvent) => {
      if (pinnedRef.current || e.key !== 'Escape' || e.defaultPrevented || panel.current?.contains(e.target as Node)) return;
      e.preventDefault();
      closeRef.current();
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      cancelAnimationFrame(id);
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
      const to = back.current;
      // Give the focus back only when no other control took it in the meantime.
      if (to?.isConnected) requestAnimationFrame(() => { const now = document.activeElement; if (!now || now === document.body) to.focus?.(); });
    };
  }, [open]);

  if (!open) return null;
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); onClose(); return; }
    if (e.key !== 'Tab' || !panel.current || pinned) return;
    const all = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest('[inert]'));
    if (!all.length) { e.preventDefault(); return; }
    const first = all[0]!, last = all[all.length - 1]!;
    if (e.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  const layer = (
    <div className="rx-flyl" data-root={root ? 'board' : 'window'} data-pinned={pinned || undefined} data-width={width}>
      {!pinned && <div className="rx-flys" data-testid="flyout-scrim" aria-hidden onMouseDown={(e) => { e.stopPropagation(); onClose(); }} />}
      <div ref={panel} role="dialog" aria-modal={pinned ? undefined : 'true'} aria-labelledby={title ? heading : undefined} aria-label={title ? undefined : label} tabIndex={-1}
        className={className ? `rx-flyp ${className}` : 'rx-flyp'} data-width={width} onKeyDown={key}>
        <div className="rx-flyh">
          {title && <h2 id={heading} className="rx-flyt">{title}</h2>}
          <span className="rx-flya">{actions}<Button appearance="subtle" size="small" aria-label={S.flyoutClose} icon={<Dismiss16Regular />} onClick={onClose} /></span>
        </div>
        {toolbar && <div className="rx-flyx">{toolbar}</div>}
        <div className="rx-flyb">{children}</div>
      </div>
    </div>
  );
  return createPortal(layer, root ?? document.body);
}
