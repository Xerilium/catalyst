/**
 * The PR pane beside the board: toolbar, divider, notice, empty state, and keys. The shell owns the browser view;
 * the page owns everything around it and tells the shell where the view goes.
 */
import { useModalCover } from './modalCover';
import { PresenceDot } from './presence';
import { PrimaryToggle } from './toggles';
import type { ChatHost } from './chat';
import { ChatTabPresence, useReplyNote, usePresenceOf } from './AgentPresence';
import { Popover, PopoverSurface, PopoverTrigger } from './genesis';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactElement, type KeyboardEvent as ReactKey, type PointerEvent, type ReactNode } from 'react';
import type { ActionKind, PageState, QueueRow } from '@xerilium/catalyst-queue/schema';
import { Checkmark16Regular, Checkmark24Regular, PanelRight24Regular, ArrowClockwise24Regular, ArrowLeft24Regular, ArrowRight24Regular, Bot24Regular, Broom24Regular, Button, ChevronDown16Regular, ChevronRight16Regular, ClipboardTaskListLtr24Regular, PortalMountNodeProvider, Dismiss16Regular, Input, LockClosed16Regular, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, MoreHorizontal24Regular, Open16Regular, Open24Regular, ProgressBar, Spinner, ToggleButton } from './genesis';
import type { QueueHost } from './host';
import type { Platform } from './platform';
import { DEFAULT_COLLECTION_ICON, RepoIcon } from './icons';
import { repoIconOf } from './repoIcon';
import { crumbOf, chipOf, paneKey, paneReserve, paneLayout, prKeyOf, stepWidth, toolbarState, type PaneCommand, type PaneEvent, type PaneNotice, type PaneState, type OpenOptions } from './pane';
import { prName, repoName, rowKey } from './board';
import { FlyoutRoot } from './flyout';
import { extraOf } from './focus/extra';
import { ActionMenu, KindIcon, OWN_AGENT_KINDS, Details, type SavedFor, type SelectProps } from './rows';
import { S, actionHint, actionName, t } from './strings';
import { useLightDismiss } from './pop';
import { appliedOf, offersAutopilot, ownsPr } from './actionSets';

type SavedPane = NonNullable<PageState['pane']>;
const IDLE: PaneState = { url: '', title: '', loading: false, canBack: false, canForward: false };
const GITHUB = 'https://github.com/';
/** `requestAnimationFrame`, or a timer where there is none. */
const frame = (f: () => void) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(f) : setTimeout(f, 16) as unknown as number);

type PaneTab = 'pr' | 'server' | 'chat';
/** The tabs of the pane: PR, Server when the shell has one, and Chat while a chat is open. */
const tabItems = (server: boolean, chat: boolean) => [['pr', S.paneTabPr], ...(server ? [['server', S.paneTabServer]] : []), ...(chat ? [['chat', S.chatTab]] : [])] as unknown as readonly (readonly [PaneTab, string])[];

interface PaneInput {
  host: QueueHost;
  saved: SavedPane;
  save(p: SavedPane): void;
  /** The page state is read. */
  ready: boolean;
  rows: QueueRow[];
  /** The first row of the first group. */
  next?: QueueRow;
  /** The width the sidebar takes beside the board. */
  reserve?: number;
  /** The Windows title bar is drawn above the window. */
  platform?: Platform;
  /** Settings shows in place of the board and the pane. @req FR:reactor/app/pane.layer */
  hidden?: boolean;
  /** The owner picked Allowed sign-in sites in the pane menu. */
  onSites?: () => void;
  /** The icon of each collection, by name. */
  icons?: Record<string, string>;
  /** A collection or repo chip filters the board to these repos. @req FR:reactor/app/pane.toolbar.chip.act */
  onFilter?: (repos: string[]) => void;
  /** The Sweep, Autopilot, and live test commands of the toolbar act on the PR shown. @req FR:reactor/app/pane.toolbar.commands */
  onAct?: (row: QueueRow, kind: string) => void;
  /** The detail and the action menu of a listed PR, for the strip under the toolbar. A PR that is not listed has no strip. */
  strip?: (row: QueueRow) => StripData;
  /** The agent chat of the PR in the pane, as a Chat tab beside PR and Server. The pane shows the PR tab until a `want` asks for Chat or the owner picks the tab. @req FR:reactor/chat/tab.pane */
  chat?: { enabled: boolean; /** Reads the presence of the agent of the PR for the chip in the toolbar. @req FR:reactor/chat/presence.show */ host?: ChatHost; want?: { n: number; key: string } | null; render: (prKey: string, close: () => void, headerHost: HTMLElement | null) => ReactNode };
}

/** What the strip shows for a row: the host's own saved state and menu props, so the strip and the row share one menu. */
export interface StripData { now: number; saved: SavedFor; select?: SelectProps; open: (url: string) => void }

/**
 * The pane's state and the page around it. Without a shell pane, a link goes straight to the host.
 * @req FR:reactor/app/pane.load
 * @req FR:reactor/app/pane.layout
 * @req FR:reactor/app/pane.layout.collapse
 * @req FR:reactor/app/pane.layout.collapse.reopen
 * @req FR:reactor/app/pane.layout.keep
 * @req FR:reactor/board-page/read.toolbar.bounds
 * @req FR:reactor/board-page/read.click.focus
 * @req FR:reactor/app/pane.bounds
 * @req FR:reactor/app/pane.bounds.track
 * @req FR:reactor/app/pane.layer
 * @req FR:reactor/app/pane.layer.region
 * @req FR:reactor/app/pane.notice.signin
 * @req FR:reactor/app/pane.notice.hidden
 * @req FR:reactor/app/pane.toolbar.menu.native
 */
