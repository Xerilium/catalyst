/**
 * The PR pane beside the board: toolbar, divider, notice, empty state, and keys. The shell owns the browser view;
 * the page owns everything around it and tells the shell where the view goes.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKey, type PointerEvent, type ReactNode } from 'react';
import type { PageState, QueueRow } from '@xerilium/catalyst-queue/schema';
import { ArrowClockwise16Regular, ArrowLeft16Regular, ArrowRight16Regular, Button, Dismiss16Regular, Input, LockClosed16Regular, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, MoreHorizontal16Regular, Open16Regular, ProgressBar } from './genesis';
import type { QueueHost } from './host';
import type { Platform } from './platform';
import { addressParts, chipOf, paneKey, paneLayout, prKeyOf, stepWidth, toolbarState, type PaneCommand, type PaneEvent, type PaneNotice, type PaneState, type OpenOptions } from './pane';
import { rowKey } from './board';
import { S, t } from './strings';

type SavedPane = NonNullable<PageState['pane']>;
const IDLE: PaneState = { url: '', title: '', loading: false, canBack: false, canForward: false };
const GITHUB = 'https://github.com/';
/** `requestAnimationFrame`, or a timer where there is none. */
const frame = (f: () => void) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(f) : setTimeout(f, 16) as unknown as number);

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
}

/**
 * The pane's state and the page around it. Without a shell pane, a link goes straight to the host.
 * @req FR:reactor/app/pane.load
 * @req FR:reactor/app/pane.layout
 * @req FR:reactor/app/pane.layout.collapse
 * @req FR:reactor/app/pane.layout.collapse.reopen
 * @req FR:reactor/app/pane.layout.keep
 * @req FR:reactor/board-page/read.toolbar.bounds
 * @req FR:reactor/board-page/read.click.focus
 */
