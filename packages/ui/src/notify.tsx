/**
 * The Notifications tray: every notice of the session in one place, a toast beside the bell for each new one, and a list
 * the bell opens. The tray sits in the rail above the capacity gauge, or in the top bar when the rail is hidden.
 */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Alert16Regular, Alert20Regular, ArrowSync16Regular, Button, Checkmark16Regular, CheckmarkCircle16Regular, CloudSync16Regular, Delete16Regular, Desktop16Regular, Dismiss12Regular, ErrorCircle16Regular, Info16Regular, Play16Regular, Settings16Regular, Tooltip, Warning16Regular } from './genesis';
import type { Driver, NoticeAction } from './driver';
import { useFlyoutRoot } from './flyout';
import { Pop } from './pop';
import { countText } from './rail';
import { S, sinceText, t } from './strings';
import './notify.css';

export type NoticeKind = 'done' | 'info' | 'warning' | 'error';
export interface Notice { id: string; text: string; kind: NoticeKind; at: number; read: boolean; /** Takes back what the notice says, while the window stays open. */ undo?: () => void; /** The `id` of a notice of the host. @req FR:reactor/board-page/notify.host */ hostId?: string; /** The label of the action of a host notice; the page runs it. @req FR:reactor/board-page/notify.action */ action?: string; /** What fixed the cause of a host notice. @req FR:reactor/board-page/notify.resolved */ resolved?: string }
/** A notice of the host, as the tray keeps it. @req FR:reactor/board-page/notify.host */
export interface HostNotice { id: string; text: string; kind: 'warning' | 'error'; at: string; /** The label of its action. */ action?: string; /** What fixed its cause, once the host resolved it. @req FR:reactor/board-page/notify.resolved */ resolved?: string }
export interface NoticeInput { text: string; kind?: NoticeKind; undo?: () => void }

/** How long a toast shows; an error toast stays until dismissed. @req FR:reactor/board-page/notify.toast */
export const TOAST_MS = 5000;
const KEY = 'reactor.notices';
const GONE_KEY = 'reactor.notices.dismissed';
const MAX = 100;

interface Api {
  items: Notice[];
  toast: Notice | null;
  push: (n: NoticeInput) => void;
  dismiss: (id: string) => void;
  clear: () => void;
  readAll: () => void;
  hideToast: () => void;
  undo: (id: string) => void;
  /** Matches the host notices in the tray to the list of the host. */
  sync: (list: HostNotice[]) => void;
  /** Sets what runs the action of a host notice. */
  onAction: (fn: ((hostId: string) => void) | undefined) => void;
  /** Runs the action of a notice. */
  act: (id: string) => void;
}
const Ctx = createContext<Api | undefined>(undefined);

/** Adds a notice to the tray; undefined outside a tray provider. */
export const useNotify = () => useContext(Ctx)?.push;
/** The whole tray, for the page that feeds it the host notices; undefined outside a tray provider. */
export const useNotifyApi = () => useContext(Ctx);

/** The notices saved for this window: plain text, kind, time, and read state; Undo does not outlive the page. @req FR:reactor/board-page/notify.session */
const load = (): Notice[] => {
  try { const v = JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as Notice[]; return Array.isArray(v) ? v.filter((n) => typeof n?.text === 'string') : []; } catch { return []; }
};
const save = (items: Notice[]) => { try { sessionStorage.setItem(KEY, JSON.stringify(items.map(({ undo: _u, ...n }) => n))); } catch { /* no storage */ } };
/** The host notices the owner dismissed, while the host keeps them. @req FR:reactor/board-page/notify.host */
const loadGone = (): Set<string> => { try { const v = JSON.parse(sessionStorage.getItem(GONE_KEY) ?? '[]') as unknown; return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []); } catch { return new Set(); } };
const saveGone = (gone: Set<string>) => { try { sessionStorage.setItem(GONE_KEY, JSON.stringify([...gone])); } catch { /* no storage */ } };