export function usePane({ host, saved, save, ready, rows, next, reserve = 0, hidden = false, onSites, icons, onFilter, onAct, chat }: PaneInput) {
  const pane = host.pane;
  const [state, setState] = useState<PaneState>(IDLE);
  const [win, setWin] = useState(() => window.innerWidth);
  // The address opened as a plain page, not as a board PR.
  const [plain, setPlain] = useState<string | null>(null);
  const [layer, setLayer] = useState<HTMLElement | null>(null);
  const [flyRoot, setFlyRoot] = useState<HTMLElement | null>(null);
  const [paneLayer, setPaneLayer] = useState<HTMLElement | null>(null);
  const [finding, setFinding] = useState(false);
  // The snapshot shown under a dialog while the shell hides the view. @req FR:reactor/app/pane.cover
  const [snap, setSnap] = useState<string | null>(null);
  useModalCover(pane);
  const [dismissed, setDismissed] = useState('');
  // The Chat tab shows while a chat is open; the PR page stays loaded in the shell, hidden. @req FR:reactor/chat/tab.pane.keep
  const [chatTab, setChatTab] = useState(false);
  /** The PR whose agent the Chat tab shows: the PR of a request, then the PR the pane goes to. */
  const [chatFor, setChatFor] = useState<string | null>(null);
  const want = chat?.want;
  /** The PR a Chat request asked for; any other PR opens on the PR tab. @req FR:reactor/chat/tab.landing */
  const wantKey = useRef('');
  /** The place of the chat header, in the row of the address bar. */
  const [headerHost, setHeaderHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!want) return;
    setChatFor(want.key);
    wantKey.current = want.key.toLowerCase();
    setChatTab(true);
    if (pane && !savedRef.current.open) saveRef.current({ ...savedRef.current, open: true });
  }, [want?.n, pane]); // eslint-disable-line react-hooks/exhaustive-deps
  const slot = useRef<HTMLDivElement>(null);
  const savedRef = useRef(saved);
  savedRef.current = saved;

  const open = !!pane && !!saved.open;
  const url = state.url || saved.url || '';
  // The PR of the pane on either tab, so the header and the marked row keep naming it; the state holds the address of the tab shown. @req FR:reactor/app/pane.server.bar
  const prAddress = state.prUrl || url;
  const pkey = prKeyOf(prAddress);
  useEffect(() => {
    if (!pkey) return;
    setChatFor(pkey);
    // Opening or switching to another PR lands on the PR tab, unless a Chat or Server entry asked for it.
    if (wantKey.current !== pkey.toLowerCase()) setChatTab(false);
  }, [pkey]);
  const hasChat = !!chat?.enabled && !!(pkey ?? chatFor);
  const chatOn = hasChat && chatTab && !!chatFor;
  const layout = paneLayout(win, saved.width, reserve);
  // A 404 swaps the view for the sign-in state, so no bare GitHub error page shows. @req FR:reactor/app/pane.notice.signin
  const missing = state.notice?.kind === 'hidden' || (state.notice?.kind === 'signin' && !!state.notice.missing);
  const visible = open && !hidden && !missing && !!url && !chatOn;
  const saveRef = useRef(save);
  saveRef.current = save;
  const patch = useCallback((p: Partial<SavedPane>) => saveRef.current({ ...savedRef.current, ...p }), []);

  /** A plain click loads a GitHub address in the pane and opens it; anything else goes to the host. */
  const openUrl = (u: string, o?: OpenOptions) => {
    if (!pane || o?.external || !u.startsWith(GITHUB)) { if (o) host.open(u, o); else host.open(u); return; }
    setPlain(o?.plain ? u : null);
    patch({ open: true, url: u });
    host.open(u);
  };
  const focusRow = () => (document.querySelector('[data-active] [data-cell=number] a') as HTMLElement | null)?.focus();
  const close = () => { pane?.command({ type: 'close' }); patch({ open: false }); };

  /** One key map for the page and for keys the pane view sends back. @req FR:reactor/app/pane.keys */
  const onKey = (k: { key: string; meta: boolean; ctrl: boolean; shift: boolean; alt?: boolean }, fromPane: boolean): boolean => {
    if (!pane) return false;
    const a = paneKey(k);
    if (a === 'address') { window.dispatchEvent(new Event('rx-address')); return true; }
    if (a === 'toggle') { if (savedRef.current.open) close(); else patch({ open: true }); return true; }
    if (!savedRef.current.open) return false;
    if (a === 'back' || a === 'forward') { pane.command({ type: a }); return true; }
    if (a === 'cycle') { if (fromPane) focusRow(); else pane.command({ type: 'focus' }); return true; }
    if (a === 'escape') { if (fromPane) focusRow(); else if (layout.mode === 'overlay') close(); else return false; return true; }
    return false;
  };
  const sitesRef = useRef(onSites);
  sitesRef.current = onSites;
  const keyRef = useRef(onKey);
  keyRef.current = onKey;

  useEffect(() => {
    if (!pane) return;
    const down = (e: KeyboardEvent) => { if (keyRef.current({ key: e.key, meta: e.metaKey, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey }, false)) e.preventDefault(); };
    const resize = () => setWin(window.innerWidth);
    window.addEventListener('keydown', down);
    window.addEventListener('resize', resize);
    const off = pane.onState((e: PaneEvent) => {
      if (e.type === 'key') { keyRef.current(e, true); return; }
      if (e.type === 'find') { setFinding(true); return; }
      if (e.type === 'sites') { sitesRef.current?.(); return; }
      if (e.type === 'cover') { setSnap(e.image); return; }
      setState(e.state);
      if (e.state.url.startsWith(GITHUB) && e.state.url !== savedRef.current.url) patch({ url: e.state.url });
    });
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('resize', resize); off(); };
  }, [pane, patch]);

  // The saved address loads once the page state is read, so a launch shows where the owner was.
  const restored = useRef(false);
  useEffect(() => {
    if (!pane || !ready || restored.current) return;
    restored.current = true;
    for (const h of savedRef.current.hosts ?? []) pane.command({ type: 'allow', host: h });
    if (savedRef.current.url) host.open(savedRef.current.url);
  }, [pane, ready, host]);

  // The shell gets the slot's place in the window. It is sent when the slot resizes, when the window resizes, and when a frame finds the slot moved
  // (a divider drag, a layout change, or a page zoom), so the view never drifts from its slot. @req FR:reactor/app/host.bridge.pane
  const sentBounds = useRef('');
  useEffect(() => {
    if (!pane) return;
    if (!visible || !slot.current) { sentBounds.current = ''; pane.command({ type: 'bounds', bounds: null }); return; }
    const el = slot.current;
    let live = true;
    const send = () => {
      const r = el.getBoundingClientRect();
      const b = { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
      // The page zoom is part of the identity: a zoom that leaves the rectangle as it was still moves the view. @req FR:reactor/app/pane.bounds.zoom
      const id = `${b.x},${b.y},${b.width},${b.height},${window.innerWidth},${window.innerHeight},${window.devicePixelRatio}`;
      if (id === sentBounds.current) return;
      sentBounds.current = id;
      // A diagnostic of the layout when the bounds change: the toolbar bottom against the slot top. Remove with `diag` of the shell. @req FR:reactor/app/pane.bounds.track
      const wrap = el.closest('.rx-dock')?.querySelector<HTMLElement>('.rx-tb-wrap')?.getBoundingClientRect();
      const strip = el.closest('.rx-dock')?.querySelector<HTMLElement>('.rx-pstrip')?.getBoundingClientRect();
      const diag = { slotTop: r.top, slotHeight: r.height, wrapTop: wrap?.top ?? -1, wrapBottom: wrap?.bottom ?? -1, stripOpen: !!strip, stripHeight: strip?.height ?? 0, dpr: window.devicePixelRatio, innerHeight: window.innerHeight };
      pane.command({ type: 'bounds', bounds: b, viewport: { width: window.innerWidth, height: window.innerHeight }, diag });
    };
    const tick = () => { if (!live) return; send(); frame(tick); };
    send();
    frame(tick);
    const ro = new ResizeObserver(send);
    ro.observe(el);
    window.addEventListener('resize', send);
    return () => { live = false; ro.disconnect(); window.removeEventListener('resize', send); };
  }, [pane, visible, layout.width, layout.mode, finding, state.notice, win]);

  const keys = new Set(rows.map(rowKey));
  const active = open ? prKeyOf(prAddress) : null;
  // A plain page is not a board PR, so it is never stale. @req FR:reactor/board-page/settings.pr.open.plain
  // Until the first queue is read the list is empty, so no PR is stale yet. @req FR:reactor/board-page/pane.stale.loading
  const stale = ready && !!active && !keys.has(active) && url !== plain;
  let notice: PaneNotice | 'stale' | undefined = missing ? undefined : state.notice ?? (stale ? 'stale' : undefined);
  const noticeId = notice ? `${typeof notice === 'string' ? notice : notice.kind}|${url}` : '';
  if (noticeId === dismissed) notice = undefined;

  /** No scan of the board when no PR shows: the dock renders with every change of the page. @req FR:reactor/board-page/look.perf */
  const addrKey = prAddress ? prKeyOf(prAddress) : null;
  const current = !prAddress ? undefined : rows.find((r) => r.url === prAddress) ?? (addrKey ? rows.find((r) => prKeyOf(r.url) === addrKey) : undefined);
  const stateKind = state.notice;
  /** The dock is built in `wrap`, where the page has its strip data. */
  const pickTab = (k: PaneTab) => { if (k === 'chat') { setChatFor((c) => pkey ?? c); setChatTab(true); return; } setChatTab(false); pane?.command({ type: 'tab', tab: k }); };
  const cmd = pane?.command ?? (() => undefined);
  const mkDock = (strip?: PaneInput['strip']) => chatOn || (pane && open) ? (
    <>
      {layout.mode === 'overlay' && !chatOn && <div className="rx-scrim" data-testid="pane-scrim" onClick={close} />}
      <aside className="rx-dock" data-testid="pane-dock" data-mode={layout.mode} style={{ width: layout.width }}>
        {/* Anything the pane header or strip opens mounts in the pane layer, which spans the window, never in the clipped layer beside the pane. @req FR:reactor/app/pane.layer.header */}
        <PortalMountNodeProvider value={paneLayer ?? layer ?? undefined}>
        <Divider win={win} reserve={reserve} width={layout.width} onWidth={(w) => patch({ width: w })} />
        <Toolbar state={{ ...state, url: state.url || url }} address={prAddress} row={current} repos={current ? [...new Set(rows.filter((r) => r.collection === current.collection).map((r) => r.repo))] : []} icons={icons} onFilter={onFilter} pane={cmd} chatTab={hasChat ? pickTab : undefined} agentHost={hasChat ? chat?.host : undefined} chatOn={chatOn} onHeaderHost={setHeaderHost} onAct={onAct} strip={current && strip ? { data: strip(current), open: !!saved.strip, toggle: () => patch({ strip: !saved.strip }) } : undefined} toggle={() => { cmd({ type: 'close' }); patch({ open: false }); }} />
        {chatOn && <div className="rx-chatbody">{chat?.render(chatFor!, () => setChatTab(false), headerHost)}</div>}
        {finding && !chatOn && <Find onFind={(text, forward) => cmd({ type: 'find', text, forward })} onDone={() => { cmd({ type: 'find', text: '' }); setFinding(false); }} />}
        {notice && !chatOn && <Notice notice={notice} onAllow={(h) => { cmd({ type: 'allow', host: h }); if (!(savedRef.current.hosts ?? []).includes(h)) patch({ hosts: [...(savedRef.current.hosts ?? []), h] }); }} onRetry={() => cmd({ type: 'reload' })} onBrowser={() => host.open(url, { external: true })} onDismiss={() => setDismissed(noticeId)} />}
        </PortalMountNodeProvider>
        <div className="rx-slot" ref={slot} hidden={chatOn}>
          {snap && <img className="rx-snap" src={snap} alt="" />}
          <div className="rx-slotin">
            {!url && <Empty next={next} onNext={() => next && openUrl(next.url)} />}
            {/* A picture of the page under a menu is the page: no loading screen over it. @req FR:reactor/app/pane.loading */}
            {!!url && !snap && state.load === 'loading' && !missing && <Loading />}
            {missing && stateKind && <Missing hidden={stateKind.kind === 'hidden'} onSignIn={() => cmd({ type: 'signin' })} onBrowser={() => host.open(url, { external: true })} />}
          </div>
        </div>
      </aside>
    </>
  ) : null;
  const docked = (!!pane && open) || chatOn;

  /**
   * The top bar spans the window above the board and the pane. Every layer opens beside the pane, never over it: Fluent popovers, menus,
   * tooltips, and dialogs mount in `.rx-layer`, and flyouts in `.rx-flyroot`. Both end where the pane starts, and `.rx-layer` holds fixed
   * layers too, so a dialog centers on, and its backdrop dims, the region beside the pane. The pane never hides for a layer.
   * @req FR:reactor/board-page/look.header.panels
   * @req FR:reactor/app/pane.layer
   * @req FR:reactor/app/pane.layer.region
   */
  const reserved = paneReserve({ open: !!pane && open, hidden, width: layout.width });
  const wrap = (page: ReactNode, ref?: (el: HTMLElement | null) => void, top?: ReactNode, over?: ReactNode, side?: ReactNode, railW = 0, strip?: PaneInput['strip']) => (
    <div className="rx-shell" data-dock={(docked && !hidden) || undefined} style={{ '--rx-pane-w': `${reserved}px`, '--rx-rail-w': `${railW}px` } as CSSProperties}>
      {/* The page waits one commit for the layer, so no portal opens on the body before it exists. */}
      {layer && <PortalMountNodeProvider value={layer}>
        <FlyoutRoot value={flyRoot}>
          <div className="rx-main">
            {side}
            <div className="rx-work">
              <div className="rx-split" data-mode={pane ? layout.mode : 'solo'} data-hidden={hidden || undefined}><div className="rx-bcol">{!hidden && top}<div className="rx-board" ref={ref}>{page}</div></div>{mkDock(strip)}</div>
              {hidden && over && <div className="rx-over">{top}<div className="rx-obody">{over}</div></div>}
              <div className="rx-flyroot" ref={setFlyRoot} data-testid="flyout-root" />
            </div>
          </div>
        </FlyoutRoot>
      </PortalMountNodeProvider>}
      <div className="rx-layer" ref={setLayer} data-testid="layer-root" />
      <div className="rx-layer rx-layer-pane" ref={setPaneLayer} data-testid="layer-pane-root" />
    </div>
  );
  const reload = () => pane?.command({ type: 'reload' });
  /** The top bar's pane button. @req FR:reactor/app/pane.toolbar.commands */
  const toggle = () => { if (savedRef.current.open) close(); else patch({ open: true }); };
  /** Puts the PR page in front of the Chat tab. @req FR:reactor/app/link.show */
  const showPr = () => { wantKey.current = ''; setChatTab(false); };
  return { openUrl, wrap, active, reload, toggle, showPr, isOpen: open };
}