export function usePane({ host, saved, save, ready, rows, next, reserve = 0, platform }: PaneInput) {
  const pane = host.pane;
  const [state, setState] = useState<PaneState>(IDLE);
  const [win, setWin] = useState(() => window.innerWidth);
  const [dialog, setDialog] = useState(false);
  const [menu, setMenu] = useState(false);
  const [finding, setFinding] = useState(false);
  const [dismissed, setDismissed] = useState('');
  const slot = useRef<HTMLDivElement>(null);
  const savedRef = useRef(saved);
  savedRef.current = saved;

  const open = !!pane && !!saved.open;
  const url = state.url || saved.url || '';
  const layout = paneLayout(win, saved.width, reserve);
  const visible = open && !dialog && !menu && !!url;
  const saveRef = useRef(save);
  saveRef.current = save;
  const patch = useCallback((p: Partial<SavedPane>) => saveRef.current({ ...savedRef.current, ...p }), []);

  /** A plain click loads a GitHub address in the pane and opens it; anything else goes to the host. */
  const openUrl = (u: string, o?: OpenOptions) => {
    if (!pane || o?.external || !u.startsWith(GITHUB)) { if (o) host.open(u, o); else host.open(u); return; }
    patch({ open: true, url: u });
    host.open(u);
  };
  const focusRow = () => (document.querySelector('[data-active] [data-cell=number] a') as HTMLElement | null)?.focus();
  const close = () => { pane?.command({ type: 'close' }); patch({ open: false }); };

  /** One key map for the page and for keys the pane view sends back. @req FR:reactor/app/pane.keys */
  const onKey = (k: { key: string; meta: boolean; ctrl: boolean; shift: boolean }, fromPane: boolean): boolean => {
    if (!pane) return false;
    const a = paneKey(k);
    if (a === 'toggle') { if (savedRef.current.open) close(); else patch({ open: true }); return true; }
    if (!savedRef.current.open) return false;
    if (a === 'back' || a === 'forward') { pane.command({ type: a }); return true; }
    if (a === 'cycle') { if (fromPane) focusRow(); else pane.command({ type: 'focus' }); return true; }
    if (a === 'escape') { if (fromPane) focusRow(); else if (layout.mode === 'overlay') close(); else return false; return true; }
    return false;
  };
  const keyRef = useRef(onKey);
  keyRef.current = onKey;

  useEffect(() => {
    if (!pane) return;
    const down = (e: KeyboardEvent) => { if (keyRef.current({ key: e.key, meta: e.metaKey, ctrl: e.ctrlKey, shift: e.shiftKey }, false)) e.preventDefault(); };
    const resize = () => setWin(window.innerWidth);
    window.addEventListener('keydown', down);
    window.addEventListener('resize', resize);
    const off = pane.onState((e: PaneEvent) => {
      if (e.type === 'key') { keyRef.current(e, true); return; }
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

  // A board dialog hides the view, which paints above every dialog. @req FR:reactor/app/pane.layer
  useEffect(() => {
    if (!pane) return;
    const look = () => setDialog(!!document.querySelector('[role=dialog], [role=alertdialog]'));
    const mo = new MutationObserver(look);
    mo.observe(document.body, { childList: true, subtree: true });
    look();
    return () => mo.disconnect();
  }, [pane]);

  // The shell gets the slot's place in the window, once a frame. @req FR:reactor/app/host.bridge.pane
  const queued = useRef(false);
  useEffect(() => {
    if (!pane) return;
    if (!visible || !slot.current) { pane.command({ type: 'bounds', bounds: null }); return; }
    const el = slot.current;
    const send = () => {
      queued.current = false;
      const r = el.getBoundingClientRect();
      pane.command({ type: 'bounds', bounds: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) } });
    };
    const ask = () => { if (!queued.current) { queued.current = true; frame(send); } };
    ask();
    const ro = new ResizeObserver(ask);
    ro.observe(el);
    window.addEventListener('resize', ask);
    return () => { ro.disconnect(); window.removeEventListener('resize', ask); };
  }, [pane, visible, layout.width, layout.mode, finding, state.notice, win]);

  const keys = new Set(rows.map(rowKey));
  const active = open ? prKeyOf(url) : null;
  const stale = !!active && !keys.has(active);
  let notice: PaneNotice | 'stale' | undefined = state.notice ?? (stale ? 'stale' : undefined);
  const noticeId = notice ? `${typeof notice === 'string' ? notice : notice.kind}|${url}` : '';
  if (noticeId === dismissed) notice = undefined;

  const dock = pane && open ? (
    <>
      {layout.mode === 'overlay' && <div className="rx-scrim" data-testid="pane-scrim" onClick={close} />}
      <aside className="rx-dock" data-testid="pane-dock" data-mode={layout.mode} style={{ width: layout.width }}>
        <Divider win={win} reserve={reserve} width={layout.width} onWidth={(w) => patch({ width: w })} />
        <Toolbar state={{ ...state, url }} pane={pane.command} onExternal={() => host.open(url, { external: true })} onClose={close} onMenu={setMenu} onFind={() => setFinding(true)} />
        {finding && <Find onFind={(text, forward) => pane.command({ type: 'find', text, forward })} onDone={() => { pane.command({ type: 'find', text: '' }); setFinding(false); }} />}
        {notice && <Notice notice={notice} onAllow={(h) => { pane.command({ type: 'allow', host: h }); if (!(savedRef.current.hosts ?? []).includes(h)) patch({ hosts: [...(savedRef.current.hosts ?? []), h] }); }} onRetry={() => pane.command({ type: 'reload' })} onBrowser={() => host.open(url, { external: true })} onDismiss={() => setDismissed(noticeId)} />}
        <div className="rx-slot" ref={slot}>
          {!url && <Empty next={next} onNext={() => next && openUrl(next.url)} />}
        </div>
      </aside>
    </>
  ) : null;

  const wrap = (page: ReactNode, ref?: (el: HTMLElement | null) => void, side?: ReactNode) => (
    <div className="rx-shell">
      {platform === 'win32' && <div className="rx-wtb" aria-hidden>{document.title}</div>}
      <div className="rx-split" data-mode={pane ? layout.mode : 'solo'}>{side}<div className="rx-board" ref={ref}>{page}</div>{dock}</div>
    </div>
  );
  const reload = () => pane?.command({ type: 'reload' });
  return { openUrl, wrap, active, reload };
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

/**
 * Back, Forward, Reload or Stop, the address, Open in browser, the menu, and Close.
 * @req FR:reactor/app/pane.toolbar
 * @req FR:reactor/app/pane.toolbar.menu
 * @req FR:reactor/app/pane.toolbar.address
 */
function Toolbar({ state, pane, onExternal, onClose, onMenu, onFind }: { state: PaneState; pane: (c: PaneCommand) => void; onExternal: () => void; onClose: () => void; onMenu: (open: boolean) => void; onFind: () => void }) {
  const s = toolbarState(state);
  const { host, path } = addressParts(state.url);
  const chip = chipOf(state.url);
  const item = (label: string, run: () => void) => <MenuItem key={label} onClick={run}>{label}</MenuItem>;
  return (
    <div className="rx-tb-wrap">
      <div className="rx-tb" role="toolbar" aria-label={S.paneLabel}>
        <Button size="small" appearance="subtle" aria-label={S.paneBack} icon={<ArrowLeft16Regular />} disabledFocusable={s.backDisabled} onClick={() => pane({ type: 'back' })} />
        <Button size="small" appearance="subtle" aria-label={S.paneForward} icon={<ArrowRight16Regular />} disabledFocusable={s.forwardDisabled} onClick={() => pane({ type: 'forward' })} />
        {s.reload === 'stop'
          ? <Button size="small" appearance="subtle" aria-label={S.paneStop} icon={<Dismiss16Regular />} onClick={() => pane({ type: 'stop' })} />
          : <Button size="small" appearance="subtle" aria-label={S.paneReload} icon={<ArrowClockwise16Regular />} onClick={() => pane({ type: 'reload' })} />}
        {chip && <span className="rx-pchip">{chip}</span>}
        <div className="rx-addr" role="group" aria-label={S.paneAddress} tabIndex={0} title={state.title || state.url}
          onFocus={(e) => { const sel = window.getSelection(); if (sel) { sel.selectAllChildren(e.currentTarget); } }}>
          <LockClosed16Regular />
          <span data-part="host">{host}</span><span data-part="path">{path}</span>
        </div>
        <Button size="small" appearance="subtle" aria-label={S.paneExternal} icon={<Open16Regular />} onClick={onExternal} />
        <Menu onOpenChange={(_, d) => onMenu(d.open)}>
          <MenuTrigger disableButtonEnhancement><Button size="small" appearance="subtle" aria-label={S.paneMore} icon={<MoreHorizontal16Regular />} /></MenuTrigger>
          <MenuPopover>
            <MenuList>
              {item(S.paneCopy, () => { void navigator.clipboard?.writeText(state.url); })}
              {item(S.paneZoomIn, () => pane({ type: 'zoom', value: 'in' }))}
              {item(S.paneZoomOut, () => pane({ type: 'zoom', value: 'out' }))}
              {item(S.paneZoomReset, () => pane({ type: 'zoom', value: 'reset' }))}
              {item(S.paneFind, onFind)}
              {item(S.paneSignOut, () => pane({ type: 'clear' }))}
            </MenuList>
          </MenuPopover>
        </Menu>
        <Button size="small" appearance="subtle" aria-label={S.paneClose} icon={<Dismiss16Regular />} onClick={onClose} />
      </div>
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
 * The pane with no PR.
 * @req FR:reactor/app/pane.empty
 * @req FR:reactor/app/pane.empty.next
 */
function Empty({ next, onNext }: { next?: QueueRow; onNext: () => void }) {
  return (
    <div className="rx-empty">
      <Open16Regular />
      <h2>{S.paneEmptyTitle}</h2>
      <p>{S.paneEmptyHint}</p>
      {next && <Button appearance="primary" onClick={onNext}>{t('paneNext', { chip: chipOf(next.url) ?? `#${next.number}` })}</Button>}
    </div>
  );
}