/**
 * Holds the notices of the session for the page under it.
 * @req FR:reactor/board-page/notify
 * @req FR:reactor/board-page/notify.toast
 * @req FR:reactor/board-page/notify.error
 * @req FR:reactor/board-page/notify.session
 * @req FR:reactor/board-page/notify.host
 * @req FR:reactor/board-page/notify.action
 * @req FR:reactor/board-page/notify.resolved
 * @req FR:reactor/board-page/notify.resolved.keep
 */
export function NotifyProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Notice[]>(load);
  const [toastId, setToastId] = useState<string | null>(null);
  const toastIdRef = useRef(toastId);
  toastIdRef.current = toastId;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const seq = useRef(0);
  const latest = useRef(items);
  latest.current = items;
  const gone = useRef<Set<string>>(loadGone());
  const hostRun = useRef<((hostId: string) => void) | undefined>(undefined);
  useEffect(() => { save(items); }, [items]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const hideToast = useCallback(() => { clearTimeout(timer.current); setToastId(null); }, []);
  const push = useCallback((n: NoticeInput) => {
    const id = `${Date.now().toString(36)}-${(seq.current += 1)}`;
    const kind = n.kind ?? 'done';
    setItems((all) => [{ id, text: n.text, kind, at: Date.now(), read: false, ...(n.undo ? { undo: n.undo } : {}) }, ...all].slice(0, MAX));
    clearTimeout(timer.current);
    setToastId(id);
    if (kind !== 'error') timer.current = setTimeout(() => setToastId(null), TOAST_MS);
  }, []);
  const forget = useCallback((list: Notice[]) => { let changed = false; for (const n of list) if (n.hostId && !gone.current.has(n.hostId)) { gone.current.add(n.hostId); changed = true; } if (changed) saveGone(gone.current); }, []);
  // A host notice shows once, follows its text and action, and leaves with its cause. @req FR:reactor/board-page/notify.host
  const sync = useCallback((list: HostNotice[]) => {
    const all = latest.current;
    const live = new Set(list.map((h) => h.id));
    if ([...gone.current].some((id) => !live.has(id))) { gone.current = new Set([...gone.current].filter((id) => live.has(id))); saveGone(gone.current); }
    let changed = false;
    // A resolved notice stays after the host drops it, until the owner dismisses or clears it. @req FR:reactor/board-page/notify.resolved.keep
    const kept = all.filter((n) => { const keep = !n.hostId || live.has(n.hostId) || !!n.resolved; if (!keep) changed = true; return keep; }).map((n) => {
      const h = n.hostId ? list.find((x) => x.id === n.hostId) : undefined;
      if (!h || (h.text === n.text && h.kind === n.kind && h.action === n.action && h.resolved === n.resolved)) return n;
      changed = true;
      const { action: _a, resolved: _r, ...rest } = n;
      // A resolved notice is read, and offers no action. @req FR:reactor/board-page/notify.resolved
      if (h.resolved) return { ...rest, text: h.text, kind: h.kind, resolved: h.resolved, read: true };
      return { ...rest, text: h.text, kind: h.kind, ...(h.action ? { action: h.action } : {}) };
    });
    // A notice that is resolved before the page saw it open is no news.
    const fresh = list.filter((h) => !h.resolved && !gone.current.has(h.id) && !kept.some((n) => n.hostId === h.id)).map((h): Notice => {
      const at = Date.parse(h.at);
      return { id: `host-${(seq.current += 1)}-${h.id}`, hostId: h.id, text: h.text, kind: h.kind, at: Number.isNaN(at) ? Date.now() : at, read: false, ...(h.action ? { action: h.action } : {}) };
    });
    if (!changed && !fresh.length) return;
    const next = [...fresh.sort((a, b) => b.at - a.at), ...kept].slice(0, MAX);
    latest.current = next;
    setItems(next);
    // The toast of a notice that is resolved now goes.
    if (next.some((n) => n.id === toastIdRef.current && n.resolved)) { clearTimeout(timer.current); setToastId(null); }
    const top = fresh[0];
    if (top) { clearTimeout(timer.current); setToastId(top.id); if (top.kind !== 'error') timer.current = setTimeout(() => setToastId(null), TOAST_MS); }
  }, []);
  const api = useMemo<Api>(() => ({
    items,
    toast: items.find((n) => n.id === toastId) ?? null,
    push,
    hideToast,
    dismiss: (id) => { forget(items.filter((n) => n.id === id)); setItems((all) => all.filter((n) => n.id !== id)); if (id === toastId) hideToast(); },
    clear: () => { forget(items); setItems([]); hideToast(); },
    sync,
    onAction: (fn) => { hostRun.current = fn; },
    act: (id) => { const n = items.find((x) => x.id === id); if (n?.hostId) hostRun.current?.(n.hostId); if (id === toastId) hideToast(); },
    readAll: () => setItems((all) => (all.some((n) => !n.read) ? all.map((n) => (n.read ? n : { ...n, read: true })) : all)),
    undo: (id) => {
      const n = items.find((x) => x.id === id);
      if (!n?.undo) return;
      n.undo();
      setItems((all) => all.map((x) => (x.id === id ? { ...x, read: true, undo: undefined } : x)));
      if (id === toastId) hideToast();
    },
  }), [items, toastId, push, hideToast, sync, forget]);
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

const ICON: Record<NoticeKind, ReactNode> = {
  done: <CheckmarkCircle16Regular />, info: <Info16Regular />, warning: <Warning16Regular />, error: <ErrorCircle16Regular />,
};
/** The time of a notice: `Now` under a minute, else how long ago. */
const when = (at: number, now: number) => (now - at < 60_000 ? S.notifyNow : sinceText(now - at));

/** A place relative to the board region, worked out from the bell. */
interface Place { style: CSSProperties; /** Where the arrow points at the bell, from the start edge of the card. */ arrow?: number }
type Box = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>;
/** The width of the list, as `.rx-npop` sets it. */
const LIST_W = 360;
const GAP = 6;
const PAD = 8;

/**
 * The place of the list, relative to the board region: above a rail bell and below a top bar bell, aligned to the start edge of the bell,
 * or to its end edge when the list would pass the end of the region, and never past the start of the window. The region ends at the pane, so the list never covers it.
 * @req FR:reactor/board-page/notify.list.place
 * @req FR:reactor/app/pane.layer.region
 */
export function listPlace(place: 'rail' | 'top', b: Box, r: Box, w = LIST_W): { left: number; top?: number; bottom?: number; maxHeight: number } {
  let left = b.left - r.left;
  if (left + w > r.right - r.left - PAD) left = b.right - r.left - w;
  left = Math.max(left, PAD - r.left);
  return place === 'rail'
    ? { left, bottom: r.bottom - b.top + GAP, maxHeight: b.top - GAP - r.top - PAD }
    : { left, top: b.bottom - r.top + GAP, maxHeight: r.bottom - b.bottom - GAP - PAD };
}

/** The widest toast, as `.rx-ntoast` sets it. */
const TOAST_W = 440;
/** The half width of the icon column of a tile, where the arrow points. */
const ICON_X = 20;

/**
 * The place of the toast, relative to the board region: above a rail bell and below a top bar bell, with its start edge at the start edge of the bell,
 * inside the window and beside the pane, and its arrow at the icon of the bell.
 * @req FR:reactor/board-page/notify.toast.place
 */
export function toastPlace(place: 'rail' | 'top', b: Box, r: Box, w = TOAST_W): { left: number; top?: number; bottom?: number; maxHeight: number; maxWidth: number; arrow: number } {
  // The room from the start of the window to the pane, so a toast never covers the pane.
  const room = r.right - PAD * 2;
  const width = Math.max(120, Math.min(w, room));
  const p = listPlace(place, b, r, width);
  const arrow = Math.max(12, b.left + Math.min(ICON_X, (b.right - b.left) / 2) - (r.left + p.left));
  return { ...p, ...(p.bottom !== undefined ? { bottom: p.bottom + ARROW } : {}), ...(p.top !== undefined ? { top: p.top + ARROW } : {}), maxWidth: Math.min(width, r.right - r.left - p.left - PAD), arrow };
}
/** The room the arrow takes between the bell and the toast. */
const ARROW = 4;

/** Why Auto-sweep is blocked, and what fixes it. `notice` is the host notice of the cause, which the list then shows only here. @req FR:reactor/board-page/notify.blocked */
export interface Blocked { reason: string; notice?: string; actions: { label: string; icon: ReactElement; run: () => void }[] }

/**
 * The icon of a notice action, by what it does.
 * @req FR:reactor/board-page/notify.action
 */
export function actionIcon(a: NoticeAction | undefined, prompt = false): ReactElement {
  if (prompt) return <CloudSync16Regular />;
  if (a?.open === 'auto-setup') return <Settings16Regular />;
  if (a?.path?.endsWith('/resume')) return <Play16Regular />;
  if (a?.path?.endsWith('/local')) return <Desktop16Regular />;
  return <ArrowSync16Regular />;
}

/**
 * The block the host reports on the view, with the action of its notice; undefined while nothing blocks.
 * @req FR:reactor/board-page/notify.blocked
 */
export function blockedOf(driver: Driver | undefined, run: (hostId: string) => void): Blocked | undefined {
  const v = driver?.view;
  if (!driver || !v?.blocked) return undefined;
  const id = v.blocked.notice;
  const n = id ? v.notices?.find((x) => x.id === id) : undefined;
  const prompt = !!id && !!v.prompts?.some((p) => p.id === id);
  return { reason: v.blocked.reason || S.notifyBlockedNone, ...(id ? { notice: id } : {}), actions: n?.action ? [{ label: n.action.label, icon: actionIcon(n.action, prompt), run: () => run(n.id) }] : [] };
}

/**
 * The bell, its toast, and its list. `rail` draws a rail tile; `top` draws a top bar button.
 * @req FR:reactor/board-page/notify
 * @req FR:reactor/board-page/notify.place
 * @req FR:reactor/board-page/notify.list
 * @req FR:reactor/board-page/notify.list.place
 * @req FR:reactor/board-page/notify.blocked
 * @req FR:reactor/board-page/notify.toast
 * @req FR:reactor/board-page/notify.error
 * @req FR:reactor/board-page/notify.keys
 * @req FR:reactor/board-page/act.mark.live
 * @req FR:reactor/app/pane.layer.region
 * @req FR:reactor/board-page/notify.active
 * @req FR:reactor/board-page/notify.toast.place
 */
export function NotifyTray({ place, blocked }: { place: 'rail' | 'top'; /** Set while the host reports that Auto-sweep is blocked. */ blocked?: Blocked }) {
  const api = useContext(Ctx);
  const root = useFlyoutRoot();
  const bell = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<Place>({ style: {} });
  const [at, setAt] = useState<CSSProperties>({});
  const [now, setNow] = useState(() => Date.now());
  const toast = api?.toast ?? null;

  // The toast and the list sit beside the bell, inside the board region, so neither covers the pane.
  const measure = useCallback(() => {
    const b = bell.current?.getBoundingClientRect();
    const r = root?.getBoundingClientRect();
    if (!b || !r) return;
    setAt(listPlace(place, b, r));
    // The toast sits on the bell, as the list does, with its arrow at the bell. @req FR:reactor/board-page/notify.toast.place
    const t = toastPlace(place, b, r);
    setPos({ style: { insetInlineStart: t.left, ...(t.bottom !== undefined ? { bottom: t.bottom } : { top: t.top }), maxHeight: t.maxHeight, maxWidth: t.maxWidth }, arrow: t.arrow });
  }, [root, place]);
  useLayoutEffect(() => { if (toast || open) measure(); }, [toast, open, measure]);
  useEffect(() => {
    if (!toast && !open) return;
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [toast, open, measure]);
  useEffect(() => { if (!open) return; setNow(Date.now()); const id = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(id); }, [open]);

  if (!api) return null;
  const unread = api.items.filter((n) => !n.read).length;
  const show = () => { api.hideToast(); setOpen(true); };
  // What the list showed counts as read once it closes. @req FR:reactor/board-page/notify.toast
  // An action can open a dialog, such as the setup prompt; the focus stays in it, because a focus outside a modal dialog hides the dialog.
  const close = () => { setOpen(false); api.readAll(); requestAnimationFrame(() => { if (!document.querySelector('.fui-DialogSurface')) bell.current?.focus(); }); };
  const tip = blocked ? t('notifyBlocked', { reason: blocked.reason }) : unread ? t('notifyTip', { n: unread }) : S.notifyTitle;
  const name = blocked ? t('notifyBlocked', { reason: blocked.reason }) : unread ? t('notifyLabel', { n: unread }) : S.notifyTitle;
  const inRoot = (node: ReactNode) => (root ? createPortal(node, root) : node);
  // The notice of the block shows once, at the top. @req FR:reactor/board-page/notify.blocked
  const shown = blocked?.notice ? api.items.filter((n) => n.hostId !== blocked.notice) : api.items;

  const button = place === 'rail' ? (
    <Tooltip relationship="description" positioning="after" withArrow content={tip}>
      <button type="button" ref={bell} className="rx-tile rx-bell" data-tile data-gear data-blocked={blocked ? true : undefined} tabIndex={-1} aria-label={name} aria-haspopup="dialog" aria-expanded={open} aria-pressed={open}
        onClick={() => (open ? close() : show())}>
        <span className="rx-tg"><Alert20Regular /></span><span className="rx-tl">{S.notifyTitle}</span>
        {unread > 0 && <span className="rx-tc" data-needs aria-hidden>{countText(unread)}</span>}
      </button>
    </Tooltip>
  ) : (
    <Button ref={bell} appearance="subtle" className="rx-hb rx-hi rx-bell" data-place="top" data-blocked={blocked ? true : undefined} icon={<Alert16Regular />} aria-label={name} title={tip} aria-haspopup="dialog" aria-expanded={open}
      onClick={() => (open ? close() : show())}>
      {unread > 0 && <span className="rx-nbadge" aria-hidden>{countText(unread)}</span>}
    </Button>
  );

  return (
    <>
      {button}
      {inRoot(
        // The live region stays in the page, so a screen reader hears each notice; an error is an alert. @req FR:reactor/board-page/act.mark.live
        <div className="rx-toast2 rx-ntoast" data-place={place} role={toast ? (toast.kind === 'error' ? 'alert' : 'status') : undefined} aria-live={toast?.kind === 'error' ? 'assertive' : 'polite'} style={pos.style}>
          {toast && !open && (
            <span className="rx-markin" data-kind={toast.kind} data-error={toast.kind === 'error' || undefined}>
              <i className="rx-narrow" data-to={place === 'rail' ? 'down' : 'up'} aria-hidden style={{ insetInlineStart: (pos.arrow ?? 20) - 5 }} />
              <span className="rx-nico" aria-hidden>{ICON[toast.kind]}</span>
              <span className="rx-ntext">{toast.text}</span>
              {toast.undo && <Button size="small" appearance="transparent" onClick={() => api.undo(toast.id)}>{S.undo}</Button>}
              {toast.action && <Button size="small" appearance="transparent" onClick={() => api.act(toast.id)}>{toast.action}</Button>}
              <button type="button" className="rx-nx" aria-label={S.notifyDismiss} onClick={api.hideToast}><Dismiss12Regular aria-hidden /></button>
            </span>
          )}
        </div>,
      )}
      {open && inRoot(
        <Pop role="dialog" label={S.notifyTitle} className="rx-npop" anchor={bell.current} onClose={close} style={at}>
          <div className="rx-npanel" data-place={place}>
            <div className="rx-nhead">
              <h2>{S.notifyTitle}</h2>
              {unread > 0 && <Button size="small" appearance="subtle" icon={<Checkmark16Regular />} onClick={api.readAll}>{S.notifyRead}</Button>}
              {api.items.length > 0 && <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={api.clear}>{S.notifyClear}</Button>}
            </div>
            {blocked && (
              <div className="rx-nblock" role="alert">
                <span className="rx-nico" aria-hidden><ErrorCircle16Regular /></span>
                <span className="rx-nbody">
                  <span className="rx-ntext">{blocked.reason}</span>
                  <span className="rx-nact">{blocked.actions.map((a, i) => <Button key={a.label} size="small" appearance={i === 0 ? 'primary' : 'subtle'} icon={a.icon} data-autofocus={i === 0 || undefined} onClick={() => { close(); a.run(); }}>{a.label}</Button>)}</span>
                </span>
              </div>
            )}
            {shown.length === 0
              ? <p className="rx-nempty" data-autofocus={blocked ? undefined : true} tabIndex={-1}>{S.listEmpty}</p>
              : (
                <ul className="rx-nlist">
                  {shown.map((n, i) => (
                    <li key={n.id} className="rx-nitem" data-kind={n.kind} data-unread={!n.read || undefined} data-resolved={n.resolved ? true : undefined}>
                      <span className="rx-nico" role="img" aria-label={n.resolved ? S.notifyKind_resolved : t(`notifyKind_${n.kind}`)}>{n.resolved ? <CheckmarkCircle16Regular /> : ICON[n.kind]}</span>
                      <span className="rx-nbody">
                        <span className="rx-ntext">{n.text}</span>
                        {n.resolved && <span className="rx-nout">{t('notifyResolved', { outcome: n.resolved })}</span>}
                        <span className="rx-nmeta"><time dateTime={new Date(n.at).toISOString()} title={new Date(n.at).toLocaleString()}>{when(n.at, now)}</time>
                          {n.undo && <Button size="small" appearance="transparent" className="rx-nundo" onClick={() => api.undo(n.id)}>{S.undo}</Button>}
                          {n.action && !n.resolved && <Button size="small" appearance="transparent" className="rx-nundo" onClick={() => { close(); api.act(n.id); }}>{n.action}</Button>}</span>
                      </span>
                      <Button size="small" appearance="subtle" className="rx-ndis" data-autofocus={(i === 0 && !blocked) || undefined} icon={<Dismiss12Regular />} aria-label={`${S.notifyDismiss}: ${n.text}`}
                        onClick={(e) => { const next = (e.currentTarget.closest('li')?.nextElementSibling ?? e.currentTarget.closest('li')?.previousElementSibling)?.querySelector<HTMLElement>('.rx-ndis'); api.dismiss(n.id); requestAnimationFrame(() => (next ?? bell.current)?.focus()); }} />
                    </li>
                  ))}
                </ul>
              )}
          </div>
        </Pop>,
      )}
      {open && <FocusFirst />}
    </>
  );
}

/** Moves the focus into the list once it shows. @req FR:reactor/board-page/notify.keys */
function FocusFirst() {
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const p = document.querySelector<HTMLElement>('.rx-npop');
      (p?.querySelector<HTMLElement>('[data-autofocus]') ?? p?.querySelector<HTMLElement>('button') ?? p)?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, []);
  return null;
}