/**
 * The divider: drag, arrow keys, and double-click to reset.
 * @req FR:reactor/app/pane.layout.divider
 */
function Divider({ win, reserve, width, onWidth }: { win: number; reserve: number; width: number; onWidth: (w: number | undefined) => void }) {
  const drag = useRef(false);
  const set = (w: number) => onWidth(paneLayout(win, w, reserve).width);
  const key = (e: ReactKey) => { const w = stepWidth(win - reserve, width, e.key, e.shiftKey); if (w !== null) { e.preventDefault(); set(w); } };
  const move = (e: PointerEvent) => { if (drag.current) set(win - e.clientX); };
  return (
    <div className="rx-div" role="separator" aria-orientation="vertical" aria-label={S.paneResize} tabIndex={0} aria-valuenow={Math.round((width / (win - reserve)) * 100)} aria-valuemin={0} aria-valuemax={100}
      onKeyDown={key} onDoubleClick={() => onWidth(undefined)}
      onPointerDown={(e) => { drag.current = true; (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); }}
      onPointerMove={move} onPointerUp={() => { drag.current = false; }} />
  );
}

/** The GitHub mark. */
const GithubMark = () => (
  <svg className="rx-ghmark" viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden focusable="false">
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
  </svg>
);

/** The address as a modern browser writes it: no scheme, no www, no trailing slash. @req FR:reactor/app/pane.toolbar.address */
export const shortUrl = (u: string): string => u.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '');

