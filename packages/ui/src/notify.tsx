/**
 * The Notifications tray: every notice of the session in one place, a toast beside the bell for each new one, and a list
 * the bell opens. The tray sits in the rail above the capacity gauge, or in the top bar when the rail is hidden.
 */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import { StatusIcon } from './statusIcon';
import { createPortal } from 'react-dom';
import { Spinner, Clock16Regular, Alert20Filled, Alert20Regular, ArrowSync16Regular, Button, Checkmark16Regular, CheckmarkCircle16Regular, CloudSync16Regular, Delete16Regular, Desktop16Regular, Dismiss12Regular, ErrorCircle16Regular, ErrorCircle24Regular, Info16Regular, Play16Regular, Settings16Regular, Tooltip, Warning16Regular } from './genesis';
import type { Driver, NoticeAction } from './driver';
import { useFlyoutRoot } from './flyout';
import { Pop } from './pop';
import { Callout, CalloutAction, noticeTone } from './callout';
import { countText } from './rail';
import { S, sinceText, t } from './strings';
import { fullTimeText } from './format';
import './notify.css';

export type NoticeKind = 'done' | 'info' | 'warning' | 'error';
export interface Notice { id: string; /** In progress shows a spinner, held shows a clock; the others show their kind. */ state?: 'working' | 'held'; /** What the second action of a page notice runs. */ run2?: () => void;  /** The key of a page notice, which keeps it one notice. */ key?: string; /** What the action button of a page notice runs. */ run?: () => void; text: string; kind: NoticeKind; at: number; read: boolean; /** Set for a state of the host, which shows no toast. */ persistent?: boolean; /** Takes back what the notice says, while the window stays open. */ undo?: () => void; /** The `id` of a notice of the host. @req FR:reactor/board-page/notify.host */ hostId?: string; /** The host gave details, so the notice shows a Details link. @req FR:reactor/board-page/notify.details.flyout */ hasDetails?: boolean; /** The group the host gives: a code and a repo, with no PR number. @req FR:reactor/board-page/notify.group.host */ group?: string; /** The title of the host group. */ groupTitle?: string; groupReason?: string; /** The most common reason in the group, from the host. @req FR:reactor/board-page/notify.group.reason */ /** The label of the action of a host notice; the page runs it. @req FR:reactor/board-page/notify.action */ action?: string; /** The label of its second, quiet action. @req FR:reactor/board-page/notify.cta */ action2?: string; /** What fixed the cause of a host notice. @req FR:reactor/board-page/notify.resolved */ resolved?: string }
/** A notice of the host, as the tray keeps it. @req FR:reactor/board-page/notify.host */
export interface HostNotice { id: string; text: string; /** Set when the host has details for the notice. */ details?: unknown; kind: 'info' | 'warning' | 'error'; at: string; /** The label of its second, quiet action. @req FR:reactor/board-page/notify.cta */ action2?: string; /** The group the host gives: a code and a repo, with no PR number. @req FR:reactor/board-page/notify.group.host */ group?: string; /** The title of the host group. */ groupTitle?: string; /** The most common reason in the group, from the host. @req FR:reactor/board-page/notify.group.reason */ groupReason?: string; /** The label of its action. */ action?: string; /** What fixed its cause, once the host resolved it. @req FR:reactor/board-page/notify.resolved */ resolved?: string; /** A state, not an event (signed out, rate limited, paused, stalled): it shows in the tray and the Sweep status, with no toast. @req FR:reactor/board-page/notify.persistent */ persistent?: boolean }
/** A notice of the page. A `key` makes it one notice that later pushes with the same key replace in place, and `clearKey` removes; `action` adds one button. @req FR:reactor/board-page/notify.page */
export interface NoticeInput { /** In progress or held, for the icon. */ state?: 'working' | 'held'; text: string; kind?: NoticeKind; undo?: () => void; key?: string; action?: { label: string; run: () => void }; /** A second, quiet action, such as Open log. */ action2?: { label: string; run: () => void }; }

