/**
 * The Notifications tray: every notice of the session in one place, a toast beside the bell for each new one, and a list
 * the bell opens. The tray sits in the rail above the capacity gauge, or in the top bar when the rail is hidden.
 */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Alert16Regular, Alert20Regular, Button, Checkmark16Regular, CheckmarkCircle16Regular, Delete16Regular, Dismiss12Regular, ErrorCircle16Regular, Info16Regular, Tooltip, Warning16Regular } from './genesis';
import { useFlyoutRoot } from './flyout';
import { Pop } from './pop';
import { countText } from './rail';
import { S, sinceText, t } from './strings';
import './notify.css';

export type NoticeKind = 'done' | 'info' | 'warning' | 'error';
export interface Notice { id: string; text: string; kind: NoticeKind; at: number; read: boolean; /** Takes back what the notice says, while the window stays open. */ undo?: () => void }
export interface NoticeInput { text: string; kind?: NoticeKind; undo?: () => void }

/** How long a toast shows; an error toast stays until dismissed. @req FR:reactor/board-page/notify.toast */
export const TOAST_MS = 5000;
const KEY = 'reactor.notices';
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
}
const Ctx = createContext<Api | undefined>(undefined);

/** Adds a notice to the tray; undefined outside a tray provider. */
export const useNotify = () => useContext(Ctx)?.push;

/** The notices saved for this window: plain text, kind, time, and read state; Undo does not outlive the page. @req FR:reactor/board-page/notify.session */
const load = (): Notice[] => {
  try { const v = JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as Notice[]; return Array.isArray(v) ? v.filter((n) => typeof n?.text === 'string') : []; } catch { return []; }
};
const save = (items: Notice[]) => { try { sessionStorage.setItem(KEY, JSON.stringify(items.map(({ undo: _u, ...n }) => n))); } catch { /* no storage */ } };

/**
 * Holds the notices of the session for the page under it.
 * @req FR:reactor/board-page/notify
 * @req FR:reactor/board-page/notify.toast
 * @req FR:reactor/board-page/notify.error
 * @req FR:reactor/board-page/notify.session
 */
export function NotifyProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Notice[]>(load);
  const [toastId, setToastId] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const seq = useRef(0);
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
  const api = useMemo<Api>(() => ({
    items,
    toast: items.find((n) => n.id === toastId) ?? null,
    push,
    hideToast,
    dismiss: (id) => { setItems((all) => all.filter((n) => n.id !== id)); if (id === toastId) hideToast(); },
    clear: () => { setItems([]); hideToast(); },
    readAll: () => setItems((all) => (all.some((n) => !n.read) ? all.map((n) => (n.read ? n : { ...n, read: true })) : all)),
    undo: (id) => {
      const n = items.find((x) => x.id === id);
      if (!n?.undo) return;
      n.undo();
      setItems((all) => all.map((x) => (x.id === id ? { ...x, read: true, undo: undefined } : x)));
      if (id === toastId) hideToast();
    },
  }), [items, toastId, push, hideToast]);
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

const ICON: Record<NoticeKind, ReactNode> = {
  done: <CheckmarkCircle16Regular />, info: <Info16Regular />, warning: <Warning16Regular />, error: <ErrorCircle16Regular />,
};
/** The time of a notice: `Now` under a minute, else how long ago. */
const when = (at: number, now: number) => (now - at < 60_000 ? S.notifyNow : sinceText(now - at));

/** A place relative to the board region, worked out from the bell. */
interface Place { style: CSSProperties; arrow?: number }

/**
 * The bell, its toast, and its list. `rail` draws a rail tile; `top` draws a top bar button.
 * @req FR:reactor/board-page/notify
 * @req FR:reactor/board-page/notify.place
 * @req FR:reactor/board-page/notify.list
 * @req FR:reactor/board-page/notify.toast
 * @req FR:reactor/board-page/notify.error
 * @req FR:reactor/board-page/notify.keys
 * @req FR:reactor/board-page/act.mark.live
 * @req FR:reactor/app/pane.layer.region
 */