/**
 * The address bar: it reads like the search box, shows the short address while idle, and shows the full one to edit while it has focus. Enter goes to the address.
 * @req FR:reactor/app/pane.toolbar.address
 * @req FR:reactor/app/pane.toolbar.address.focus
 */
function AddressBar({ url, onGo, label, loading, onStop }: { url: string; onGo: (url: string) => void; label: string; loading: boolean; onStop: () => void }) {
  const [text, setText] = useState(url);
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!editing) setText(url); }, [url, editing]);
  useEffect(() => {
    const focus = () => { input.current?.focus(); input.current?.select(); };
    window.addEventListener('rx-address', focus);
    return () => window.removeEventListener('rx-address', focus);
  }, []);
  return (
    <label className="rx-addr" title={url}>
      <input ref={input} type="text" spellCheck={false} aria-label={label} value={editing ? text : shortUrl(url)} onChange={(e) => setText(e.target.value)}
        onFocus={(e) => { setEditing(true); setText(url); const el = e.currentTarget; setTimeout(() => el.select(), 0); }}
        onBlur={() => { setEditing(false); setText(url); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && text.trim()) { e.preventDefault(); onGo(text.trim()); (e.target as HTMLInputElement).blur(); } else if (e.key === 'Escape') { setText(url); (e.target as HTMLInputElement).blur(); } }} />
      {loading && <Button size="small" appearance="subtle" className="rx-pillb" aria-label={S.paneStop} icon={<Dismiss16Regular />} onClick={onStop} />}
    </label>
  );
}