/** How long a toast shows; an error toast stays until dismissed. @req FR:reactor/board-page/notify.toast */
export const TOAST_MS = 5000;
/** A toast that stays until it is resolved; its text and buttons change in place. */
export interface PinnedToast { stage: string; text: string; role?: 'alert' | 'status'; actions: { label: string; onClick: () => void }[] }
const KEY = 'reactor.notices';
const GONE_KEY = 'reactor.notices.dismissed';
const MAX = 100;

interface Api {
  items: Notice[];
  toast: Notice | null;
  push: (n: NoticeInput) => void;
  /** Removes the page notice with this key, such as when the cause is gone. @req FR:reactor/board-page/notify.page */
  clearKey: (key: string) => void;
  dismiss: (id: string) => void;
  /** Dismisses each notice of a group. @req FR:reactor/board-page/notify.group */
  dismissMany: (ids: string[]) => void;
  /** The words of the toast when it stands for a group. */
  toastText: string | null;
  clear: () => void;
  readAll: () => void;
  hideToast: () => void;
  /** The persistent critical toast: it stays until its owner sets it to null, and it takes the place of any other toast. @req FR:reactor/sweep-driver/quit.toast */
  pin: PinnedToast | null;
  setPin: (p: PinnedToast | null) => void;
  undo: (id: string) => void;
  /** Tells the tray whether its list is open: a resolved notice stays while it is, and clears when it closes or while it is shut. @req FR:reactor/board-page/notify.resolved.clear */
  setListOpen: (open: boolean) => void;
  /** Matches the host notices in the tray to the list of the host. */
  sync: (list: HostNotice[]) => void;
  /** Sets what opens the details of host notices. @req FR:reactor/board-page/notify.details */
  onDetails: (fn: ((hostIds: string[], title?: string) => void) | undefined) => void;
  /** Opens the details of host notices. */
  details: (hostIds: string[], title?: string) => void;
  /** Sets what runs the action of a host notice. */
  onAction: (fn: ((hostId: string, second?: boolean) => void) | undefined) => void;
  /** Runs the action of a notice. */
  act: (id: string, second?: boolean) => void;
}
const Ctx = createContext<Api | undefined>(undefined);