export function NotifyTray({ place }: { place: 'rail' | 'top' }) {
  const api = useContext(Ctx);
  const root = useFlyoutRoot();
  const bell = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<Place>({ style: {} });
  const [now, setNow] = useState(() => Date.now());
  const toast = api?.toast ?? null;

  // The toast and the list sit beside the bell, inside the board region, so neither covers the pane.
  const measure = useCallback(() => {
    const b = bell.current?.getBoundingClientRect();
    const r = root?.getBoundingClientRect();
    if (!b || !r) return;
    if (place === 'rail') setPos({ style: { insetInlineStart: 8, bottom: Math.max(8, r.bottom - b.bottom), maxHeight: Math.max(200, b.bottom - r.top - 16) }, arrow: b.height / 2 });
    else setPos({ style: { insetInlineStart: Math.max(8, b.left - r.left), top: Math.max(8, b.bottom - r.top + 6), maxHeight: Math.max(200, r.bottom - b.bottom - 24) } });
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
  const close = () => { setOpen(false); api.readAll(); requestAnimationFrame(() => bell.current?.focus()); };
  const tip = unread ? t('notifyTip', { n: unread }) : S.notifyTitle;
  const inRoot = (node: ReactNode) => (root ? createPortal(node, root) : node);

  const button = place === 'rail' ? (
    <Tooltip relationship="description" positioning="after" withArrow content={tip}>
      <button type="button" ref={bell} className="rx-tile rx-bell" data-tile tabIndex={-1} aria-label={unread ? t('notifyLabel', { n: unread }) : S.notifyTitle} aria-haspopup="dialog" aria-expanded={open} aria-pressed={open}
        onClick={() => (open ? close() : show())}>
        <span className="rx-tg"><Alert20Regular /></span><span className="rx-tl">{S.notifyTitle}</span>
        {unread > 0 && <span className="rx-tc" data-needs aria-hidden>{countText(unread)}</span>}
      </button>
    </Tooltip>
  ) : (
    <Button ref={bell} appearance="subtle" className="rx-hb rx-hi rx-bell" data-place="top" icon={<Alert16Regular />} aria-label={unread ? t('notifyLabel', { n: unread }) : S.notifyTitle} title={tip} aria-haspopup="dialog" aria-expanded={open}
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
              {place === 'rail' && <i className="rx-narrow" aria-hidden style={{ bottom: (pos.arrow ?? 16) - 5 }} />}
              <span className="rx-nico" aria-hidden>{ICON[toast.kind]}</span>
              <span className="rx-ntext">{toast.text}</span>
              {toast.undo && <Button size="small" appearance="transparent" onClick={() => api.undo(toast.id)}>{S.undo}</Button>}
              <button type="button" className="rx-nx" aria-label={S.notifyDismiss} onClick={api.hideToast}><Dismiss12Regular aria-hidden /></button>
            </span>
          )}
        </div>,
      )}
      {open && inRoot(
        <Pop role="dialog" label={S.notifyTitle} className="rx-npop" anchor={bell.current} onClose={close} style={pos.style}>
          <div className="rx-npanel" data-place={place}>
            <div className="rx-nhead">
              <h2>{S.notifyTitle}</h2>
              {unread > 0 && <Button size="small" appearance="subtle" icon={<Checkmark16Regular />} onClick={api.readAll}>{S.notifyRead}</Button>}
              {api.items.length > 0 && <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={api.clear}>{S.notifyClear}</Button>}
            </div>
            {api.items.length === 0
              ? <p className="rx-nempty" data-autofocus tabIndex={-1}><Alert20Regular aria-hidden />{S.notifyEmpty}</p>
              : (
                <ul className="rx-nlist">
                  {api.items.map((n, i) => (
                    <li key={n.id} className="rx-nitem" data-kind={n.kind} data-unread={!n.read || undefined}>
                      <span className="rx-nico" role="img" aria-label={t(`notifyKind_${n.kind}`)}>{ICON[n.kind]}</span>
                      <span className="rx-nbody">
                        <span className="rx-ntext">{n.text}</span>
                        <span className="rx-nmeta"><time dateTime={new Date(n.at).toISOString()} title={new Date(n.at).toLocaleString()}>{when(n.at, now)}</time>
                          {n.undo && <Button size="small" appearance="transparent" className="rx-nundo" onClick={() => api.undo(n.id)}>{S.undo}</Button>}</span>
                      </span>
                      <Button size="small" appearance="subtle" className="rx-ndis" data-autofocus={i === 0 || undefined} icon={<Dismiss12Regular />} aria-label={`${S.notifyDismiss}: ${n.text}`}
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