/** The live test details: the steps from the PR, and the button that ends the test. @req FR:reactor/app/pane.test.details */
function TestDetails({ row, onAct }: { row: QueueRow; onAct?: (row: QueueRow, kind: string) => void }) {
  const test = row.detail?.liveTest;
  const [pinned, setPinned] = useState(false);
  const [hover, setHover] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useLightDismiss(pinned, (n) => !!box.current?.contains(n), () => setPinned(false), false);
  if (!test) return null;
  const show = pinned || hover;
  return (
    <span className="rx-tdw" ref={box} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setPinned(false); setHover(false); } }}>
      <Button size="small" appearance="subtle" className="rx-tbb" icon={<ClipboardTaskListLtr24Regular />} aria-label={S.paneTestDetails} aria-expanded={show} aria-pressed={pinned} title={S.paneTestDetails} onClick={() => setPinned((p) => !p)} />
      {show && (
        <div className="rx-tdp" role="group" aria-label={S.paneTestDetails}>
          {test.summary && <p className="rx-tds">{test.summary}</p>}
          <ol className="rx-tdl">{test.steps.map((x, i) => <li key={i}>{x}</li>)}</ol>
          {onAct && <div className="rx-fa"><Button size="small" onClick={() => { onAct(row, 'live'); setPinned(false); setHover(false); }}>{test.done ? S.paneTestDone : S.paneTestRemove}</Button></div>}
        </div>
      )}
    </span>
  );
}

/**
 * Two rows. The first holds the commands and the PR and Server tabs; the second holds Back, Forward, Reload, the address bar, Open in browser, and the menu. The top bar toggles the pane, so there is no Close.
 * @req FR:reactor/app/pane.toolbar.commands
 * @req FR:reactor/app/pane.toolbar.menu
 * @req FR:reactor/app/pane.toolbar.address
 * @req FR:reactor/app/pane.toolbar.loading
 * @req FR:reactor/app/pane.toolbar.commands
 * @req FR:reactor/app/pane.test.details
 * The PR strip is a spike: no requirement yet.
 */