/** A group starts at this many notices of the same error in one repo; fewer stay one by one. @req FR:reactor/board-page/notify.group */
export const GROUP_MIN = 2;
/** The words of a notice with the PR number left out, so the same error on two PRs reads the same. */
const noPr = (s: string) => s.replace(/\bPRs?\s+#?\d+/gi, 'PR #').replace(/\b(for|on)\s+[^.\d]*?\d+(?=\.)/gi, '$1 #').replace(/#\d+/g, '#');
/** What groups a notice: its kind and the group of the host, else its words without the PR number; only a warning or an error groups. @req FR:reactor/board-page/notify.group.host The words name the repo, so two repos stay apart. */
/** The groups of the host with one title are one group, whichever repo holds the PRs. @req FR:reactor/board-page/notify.group.title */
export const groupKeyOf = (n: Pick<Notice, 'kind' | 'text' | 'group'> & { groupTitle?: string; action?: string }): string | undefined => (n.kind === 'error' || n.kind === 'warning' ? `${n.kind}\n${n.groupTitle ? `%${n.groupTitle}` : n.group ? `@${n.group}` : n.action && FIX_ACTIONS.includes(n.action) ? `#${n.action}` : noPr(n.text).toLowerCase()}` : undefined);
/** An action that fixes one shared cause for every notice that offers it, so those notices are one group. @req FR:reactor/board-page/notify.group.action */
const FIX_ACTIONS = ['Sign in', 'Check again', 'Open setup', 'Resume'];
/** The title of a group: the first sentence of a notice, with `PR {n}` as `PRs`, such as `Could not update FinOps hubs PRs`. */
export const groupTitleOf = (n: Pick<Notice, 'text' | 'groupTitle'>): string => n.groupTitle || (n.text.split(/(?<=[.!?])\s/)[0] ?? n.text).replace(/\bPR\s+#?\d+/i, 'PRs').replace(/(\bfor\s+[^.\d]*?)\s\d+(?=[.!?]?$)/i, '$1 PRs').replace(/[.!?]$/, '');
/**
 * The words of a host notice as the owner reads them: no blame boilerplate, no raw command with a heredoc.
 * @req FR:reactor/board-page/notify.copy
 */
export const plainText = (s: string): string => s
  // The icon carries the tone, so an emoji from an older host never shows. @req FR:reactor/board-page/notify.pr.prefix
  .replace(/^(?:\p{Extended_Pictographic}\uFE0F?\s*)+/u, '')
  .replace(/\s*This is a fault of (?:Reactor|this app)\.?/gi, '')
  .replace(/\s*<<-?\s*'?\w+'?[\s\S]*$/, '')
  .replace(/\s+/g, ' ')
  .trim();
/** The place of a notice in the list: errors first, then warnings, then the rest. @req FR:reactor/board-page/notify.list.order */
const level = (k: NoticeKind): number => (k === 'error' ? 0 : k === 'warning' ? 1 : 2);
/** One row of the list: a notice, or a group of the same error. */
export type Entry = { type: 'one'; n: Notice } | { type: 'group'; key: string; title: string; items: Notice[] };
/**
 * The rows of the list, newest first: more than 3 notices of the same error in one repo make one group at the place of the newest; 3 or fewer stay one by one.
 * @req FR:reactor/board-page/notify.group
 */
export function groupNotices(items: Notice[]): Entry[] {
  const all = new Map<string, Notice[]>();
  for (const n of items) { const k = groupKeyOf(n); if (k) all.set(k, [...(all.get(k) ?? []), n]); }
  const out: Entry[] = [];
  const done = new Set<string>();
  for (const n of items) {
    const k = groupKeyOf(n);
    const same = k ? all.get(k)! : [];
    if (!k || same.length < GROUP_MIN) { out.push({ type: 'one', n }); continue; }
    if (done.has(k)) continue;
    done.add(k);
    out.push({ type: 'group', key: k, title: groupTitleOf(n), items: same });
  }
  // Severity first, then the newest inside a level. @req FR:reactor/board-page/notify.list.order
  const top = (e: Entry) => (e.type === 'one' ? e.n : e.items.reduce((a, b) => (b.at > a.at ? b : a)));
  return out.map((e, i) => ({ e, i })).sort((a, b) => level(top(a.e).kind) - level(top(b.e).kind) || top(b.e).at - top(a.e).at || a.i - b.i).map((x) => x.e);
}
/** The notices of a row. */
export const entryItems = (e: Entry): Notice[] => (e.type === 'one' ? [e.n] : e.items);

/** Adds a notice to the tray; undefined outside a tray provider. */
export const useNotify = () => useContext(Ctx)?.push;
/** The whole tray, for the page that feeds it the host notices; undefined outside a tray provider. */
export const useNotifyApi = () => useContext(Ctx);

/**
 * A failure that one action caused: one keyed error notice in the tray, gone when the text clears or the page leaves.
 * Without a tray it draws the same words in place, so a page outside the shell still says what failed.
 * Form-field checks do not use it: they stay beside their field.
 * @req FR:reactor/board-page/notify.fail
 */
export function Fail({ id, text, action }: { id: string; text: string | null | undefined; action?: { label: string; run: () => void } }) {
  const api = useContext(Ctx);
  const push = api?.push; const clearKey = api?.clearKey;
  const run = useRef(action); run.current = action;
  const clear = useRef(clearKey); clear.current = clearKey;
  useEffect(() => {
    if (!push) return;
    if (!text) { clear.current?.(`fail:${id}`); return; }
    push({ text, kind: 'error', key: `fail:${id}`, ...(run.current ? { action: { label: run.current.label, run: () => run.current?.run() } } : {}) });
  }, [text, id, push]);
  return !api && text ? <p className="rx-err" role="alert"><StatusIcon tone="critical" />{text}</p> : null;
}

/** The notices saved for this window: plain text, kind, time, and read state; Undo does not outlive the page. @req FR:reactor/board-page/notify.session */
const load = (): Notice[] => {
  try { const v = JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as Notice[]; return Array.isArray(v) ? v.filter((n) => typeof n?.text === 'string') : []; } catch { return []; }
};
const save = (items: Notice[]) => { try { sessionStorage.setItem(KEY, JSON.stringify(items.filter((n) => !n.key).map(({ undo: _u, run: _r, ...n }) => n))); } catch { /* no storage */ } };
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
  const [toastText, setToastText] = useState<string | null>(null);
  const [pin, setPin] = useState<PinnedToast | null>(null);
  const toastIdRef = useRef(toastId);
  toastIdRef.current = toastId;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const seq = useRef(0);
  const latest = useRef(items);
  /** Each change goes through here, so a second call in the same turn sees the first. @req FR:reactor/board-page/notify.pr.replace */
  const update = useCallback((fn: (all: Notice[]) => Notice[]) => { latest.current = fn(latest.current); setItems(latest.current); }, []);
  const gone = useRef<Set<string>>(loadGone());
  const listOpen = useRef(false);
  const hostRun = useRef<((hostId: string, second?: boolean) => void) | undefined>(undefined);
  const hostDetails = useRef<((hostIds: string[], title?: string) => void) | undefined>(undefined);
  useEffect(() => { save(items); }, [items]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const hideToast = useCallback(() => { clearTimeout(timer.current); setToastId(null); setToastText(null); }, []);
  // An open Sweep flyout closes the toast; a toast after it opens is fine. @req FR:reactor/board-page/notify.toast.flyout
  useEffect(() => { window.addEventListener('rx-flyout-open', hideToast); return () => window.removeEventListener('rx-flyout-open', hideToast); }, [hideToast]);
  const push = useCallback((n: NoticeInput) => {
    const kind = n.kind ?? 'done';
    const same = n.key ? latest.current.find((x) => x.key === n.key) : undefined;
    const id = same?.id ?? `${Date.now().toString(36)}-${(seq.current += 1)}`;
    const made: Notice = { ...(n.state ? { state: n.state } : {}), id, text: n.text, kind, at: Date.now(), read: !!n.key?.startsWith('pr:') && kind === 'done', ...(n.key ? { key: n.key } : {}), ...(n.undo ? { undo: n.undo } : {}), ...(n.action ? { action: n.action.label, run: n.action.run } : {}), ...(n.action2 ? { action2: n.action2.label, run2: n.action2.run } : {}) };
    // The same text again for the same key is one notice, not a second toast.
    if (same && same.text === n.text && same.kind === kind) { update((all) => all.map((x) => (x.id === id ? { ...x, ...made, read: x.read, at: x.at } : x))); return; }
    update((all) => [made, ...all.filter((x) => x.id !== id)].slice(0, MAX));
    clearTimeout(timer.current);
    setToastText(null);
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
      if (!h || (plainText(h.text) === n.text && h.kind === n.kind && h.action === n.action && h.action2 === n.action2 && h.resolved === n.resolved && h.group === n.group && h.groupTitle === n.groupTitle)) return n;
      changed = true;
      const { action: _a, action2: _a2, resolved: _r, ...rest } = n;
      // A resolved notice is read, and offers no action. @req FR:reactor/board-page/notify.resolved
      const grp = { ...(h.group ? { group: h.group } : {}), ...(h.groupTitle ? { groupTitle: h.groupTitle } : {}), ...(h.groupReason ? { groupReason: h.groupReason } : {}) };
      if (h.resolved) return { ...rest, ...grp, text: plainText(h.text), kind: h.kind, resolved: h.resolved, read: true };
      return { ...rest, ...grp, text: plainText(h.text), kind: h.kind, ...(h.persistent ? { persistent: true } : {}), ...(h.action ? { action: h.action } : {}), ...(h.action2 ? { action2: h.action2 } : {}) };
    });
    // A resolved notice clears itself: at once while the list is shut. @req FR:reactor/board-page/notify.resolved.clear
    const shut = (n: Notice) => !!n.resolved && !listOpen.current;
    const cleared = kept.filter((n) => !shut(n));
    if (cleared.length !== kept.length) changed = true;
    kept.splice(0, kept.length, ...cleared);
    // A notice that is resolved before the page saw it open is no news.
    const fresh = list.filter((h) => !h.resolved && !gone.current.has(h.id) && !kept.some((n) => n.hostId === h.id)).map((h): Notice => {
      const at = Date.parse(h.at);
      return { id: `host-${(seq.current += 1)}-${h.id}`, hostId: h.id, text: plainText(h.text), kind: h.kind, at: Number.isNaN(at) ? Date.now() : at, read: false, ...(h.details ? { hasDetails: true } : {}), ...(h.persistent ? { persistent: true } : {}), ...(h.action ? { action: h.action } : {}), ...(h.action2 ? { action2: h.action2 } : {}), ...(h.group ? { group: h.group } : {}), ...(h.groupTitle ? { groupTitle: h.groupTitle } : {}), ...(h.groupReason ? { groupReason: h.groupReason } : {}) };
    });
    if (!changed && !fresh.length) return;
    const next = [...fresh.sort((a, b) => b.at - a.at), ...kept].slice(0, MAX);
    update(() => next);
    // The toast of a notice that is resolved now goes.
    if (next.some((n) => n.id === toastIdRef.current && n.resolved)) { clearTimeout(timer.current); setToastId(null); }
    // A state shows in the tray and the Sweep status, not as a toast. @req FR:reactor/board-page/notify.persistent
    const top = fresh.find((n) => !n.persistent);
    // One toast for a group: when the group forms, and none for each later notice of it. @req FR:reactor/board-page/notify.group.toast
    const key = top && groupKeyOf(top);
    const size = key ? next.filter((n) => groupKeyOf(n) === key).length : 0;
    if (top && size <= GROUP_MIN) {
      clearTimeout(timer.current);
      setToastId(top.id);
      setToastText(size === GROUP_MIN ? t('notifyGroup', { title: groupTitleOf(top), n: size }) : null);
      if (top.kind !== 'error') timer.current = setTimeout(() => { setToastId(null); setToastText(null); }, TOAST_MS);
    }
  }, []);
  const api = useMemo<Api>(() => ({
    items,
    toast: items.find((n) => n.id === toastId) ?? null,
    toastText,
    dismissMany: (ids) => { const set = new Set(ids); forget(items.filter((n) => set.has(n.id))); update((all) => all.filter((n) => !set.has(n.id))); if (toastId && set.has(toastId)) hideToast(); },
    push,
    clearKey: (key) => { const gone = latest.current.filter((x) => x.key === key); if (!gone.length) return; update((all) => all.filter((x) => x.key !== key)); if (gone.some((x) => x.id === toastId)) hideToast(); },
    hideToast,
    pin,
    setPin,
    dismiss: (id) => { forget(items.filter((n) => n.id === id)); update((all) => all.filter((n) => n.id !== id)); if (id === toastId) hideToast(); },
    clear: () => { forget(items); update(() => []); hideToast(); },
    sync,
    setListOpen: (open) => { listOpen.current = open; if (!open) update((all) => (all.some((n) => n.resolved) ? all.filter((n) => !n.resolved) : all)); },
    onAction: (fn) => { hostRun.current = fn; },
    onDetails: (fn) => { hostDetails.current = fn; },
    details: (ids, title) => hostDetails.current?.(ids, title),
    act: (id, second) => { const n = items.find((x) => x.id === id); if (second && n?.run2) n.run2(); else if (n?.run) n.run(); else if (n?.hostId) hostRun.current?.(n.hostId, second); if (id === toastId) hideToast(); },
    readAll: () => update((all) => (all.some((n) => !n.read) ? all.map((n) => (n.read ? n : { ...n, read: true })) : all)),
    undo: (id) => {
      const n = items.find((x) => x.id === id);
      if (!n?.undo) return;
      n.undo();
      update((all) => all.map((x) => (x.id === id ? { ...x, read: true, undo: undefined } : x)));
      if (id === toastId) hideToast();
    },
  }), [items, toastId, toastText, pin, push, hideToast, sync, forget]);
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

/** The icon of a notice: a spinner while it works, a clock while it is held, else the icon of its kind. @req FR:reactor/board-page/notify.pr.replace */
const iconOf = (n: Pick<Notice, 'kind' | 'state'>): ReactNode => (n.state === 'working' ? <span className="rx-si" data-tone="info" data-state="working" aria-hidden><Spinner size="extra-tiny" /></span> : n.state === 'held' ? <span className="rx-si" data-tone="warning" data-state="held" aria-hidden><Clock16Regular /></span> : ICON[n.kind]);
const ICON: Record<NoticeKind, ReactNode> = {
  done: <StatusIcon tone="success" />, info: <StatusIcon tone="info" />, warning: <StatusIcon tone="warning" />, error: <StatusIcon tone="critical" />,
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
  const pinned = api?.pin ?? null;
  const toast = pinned ? null : api?.toast ?? null;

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
  useLayoutEffect(() => { if (toast || pinned || open) measure(); }, [toast, pinned, open, measure]);
  useEffect(() => {
    if (!toast && !pinned && !open) return;
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [toast, pinned, open, measure]);
  useEffect(() => { if (!open) return; setNow(Date.now()); const id = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(id); }, [open]);

  useEffect(() => { api?.setListOpen(open); }, [open, api?.setListOpen]);
  if (!api) return null;
  // The notice of the block shows once, at the top. @req FR:reactor/board-page/notify.blocked
  const shown = blocked?.notice ? api.items.filter((n) => n.hostId !== blocked.notice) : api.items;
  // A group counts once. @req FR:reactor/board-page/notify.group
  const entries = groupNotices(shown);
  const unread = groupNotices(api.items).filter((e) => entryItems(e).some((n) => !n.read)).length;
  // The bell is red and filled while Auto-sweep is blocked or an error is unread; else it is an outline. @req FR:reactor/board-page/notify.icon
  const alert = !!blocked || api.items.some((n) => !n.read && n.kind === 'error' && !n.resolved);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggle = (k: string) => setExpanded((s) => { const x = new Set(s); if (x.has(k)) x.delete(k); else x.add(k); return x; });
  const show = () => { api.hideToast(); setOpen(true); };
  // What the list showed counts as read once it closes. @req FR:reactor/board-page/notify.toast
  // An action can open a dialog, such as the setup prompt; the focus stays in it, because a focus outside a modal dialog hides the dialog.
  const close = () => { setOpen(false); api.readAll(); requestAnimationFrame(() => { if (!document.querySelector('.fui-DialogSurface')) bell.current?.focus(); }); };
  const tip = blocked ? t('notifyBlocked', { reason: blocked.reason }) : unread ? t('notifyTip', { n: unread }) : S.notifyTitle;
  const name = blocked ? t('notifyBlocked', { reason: blocked.reason }) : unread ? t('notifyLabel', { n: unread }) : S.notifyTitle;
  const inRoot = (node: ReactNode) => (root ? createPortal(node, root) : node);
  const button = place === 'rail' ? (
    <Tooltip relationship="description" positioning="after" withArrow content={tip}>
      <button type="button" ref={bell} className="rx-tile rx-bell" data-tile data-gear data-blocked={blocked ? true : undefined} data-alert={alert || undefined} tabIndex={-1} aria-label={name} aria-haspopup="dialog" aria-expanded={open} aria-pressed={open}
        onClick={() => (open ? close() : show())}>
        <span className="rx-tg" data-icon={alert ? 'filled' : 'outline'}>{alert ? <Alert20Filled /> : <Alert20Regular />}</span><span className="rx-tl">{S.notifyTitle}</span>
        {unread > 0 && <span className="rx-tc" data-needs aria-hidden>{countText(unread)}</span>}
      </button>
    </Tooltip>
  ) : (
    <Button ref={bell} appearance="subtle" className="rx-hb rx-hi rx-bell" data-place="top" data-blocked={blocked ? true : undefined} data-alert={alert || undefined} icon={<span className="rx-bi" data-icon={alert ? 'filled' : 'outline'}>{alert ? <Alert20Filled /> : <Alert20Regular />}</span>} aria-label={name} title={tip} aria-haspopup="dialog" aria-expanded={open}
      onClick={() => (open ? close() : show())}>
      {unread > 0 && <span className="rx-nbadge" aria-hidden>{countText(unread)}</span>}
    </Button>
  );

  /** One notice of the list. */
  const item = (n: Notice, first: boolean) => (
    <li key={n.id} className="rx-nitem" data-kind={n.kind} data-tone={noticeTone(n.kind)} data-unread={!n.read || undefined} data-resolved={n.resolved ? true : undefined}>
      <span className="rx-nico" role="img" aria-label={n.resolved ? S.notifyKind_resolved : t(`notifyKind_${n.kind}`)}>{n.resolved ? <CheckmarkCircle16Regular /> : iconOf(n)}</span>
      <span className="rx-nbody">
        <span className="rx-ntext">{n.text}</span>
       
        {n.resolved && <span className="rx-nout">{t('notifyResolved', { outcome: n.resolved })}</span>}
        <span className="rx-nmeta"><time dateTime={new Date(n.at).toISOString()} title={fullTimeText(n.at)}>{when(n.at, now)}</time>
          {n.undo && <Button size="small" appearance="transparent" className="rx-nundo" onClick={() => api.undo(n.id)}>{S.undo}</Button>}
          {n.hasDetails && n.hostId && <Button size="small" appearance="transparent" className="rx-nundo" onClick={() => { close(); api.details([n.hostId!]); }}>{S.notifyDetails}</Button>}
          {n.action && !n.resolved && <Button size="small" appearance="transparent" className="rx-nundo" onClick={() => { close(); api.act(n.id); }}>{n.action}</Button>}
          {n.action2 && !n.resolved && <Button size="small" appearance="transparent" className="rx-nundo" onClick={() => { close(); api.act(n.id, true); }}>{n.action2}</Button>}</span>
      </span>
      <Button size="small" appearance="subtle" className="rx-ndis" data-autofocus={first || undefined} icon={<Delete16Regular />} aria-label={`${S.notifyDismiss}: ${n.text}`}
        onClick={(e) => { const next = (e.currentTarget.closest('li')?.nextElementSibling ?? e.currentTarget.closest('li')?.previousElementSibling)?.querySelector<HTMLElement>('.rx-ndis'); api.dismiss(n.id); requestAnimationFrame(() => (next ?? bell.current)?.focus()); }} />
    </li>
  );

  return (
    <>
      {button}
      {inRoot(
        // The live region stays in the page, so a screen reader hears each notice; an error is an alert. @req FR:reactor/board-page/act.mark.live
        <div className="rx-toast2 rx-ntoast" data-place={place} role={pinned ? (pinned.role ?? 'alert') : toast ? (toast.kind === 'error' ? 'alert' : 'status') : undefined} aria-live={pinned?.role === 'status' ? 'polite' : pinned || toast?.kind === 'error' ? 'assertive' : 'polite'} style={pos.style}>
          {pinned && (
            <span className="rx-markin rx-pin" data-kind="error" data-pin data-testid="quit-toast" data-stage={pinned.stage}>
              <span className="rx-nico" aria-hidden><ErrorCircle24Regular /></span>
              <span className="rx-nbody">
                <span className="rx-ntext">{pinned.text}</span>
                <span className="rx-nact">{pinned.actions.map((a, i) => <Button key={a.label} size="small" appearance="primary" data-appearance="primary" data-first={i === 0 || undefined} onClick={a.onClick}>{a.label}</Button>)}</span>
              </span>
            </span>
          )}
          {toast && !open && (
            <span className="rx-markin" data-kind={toast.kind} data-tone={noticeTone(toast.kind)} data-error={toast.kind === 'error' || undefined}>
              <i className="rx-narrow" data-to={place === 'rail' ? 'down' : 'up'} aria-hidden style={{ insetInlineStart: (pos.arrow ?? 20) - 5 }} />
              <span className="rx-nico" aria-hidden>{ICON[toast.kind]}</span>
              <span className="rx-nbody">
                <span className="rx-ntext">{api.toastText ?? toast.text}</span>
                {!api.toastText && (toast.undo || toast.action) && (
                  <span className="rx-nact">
                    {toast.undo && <Button size="small" appearance="primary" data-appearance="primary" onClick={() => api.undo(toast.id)}>{S.undo}</Button>}
                    {toast.action && <Button size="small" appearance="primary" data-appearance="primary" onClick={() => api.act(toast.id)}>{toast.action}</Button>}
                    {toast.action2 && <Button size="small" appearance="subtle" onClick={() => api.act(toast.id, true)}>{toast.action2}</Button>}
                  </span>
                )}
              </span>
              <button type="button" className="rx-nx" aria-label={S.notifyClose} onClick={api.hideToast}><Dismiss12Regular aria-hidden /></button>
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
              <Callout tone="critical" className="rx-nblock">
                <StatusIcon tone="critical" />
                <span className="rx-sbt">{blocked.reason}</span>
                {blocked.actions.map((a, i) => i === 0 ? <CalloutAction key={a.label} data-autofocus onClick={() => { close(); a.run(); }}>{a.label}</CalloutAction> : <CalloutAction key={a.label} secondary onClick={() => { close(); a.run(); }}>{a.label}</CalloutAction>)}
              </Callout>
            )}
            {entries.length === 0
              ? <p className="rx-nempty" data-autofocus={blocked ? undefined : true} tabIndex={-1}>{S.listEmpty}</p>
              : (
                <ul className="rx-nlist">
                  {entries.map((e, i) => {
                    if (e.type === 'one') return item(e.n, i === 0 && !blocked);
                    // A group: one row with the count and the latest time; it opens to its PRs, and Dismiss dismisses them all. @req FR:reactor/board-page/notify.group
                    const latest = e.items[0]!;
                    const done = e.items.every((n) => n.resolved);
                    const open1 = expanded.has(e.key);
                    const sub = `rx-ng-${i}`;
                    return (
                      <li key={e.key} className="rx-nitem rx-ngroup" data-kind={latest.kind} data-unread={e.items.some((n) => !n.read) || undefined} data-resolved={done || undefined}>
                        <span className="rx-nico" role="img" aria-label={done ? S.notifyKind_resolved : t(`notifyKind_${latest.kind}`)}>{done ? <CheckmarkCircle16Regular /> : iconOf(latest)}</span>
                        <span className="rx-nbody">
                          <span className="rx-ntext">{t('notifyGroup', { title: e.title, n: e.items.length })}</span>
                          {latest.groupReason && <span className="rx-ngroupreason">{latest.groupReason}</span>}
                          {done && latest.resolved && <span className="rx-nout">{t('notifyResolved', { outcome: latest.resolved })}</span>}
                          <span className="rx-nmeta"><time dateTime={new Date(latest.at).toISOString()} title={fullTimeText(latest.at)}>{when(latest.at, now)}</time>
                            {e.items.some((n) => n.hostId) && <Button size="small" appearance="transparent" className="rx-nundo" onClick={() => { close(); api.details(e.items.flatMap((n) => (n.hostId ? [n.hostId] : [])), e.title); }}>{S.notifyDetails}</Button>}
                            <Button size="small" appearance="transparent" className="rx-nundo" aria-expanded={open1} aria-controls={sub} onClick={() => toggle(e.key)}>{open1 ? S.notifyGroupHide : t('notifyGroupShow', { n: e.items.length })}</Button></span>
                          {open1 && <ul className="rx-nlist rx-nsub" id={sub}>{e.items.map((n) => item(n, false))}</ul>}
                        </span>
                        <Button size="small" appearance="subtle" className="rx-ndis" data-autofocus={(i === 0 && !blocked) || undefined} icon={<Delete16Regular />} aria-label={`${S.notifyDismissAll}: ${e.title}`}
                          onClick={() => { api.dismissMany(e.items.map((n) => n.id)); requestAnimationFrame(() => bell.current?.focus()); }} />
                      </li>
                    );
                  })}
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
