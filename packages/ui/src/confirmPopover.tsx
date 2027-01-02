/**
 * The one confirmation of Reactor: a small popover that opens beside the command that asked, with Esc or a click outside as Cancel, and the focus back on that command when it closes.
 * It covers the pane like any popover. Only a dialog that a menu of the operating system raises stays a dialog.
 * @req FR:reactor/board-page/ui.confirm
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Popover, PopoverSurface, PortalMountNodeProvider } from './genesis';

/** The control the owner last used, so a confirm that a menu item starts still hangs off a control that is on the page. */
let last: HTMLElement | null = null;
if (typeof document !== 'undefined') {
  const note = (e: Event) => { const el = (e.target as Element | null)?.closest?.('button, [role=menuitem], a, [role=button]'); if (el && !el.closest('.fui-MenuPopover')) last = el as HTMLElement; };
  document.addEventListener('pointerdown', note, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') note(e); }, true);
}

/** The control to hang a confirm from: the focused control, else the last one used, else none. */
export function triggerOf(): HTMLElement | null {
  const a = document.activeElement as HTMLElement | null;
  if (a && a !== document.body && a.isConnected && !a.closest('.fui-MenuPopover')) return a;
  return last?.isConnected && !last.closest('.fui-MenuPopover') ? last : a && a !== document.body ? a : null;
}

/**
 * The layer over the pane, when the command sits above it: in the pane dock or in its column. A confirm mounted beside the pane would be pushed onto the board.
 * @req FR:reactor/board-page/ui.confirm
 */
export function paneLayerFor(el: HTMLElement | null): HTMLElement | null {
  const layer = document.querySelector<HTMLElement>('.rx-layer-pane');
  const dock = document.querySelector<HTMLElement>('.rx-dock');
  if (!el || !layer || !dock) return null;
  if (dock.contains(el) || layer.contains(el)) return layer;
  const d = dock.getBoundingClientRect(), r = el.getBoundingClientRect(), x = r.left + r.width / 2;
  return d.width > 0 && x >= d.left && x <= d.right ? layer : null;
}

export interface ConfirmShape {
  title: string;
  /** The words under the title, or the content of the popover. */
  children?: ReactNode;
  /** The buttons, the main one first. */
  actions: ReactNode;
  onCancel: () => void;
  anchor?: HTMLElement | null;
  testId?: string;
}

export function ConfirmPopover({ title, children, actions, onCancel, anchor, testId }: ConfirmShape) {
  const from = useRef<HTMLElement | null>(anchor ?? triggerOf());
  useEffect(() => { const el = from.current; return () => { if (el?.isConnected) el.focus?.({ preventScroll: true }); }; }, []);
  const surface = useRef<HTMLDivElement>(null);
  // The main button takes the focus as the popover opens. Esc and a click outside cancel; the focus goes back to the control on close.
  useEffect(() => { const id = setTimeout(() => surface.current?.querySelector<HTMLElement>('button, input, [tabindex]')?.focus(), 0); return () => clearTimeout(id); }, []);
  const target = from.current;
  const [over] = useState(() => paneLayerFor(target));
  const popover = (
    <Popover open withArrow onOpenChange={(_, d) => { if (!d.open) onCancel(); }} positioning={{ ...(target ? { target } : {}), position: 'below', align: over ? 'center' : 'end', fallbackPositions: over ? ['below-end', 'below-start'] : ['above-end', 'below-start', 'above-start'], offset: 2 }}>
      <PopoverSurface ref={surface} role="alertdialog" aria-label={title} className="rx-confirm" data-testid={testId} data-rx-modal>
        <div className="rx-cf-t">{title}</div>
        {children && <div className="rx-cf-b">{children}</div>}
        <div className="rx-cf-a">{actions}</div>
      </PopoverSurface>
    </Popover>
  );
  return over ? <PortalMountNodeProvider value={over}>{popover}</PortalMountNodeProvider> : popover;
}

export interface AskOptions { message: string; detail?: string; confirm: string; cancel: string; danger?: boolean }
type Pending = AskOptions & { anchor: HTMLElement | null; done: (ok: boolean) => void };
let listener: ((p: Pending | null) => void) | null = null;
let queue: Pending | null = null;

/** Asks the owner to confirm, beside the control that asked. Resolves true on the main button, false on Cancel, Esc, or a click outside. */
export function askConfirm(opts: AskOptions, anchor: HTMLElement | null = triggerOf()): Promise<boolean> {
  return new Promise((resolve) => {
    const p: Pending = { ...opts, anchor, done: (ok) => { queue = null; listener?.(null); resolve(ok); } };
    queue?.done(false);
    queue = p;
    listener?.(p);
  });
}

/** Mount once: it shows the confirm that `askConfirm` raised. */
export function ConfirmHost() {
  const [p, setP] = useState<Pending | null>(null);
  useEffect(() => { listener = setP; if (queue) setP(queue); return () => { if (listener === setP) listener = null; }; }, []);
  if (!p) return null;
  return (
    <ConfirmPopover title={p.message} anchor={p.anchor} testId="confirm" onCancel={() => p.done(false)}
      actions={<><Button appearance={p.danger ? 'secondary' : 'primary'} className={p.danger ? 'rx-danger' : undefined} data-testid="confirm-go" onClick={() => p.done(true)}>{p.confirm}</Button><Button appearance="secondary" data-testid="confirm-cancel" onClick={() => p.done(false)}>{p.cancel}</Button></>}>
      {p.detail && <p className="rx-m">{p.detail}</p>}
    </ConfirmPopover>
  );
}