/** The Chat tab: the presence of the agent as a badge and in the tooltip, and the note of a reply anchored to it. @req FR:reactor/chat/presence.toggle @req FR:reactor/chat/notify.reply */
function useChatTab(host: ChatHost | undefined, row: QueueRow | undefined, chatOn: boolean | undefined, open: () => void) {
  const pr = host && row ? row : undefined;
  const { state, waiting } = usePresenceOf(pr ? host : undefined, row?.repo ?? '', row?.number ?? 0);
  const { note, dismiss } = useReplyNote(pr ? host : undefined, row?.repo ?? '', row?.number ?? 0, !chatOn);
  if (!pr || !state) return undefined;
  const name = t('chatPrAgent', { repo: repoName(pr.repo), n: pr.number });
  const word = waiting ? S.chatPresWaiting : state === 'working' ? S.chatPresStatusWorking : state === 'offline' ? S.chatPresOffline : S.chatPresAvailable;
  return {
    chat: {
      badge: <ChatTabPresence state={state} waiting={waiting} />,
      title: `${name} · ${word}`,
      wrap: (button: ReactElement) => (
        <Popover open={!!note} onOpenChange={(_e, d) => { if (!d.open) dismiss(); }} positioning="below-end" withArrow>
          <PopoverTrigger disableButtonEnhancement>{button}</PopoverTrigger>
          <PopoverSurface role="dialog" aria-label={t('chatReplied', { name })} className="rx-replynote">
            <button type="button" className="rx-replybtn" onClick={() => { dismiss(); open(); }}><b><PresenceDot state="waiting" className="rx-replydot" /> {t('chatReplied', { name })}</b><span>{note?.text}</span></button>
          </PopoverSurface>
        </Popover>
      ),
    },
  };
}

/** The action menu props without the Chat item; the Chat and PR toggle opens the chat. */
/** The agent actions the host lists as valid for a PR of the owner; with no list, all three. */
const approveOffered = (row: QueueRow): boolean => (extraOf(row).validActions ? extraOf(row).validActions!.includes('approve') : true);
const withoutChat = (p: SelectProps): SelectProps => { const { chat: _chat, ...rest } = p; return rest; };

/** Approve and merge, with Approve only in its menu. @req FR:reactor/board-page/act.bot @req FR:reactor/board-page/look.split */
export function BotApprove({ onPick }: { onPick: (k: 'approve' | 'approve-merge') => void }) {
  return (
    <span className="rx-split2" role="group" aria-label={S['act_approve-merge']}>
      <Button size="small" appearance="subtle" className="rx-tbb" aria-label={S['act_approve-merge']} title={S['act_approve-merge']} data-testid="strip-approve" icon={<Checkmark24Regular />} onClick={() => onPick('approve-merge')} />
      <Menu>
        <MenuTrigger disableButtonEnhancement><Button size="small" appearance="subtle" className="rx-tbb" aria-label={S.approveMore} title={S.approveMore} icon={<ChevronDown16Regular />} /></MenuTrigger>
        <MenuPopover className="rx-menu"><MenuList>
          <MenuItem icon={<Checkmark16Regular />} onClick={() => onPick('approve-merge')}>{S['act_approve-merge']}</MenuItem>
          <MenuItem icon={<Checkmark16Regular />} onClick={() => onPick('approve')}>{S.act_approveOnly}</MenuItem>
        </MenuList></MenuPopover>
      </Menu>
    </span>
  );
}

// @req FR:reactor/board-page/read.toolbar
function Toolbar({ state, address, row, repos, icons, onFilter, pane, onAct, toggle, strip, chatTab, chatOn, onHeaderHost, agentHost }: { /** The agent of the PR shows as a chip beside the actions. */ agentHost?: ChatHost; /** Chat shows: the second row is the header of the chat. */ chatOn?: boolean; onHeaderHost?: (el: HTMLElement | null) => void; /** Adds the Chat tab, and picks a tab of the pane. */ chatTab?: (k: PaneTab) => void; state: PaneState; /** The PR strip: absent when the PR is not listed. */ strip?: { data: StripData; open: boolean; toggle: () => void }; /** The PR the header names, on either tab. */ address: string; row?: QueueRow; /** Every repo of the row's collection. */ repos: string[]; icons?: Record<string, string>; onFilter?: (repos: string[]) => void; pane: (c: PaneCommand) => void; onAct?: (row: QueueRow, kind: string) => void; /** The pane toggle, at the end of the first row. */ toggle: () => void }) {
  const chatExtras = useChatTab(agentHost, row, chatOn, () => chatTab?.('chat'));
  const s = toolbarState(state);
  const pr = address;
  const crumb = crumbOf(pr, state.tabs?.active === 'server' ? '' : state.title);
  // The shell copies the address of the tab shown. @req FR:reactor/app/pane.tab.actions
  const copy = () => pane({ type: 'copy' });
  const sep = <span className="rx-csep" aria-hidden>/</span>;
  const prTitle = crumb?.kind === 'pr' ? crumb.title || row?.title || '' : '';
  // The host marks only the owner's PRs, so a PR with an author and no mark is another's. @req FR:reactor/app/pane.toolbar.actions.order
  const mine = !!row && ownsPr(row);
  return (
    <div className="rx-tb-wrap" role="toolbar" aria-label={S.paneLabel}>
      <div className="rx-tb">
        <div className="rx-pill" role="group" aria-label={S.paneAddress} title={pr}>
          <GithubMark />
          {crumb?.kind === 'pr' && <>
            {row && <>{sep}<button type="button" className="rx-cr" data-kind="collection" title={t('paneShowOnly', { name: row.collection })} onClick={() => onFilter?.(repos)}>
              <RepoIcon value={icons?.[row.collection] ?? DEFAULT_COLLECTION_ICON} /><span>{row.collection}</span></button></>}
            {sep}<button type="button" className="rx-cr" data-kind="repo" title={t('paneShowOnly', { name: `${crumb.owner}/${crumb.repo}` })} onClick={() => onFilter?.([`${crumb.owner}/${crumb.repo}`])}>
              <RepoIcon value={repoIconOf(row?.repo ?? crumb.repo, row?.detail?.emoji)} /><span>{row ? repoName(row.repo) : crumb.repo}</span></button>
            {sep}<button type="button" className="rx-cr rx-cr-pr" data-kind="pr" title={`${S.copyGitHubLink}: ${prTitle || prName(crumb.repo, crumb.number)}`} aria-label={`${S.copyGitHubLink}: ${prName(crumb.repo, crumb.number)} ${prTitle}`.trim()} onClick={copy}>
              <b>{crumb.number}</b><i className="rx-pdiv" aria-hidden /><span>{prTitle}</span></button>
          </>}
          {crumb?.kind === 'page' && <>{sep}<button type="button" className="rx-cr rx-cr-pr" data-kind="page" title={state.url} aria-label={`${S.paneCopy}: ${state.url}`} onClick={copy}><span>{crumb.host}</span></button></>}
          {!crumb && <span className="rx-cr-fill" />}
        </div>
        <div className="rx-tbr">
          {strip && <Button size="small" appearance="subtle" className="rx-tbb" aria-label={strip.open ? S.paneStripHide : S.paneStripShow} title={strip.open ? S.paneStripHide : S.paneStripShow} aria-expanded={strip.open} icon={strip.open ? <ChevronDown16Regular /> : <ChevronRight16Regular />} onClick={strip.toggle} />}
          {row && mine && onAct && <Button size="small" appearance="subtle" className="rx-tbb" aria-label={S.act_sweep} title={S.act_sweep} icon={<Broom24Regular />} onClick={() => onAct(row, 'sweep')} />}
          {row && mine && onAct && offersAutopilot(row) && !row.detail?.bot && <Button size="small" appearance="subtle" className="rx-tbb" aria-label={S.act_autopilot} title={S.act_autopilot} icon={<Bot24Regular />} onClick={() => onAct(row, 'autopilot')} />}
          {/* Approve is the primary command on a PR of someone else, as Autopilot is on a PR of the owner. Review, Loop, and Loop then Autopilot are in the menu only. @req FR:reactor/app/pane.toolbar.actions.order */}
          {row && !mine && !row.detail?.bot && onAct && approveOffered(row) && <Button size="small" appearance="subtle" className="rx-tbb" aria-label={S.act_approve} title={S.act_approve} data-testid="strip-approve" icon={<Checkmark24Regular />} onClick={() => onAct(row, 'approve')} />}
          {/* A bot PR: one split button, the primary command first in its own menu. @req FR:reactor/board-page/act.bot @req FR:reactor/board-page/look.split */}
          {row?.detail?.bot && onAct && approveOffered(row) && (
            <BotApprove onPick={(k) => onAct(row, k)} />
          )}
          {/* The action menu sits left of the PR and Chat toggle, so the Chat item is not in it. @req FR:reactor/app/pane.toolbar.actions.order */}
          {row && strip?.data.select && <ActionMenu {...withoutChat(strip.data.select)} strip omit={['sweep', 'autopilot', 'approve', 'approve-merge']} own={mine} adopted={row.detail?.adopted === 'bot'} {...(extraOf(row).validActions ? { valid: extraOf(row).validActions } : {})} applied={appliedOf(row)} canRequest={row.group === 'review'} pinned={!!row.detail?.pinned} draft={!!row.detail?.draft} />}
          {(state.tabs || chatTab) && (
            <PrimaryToggle<PaneTab> label={S.paneTabs} role="tablist" className="rx-pvtabs" value={chatOn ? 'chat' : state.tabs?.active ?? 'pr'} onPick={(k) => (chatTab ? chatTab(k) : pane({ type: 'tab', tab: k as 'pr' | 'server' }))} items={tabItems(!!state.tabs, !!chatTab)} extras={chatExtras} />
          )}
          {state.tabs && row && <TestDetails row={row} onAct={onAct} />}
          <Button size="small" appearance="subtle" className="rx-tbb rx-tbw" aria-label={S.togglePane} aria-pressed title={S.togglePane} icon={<PanelRight24Regular />} onClick={toggle} />
        </div>
      </div>
      {strip?.open && row && (
        <div className="rx-pstrip" role="region" aria-label={S.paneStrip}>
          <Details row={row} group={row.group ?? "fit"} now={strip.data.now} saved={strip.data.saved} open={strip.data.open} />
          {/* Inline, so no popup covers the list or hides behind the native view; Sweep and Autopilot are in the top bar. */}
        </div>
      )}
      {chatOn ? <div className="rx-tb rx-tb2 rx-chathost" ref={onHeaderHost} data-testid="chat-header-host" /> : <div className="rx-tb rx-tb2">
        <Button size="small" appearance="subtle" className="rx-tbb" aria-label={S.paneBack} icon={<ArrowLeft24Regular />} disabledFocusable={s.backDisabled} onClick={() => pane({ type: 'back' })} />
        <Button size="small" appearance="subtle" className="rx-tbb" aria-label={S.paneForward} icon={<ArrowRight24Regular />} disabledFocusable={s.forwardDisabled} onClick={() => pane({ type: 'forward' })} />
        <Button size="small" appearance="subtle" className="rx-tbb" aria-label={S.paneReload} title={S.paneReload} icon={<ArrowClockwise24Regular />} onClick={() => pane({ type: 'reload' })} />
        <AddressBar url={state.url ?? ""} label={S.paneAddress} onGo={(u) => pane({ type: 'go', url: u })} loading={s.reload === 'stop'} onStop={() => pane({ type: 'stop' })} />
        <Button size="small" appearance="subtle" className="rx-tbb" aria-label={S.paneExternal} icon={<Open24Regular />} onClick={() => pane({ type: 'external' })} />
        <Button size="small" appearance="subtle" className="rx-tbb" aria-label={S.paneMore} aria-haspopup="menu" icon={<MoreHorizontal24Regular />}
          onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); pane({ type: 'menu', x: Math.round(r.left), y: Math.round(r.bottom) }); }} />
      </div>}
      {s.bar && <ProgressBar className="rx-load" thickness="medium" />}
    </div>
  );
}

/** The find box: Enter finds the next, Shift+Enter the previous, Esc closes. */
function Find({ onFind, onDone }: { onFind: (text: string, forward: boolean) => void; onDone: () => void }) {
  const [text, setText] = useState('');
  return (
    <div className="rx-find">
      <Input autoFocus size="small" type="search" aria-label={S.paneFind} value={text} onChange={(_, d) => setText(d.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') onFind(text, !e.shiftKey); else if (e.key === 'Escape') { e.stopPropagation(); onDone(); } }} />
    </div>
  );
}

/**
 * One line above the pane.
 * @req FR:reactor/app/pane.notice
 * @req FR:reactor/app/pane.notice.error
 * @req FR:reactor/app/pane.notice.blocked
 * @req FR:reactor/app/pane.secure.auth
 * @req FR:reactor/app/pane.secure.auth.keep
 */
function Notice({ notice, onAllow, onRetry, onBrowser, onDismiss }: { notice: PaneNotice | 'stale'; onAllow: (host: string) => void; onRetry: () => void; onBrowser: () => void; onDismiss: () => void }) {
  const kind = typeof notice === 'string' ? notice : notice.kind;
  const text = kind === 'signin' ? S.paneSignIn : kind === 'blocked' ? t('paneBlocked', { host: (notice as { host: string }).host }) : kind === 'error' ? S.paneError : S.paneStale;
  return (
    <div className="rx-pnote" role="status">
      <span>{text}</span>
      {kind === 'error' && <Button size="small" onClick={onRetry}>{S.paneRetry}</Button>}
      {kind === 'blocked' && <Button size="small" onClick={() => onAllow((notice as { host: string }).host)}>{t('paneAllow', { host: (notice as { host: string }).host })}</Button>}
      {(kind === 'error' || kind === 'blocked') && <Button size="small" onClick={onBrowser}>{S.paneBrowser}</Button>}
      <Button size="small" appearance="subtle" aria-label={S.paneDismiss} icon={<Dismiss16Regular />} onClick={onDismiss} />
    </div>
  );
}

/**
 * The pane when a PR address answers 404: sign in, or the account cannot see the PR.
 * @req FR:reactor/app/pane.notice.signin
 * @req FR:reactor/app/pane.notice.hidden
 */
function Missing({ hidden, onSignIn, onBrowser }: { hidden: boolean; onSignIn: () => void; onBrowser: () => void }) {
  return (
    <div className="rx-empty" role="status">
      <LockClosed16Regular />
      <h2>{hidden ? S.paneHiddenTitle : S.paneMissingTitle}</h2>
      <p>{hidden ? S.paneHiddenHint : S.paneMissingHint}</p>
      {hidden
        ? <><Button appearance="primary" onClick={onBrowser}>{S.paneBrowser}</Button><Button onClick={onSignIn}>{S.paneSignInOther}</Button></>
        : <><Button appearance="primary" onClick={onSignIn}>{S.paneSignInButton}</Button><Button onClick={onBrowser}>{S.paneBrowser}</Button></>}
    </div>
  );
}

/**
 * The pane with no PR.
 * @req FR:reactor/app/pane.empty
 * @req FR:reactor/app/pane.empty.next
 */
/**
 * The loading screen: shown from the moment a page opens or navigates, and removed when the page has loaded or failed.
 * @req FR:reactor/app/pane.loading
 */
function Loading() {
  return (
    <div className="rx-pload" role="status" aria-label={S.paneLoading}>
      <Spinner size="small" />
      <span>{S.paneLoading}</span>
    </div>
  );
}

function Empty({ next, onNext }: { next?: QueueRow; onNext: () => void }) {
  return (
    <div className="rx-empty">
      <Open16Regular />
      <h2>{S.paneEmptyTitle}</h2>
      <p>{S.paneEmptyHint}</p>
      {next && <Button appearance="primary" onClick={onNext}>{t('paneNext', { chip: chipOf(next.url) ?? prName(next.repo, next.number) })}</Button>}
    </div>
  );
}
