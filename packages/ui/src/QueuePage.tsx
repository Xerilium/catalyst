/**
 * The board page: PRs in attention groups with filters, row details, and one action per row.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ACTION_ICON, GROUP_ORDER, PARENT_ORDER, parentOf, type ActionKind, type GroupId, type Banner, type PageState, type QueueList, type QueueRow } from '@xerilium/catalyst-queue/schema';
import { ArrowClockwise16Regular, Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, ErrorBoundary, ErrorCircle24Regular, Link, MessageBar, MessageBarBody, ProgressBar, TaskListSquareLtr24Regular, ThemeRegion, useTheme } from './genesis';
import type { LoadStatus, QueueHost } from './host';
import { DEFAULT_OPEN, PULLS, applyMarks, baseName, groupRows, isOpen, layers, rowsShown, milestoneChips, needsMeCount, repoName, rowKey, setRepoNames, visible, type Sel } from './board';
import { Banners } from './banner';
import { pinTheme, subscribeTheme, themeSnapshot } from './theme';
import { NoMatch } from './filters';
import { QueueFooter } from './footer';
import { CheatSheet, keyAction } from './keys';
import { detectPlatform, type Platform } from './platform';
import { Rail, needsCount, scopeName, collectionTiles, useRail } from './rail';
import { SettingsView } from './SettingsPage';
import { STALE_MS, TopBar } from './topbar';
import { BoardColumn, BoardRow, GroupSection, hasDetails, type Open, type SavedFor } from './rows';
import { usePane } from './paneDock';
import { S, ageText, actionName, flatTitle, limitText, shownText, stepText, t } from './strings';
// The styles read Genesis `--gen-` values only.
// @req FR:reactor/board-page/look.values.none
// @req FR:reactor/board-page/look.values.known
import './page.css';

type Phase = { phase: 'loading' } | { phase: 'error'; message: string } | { phase: 'ready'; list: QueueList };


/**
 * The loading state: three skeleton groups of three rows, a thin indeterminate bar, and the step the host reports.
 * @req FR:reactor/board-page/state.loading
 * @req FR:reactor/board-page/state.loading.step
 * @req FR:reactor/board-page/look.states
 */
function LoadingNote({ status, onSettings }: { status: LoadStatus; onSettings?: () => void }) {
  return (
    <div className="rx-loading">
      <ProgressBar className="rx-prog" thickness="medium" aria-label={S.loadingGroups} />
      <p className="rx-step" role="status">{status.step ? stepText(status.step) : S.loading}</p>
      <OwnNote status={status} onSettings={onSettings} />
      <div aria-hidden className="rx-skg">
        {[0, 1, 2].map((g) => (
          <div key={g} className="rx-skgrp"><div className="rx-skh"><i className="rx-sk" style={{ width: 120 + g * 30 }} /></div>
            {[0, 1, 2].map((r) => <div key={r} className="rx-skr"><i className="rx-sk" /><i className="rx-sk" /><i className="rx-sk" /><i className="rx-sk" /><i className="rx-sk" /><i className="rx-sk rx-skw" /><i className="rx-sk" /></div>)}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Says that only the owner's own repos are read, and how to add owners, in the loading, error, and empty states.
 * @req FR:reactor/board-page/state.loading.own
 * @req FR:reactor/board-page/state.loading.own.how
 * @req FR:reactor/board-page/state.loading.own.states
 */
function OwnNote({ status, onSettings }: { status: LoadStatus; onSettings?: () => void }) {
  if (!status.ownOnly) return null;
  return <p className="rx-own">{S.ownOnly}{' '}{onSettings ? <Link as="button" onClick={onSettings}>{S.ownOnlyLink}</Link> : S.ownOnlyLink}.</p>;
}

/**
 * The host's error message, with Retry and Open Settings.
 * @req FR:reactor/board-page/state.error
 * @req FR:reactor/board-page/state.error.retry
 * @req FR:reactor/board-page/look.states.error
 */
function ErrorNote({ message, onRetry, onSettings }: { message: string; onRetry: () => void; onSettings?: () => void }) {
  return (
    <div className="rx-hero rx-err" role="alert">
      <ErrorCircle24Regular className="rx-big" />
      <h2>{S.errorTitle}</h2>
      <p>{message}</p>
      <div className="rx-acts"><Button appearance="primary" onClick={onRetry}>{S.retryNow}</Button>{onSettings && <Button onClick={onSettings}>{S.settingsOpen}</Button>}</div>
    </div>
  );
}

/**
 * The retry time above the queue the page still shows.
 * @req FR:reactor/board-page/state.limit
 * @req FR:reactor/board-page/state.limit.text
 * @req FR:reactor/board-page/state.limit.queue
 * @req FR:reactor/board-page/state.limit.place
 */
function LimitBanner({ until }: { until: string }) {
  return <div className="rx-banner" role="status"><MessageBar intent="warning"><MessageBarBody>{limitText(until)}</MessageBarBody></MessageBar></div>;
}

/**
 * The state shown when the queue has no rows: nothing waits, or (first run) no owner and no repo is set.
 * @req FR:reactor/board-page/open.empty
 * @req FR:reactor/board-page/look.states.empty
 * @req FR:reactor/board-page/settings.first
 */
function EmptyNote({ first, onRefresh, onSettings }: { first: boolean; onRefresh: () => void; onSettings?: () => void }) {
  if (first) {
    return (
      <div className="rx-hero">
        <TaskListSquareLtr24Regular className="rx-big" />
        <h2>{S.firstTitle}</h2>
        <p>{S.firstHint}</p>
        {onSettings && <div className="rx-acts"><Button appearance="primary" onClick={onSettings}>{S.sFirstOwner}</Button><Button onClick={onSettings}>{S.sFirstRepo}</Button></div>}
      </div>
    );
  }
  return (
    <div className="rx-hero">
      <TaskListSquareLtr24Regular className="rx-big" />
      <h2>{S.empty}</h2>
      <div className="rx-acts"><Button onClick={onRefresh} icon={<ArrowClockwise16Regular />}>{S.emptyRefresh}</Button></div>
    </div>
  );
}

/**
 * The queue page. It takes a host, never a token, and offers no merge, approve, or close.
 * @req FR:reactor/board-page/open.@page
 * @req FR:reactor/github-connection/auth.token.private
 * @req FR:reactor/board-page/act.nomerge
 */
export function QueuePage(props: { host: QueueHost; now?: () => number }) {
  return (
    <Region native={!!(props.host as { setTheme?: unknown }).setTheme}>
      <ErrorBoundary><Board {...props} /></ErrorBoundary>
    </Region>
  );
}

/**
 * The Genesis theme region, set from the `ui.theme` setting.
 * @req FR:reactor/board-page/look.region
 * @req FR:reactor/board-page/look.region.theme
 * @req FR:reactor/board-page/settings.appearance.web
 * @req FR:reactor/board-page/look.palette.gap
 * @req FR:reactor/board-page/look.type.min
 * @req FR:reactor/board-page/look.contrast
 */
function Region({ children, native }: { children: ReactNode; native: boolean }) {
  const mode = useSyncExternalStore(subscribeTheme, themeSnapshot);
  if (!native) pinTheme(mode);
  return <ThemeRegion themeId={useTheme()} className="rx-region">{children}</ThemeRegion>;
}


const EMPTY: PageState = { open: {}, details: {}, repos: [], milestones: [], pane: {}, drafts: {}, viewed: {} };
interface Saved { actions: Record<string, { kind: ActionKind; at: string }>; comments: Record<string, { text: string; at: string }>; errors: Record<string, string> }
/** What the last mark changed, so Undo restores it. */
interface Mark { text: string; key: string; action?: ActionKind; comment?: string }

/**
 * The approve and autopilot actions that wait for the owner's go. The pane hides while the list is open.
 * @req FR:reactor/board-page/act.run.confirm
 * @req FR:reactor/board-page/read.layer
 */
function RunGate({ keys, onGo, onCancel }: { keys: string[]; onGo: () => void; onCancel: () => void }) {
  return (
    <Dialog open modalType="alert" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{S.runDialog}</DialogTitle>
          <DialogContent>{t('runConfirm', { keys: keys.join(', ') })}</DialogContent>
          <DialogActions>
            <Button onClick={onCancel}>{S.runCancel}</Button>
            <Button appearance="primary" onClick={onGo}>{S.runGo}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/** The row element of a key, or null. */
const rowEl = (key: string | null | undefined): HTMLElement | null => (key ? [...document.querySelectorAll<HTMLElement>('li.rx-row[data-key]')].find((e) => e.dataset.key === key) ?? null : null);
/** True for a field where typing text is the point. */
const isTyping = (el: Element | null) => !!el?.closest('input, textarea, select, [contenteditable=""], [contenteditable=true], [role=menu], [role=dialog], [role=alertdialog], [role=separator]');

/**
 * The page behind the region and the crash boundary.
 * @req FR:reactor/board-page/state.crash
 * @req FR:reactor/board-page/keep.save
 * @req FR:reactor/board-page/keep.restore
 */
function Board({ host, now = Date.now }: { host: QueueHost; now?: () => number }) {
  const [state, setState] = useState<Phase>({ phase: 'loading' });
  const [, setTick] = useState(0);
  const [status, setStatus] = useState<LoadStatus>({});
  const [ps, setPs] = useState<PageState>(EMPTY);
  const psRef = useRef(ps);
  const [psReady, setPsReady] = useState(!host.state);
  const [search, setSearch] = useState('');
  const [saved, setSaved] = useState<Saved>({ actions: {}, comments: {}, errors: {} });
  // The keys that wait for the owner's go before a run: @req FR:reactor/board-page/act.run.confirm
  const [gate, setGate] = useState<string[] | null>(null);
  const [runNote, setRunNote] = useState('');
  const [banners, setBanners] = useState<Banner[]>([]);
  const [mark, setMark] = useState<Mark | null>(null);
  const markTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [menuKey, setMenuKey] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [column, setColumn] = useState<HTMLElement | null>(null);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // Focus the page owes a row after the next render: a jump, or a new comment box.
  const owe = useRef<{ key: string; comment?: boolean } | null>(null);
  const [commentFocus, setCommentFocus] = useState<string | null>(null);
  const draftTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const wroteDefaults = useRef(false);
  const platform: Platform = host.platform ?? detectPlatform();
  const rail = useRail();
  const [settingsOpen, setSettingsOpen] = useState(() => location.hash.replace(/^#\/?/, '').startsWith('settings'));
  const [settingsSearch, setSettingsSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [running, setRunning] = useState(false);
  const [icons, setIcons] = useState<Record<string, string>>({});
  // The platform on the root, so the styles pick the band height, the focus ring, and the scrollbars. @req FR:reactor/app/native.titlebar.inset
  useEffect(() => { document.documentElement.dataset.platform = platform; document.documentElement.dataset.shell = host.pane ? 'native' : 'web'; }, [platform, host]);
  // The traffic lights show on a Mac window, until it goes full screen: the toggle sits beside them, or at the left edge. @req FR:reactor/board-page/look.titlebar.toggle @req FR:reactor/app/native.titlebar.lights
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    let live = true;
    host.fullscreen?.().then((on) => { if (live) setFullscreen(on); }).catch(() => undefined);
    const off = host.onFullscreen?.((on) => setFullscreen(on));
    return () => { live = false; off?.(); };
  }, [host]);
  useEffect(() => { if (platform === 'darwin' && host.pane && !fullscreen) document.documentElement.dataset.lights = 'on'; else delete document.documentElement.dataset.lights; }, [platform, host, fullscreen]);
  const openMenu = host.menu && platform === 'win32' ? () => host.menu!() : undefined;
  // Settings is a view in this window, in place of the board and the pane: @req FR:reactor/board-page/settings.@view
  // @req FR:reactor/board-page/settings.@page.open
  // @req FR:reactor/board-page/keys.scope
  const openSettings = host.policy ? () => { setSettingsOpen(true); try { history.replaceState(null, '', '#/settings'); } catch { /* no history */ } } : undefined;
  const closeSettings = () => { setSettingsOpen(false); setSettingsSearch(''); try { history.replaceState(null, '', location.pathname + location.search); } catch { /* no history */ } };

  const list = state.phase === 'ready' ? state.list : null;
  setRepoNames(list?.names);
  // The rows as the marks put them, before the host answers: @req FR:reactor/board-page/act.mark.group
  const marked = useMemo(() => applyMarks(list ? list.rows : [], saved.actions, saved.comments), [list, saved.actions, saved.comments]);
  // The window title counts the rows that need the owner: @req FR:reactor/board-page/open.brand.window
  const needs = list ? needsMeCount(marked.rows) : null;
  useEffect(() => { document.title = needs === null ? S.title : needs > 0 ? t('windowTitle', { n: needs }) : S.title; }, [needs]);

  const load = useCallback(async (): Promise<QueueList | undefined> => {
    let next: QueueList;
    try { next = await host.queue(); setState({ phase: 'ready', list: next }); }
    catch (e) { setState({ phase: 'error', message: e instanceof Error ? e.message : String(e) }); return undefined; }
    host.actions?.().then((a) => setSaved({ actions: Object.fromEntries(a.actions.map((x) => [x.key, { kind: x.kind, at: x.at }])), comments: Object.fromEntries(a.comments.map((x) => [x.key, { text: x.text, at: x.at }])), errors: Object.fromEntries(a.actions.flatMap((x) => (x.error ? [[x.key, x.error]] : []))) })).catch(() => undefined);
    host.banners?.().then((b) => setBanners(Array.isArray(b) ? b : [])).catch(() => setBanners([]));
    return next;
  }, [host]);

  // The collection icons of the policy, for the rail tiles: @req FR:reactor/board-page/settings.structure.icon
  useEffect(() => {
    if (!host.policy) return;
    const read = () => host.policy!().then((v) => setIcons(Object.fromEntries((v.values['queue.collection-icons'] ?? '').split(';').flatMap((p) => { const [k = '', e = ''] = p.split('='); return k.trim() && e.trim() ? [[k.trim(), e.trim()] as [string, string]] : []; })))).catch(() => undefined);
    void read();
    return host.subscribe(() => void read());
  }, [host]);

  // The saved page state is read once: @req FR:reactor/board-page/keep.restore
  useEffect(() => {
    if (!host.state) return;
    let live = true;
    host.state().then((s) => { if (live) { psRef.current = { ...EMPTY, ...s }; setPs(psRef.current); } }).catch(() => undefined).finally(() => { if (live) setPsReady(true); });
    return () => { live = false; };
  }, [host]);

  // The host signals a change: @req FR:reactor/board-page/state.live
  useEffect(() => { void load(); return host.subscribe(() => void load()); }, [host, load]);
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 10_000); return () => clearInterval(t); }, []);
  useEffect(() => () => { clearTimeout(markTimer.current); clearTimeout(draftTimer.current); }, []);
  // The step, asked for once a second while the first queue loads: @req FR:reactor/board-page/state.loading.step.poll
  const loading = state.phase === 'loading' || !psReady;
  useEffect(() => {
    if (!host.status) return;
    let live = true;
    const poll = () => { host.status!().then((s) => { if (live) setStatus(s); }).catch(() => undefined); };
    poll();
    if (!loading) return () => { live = false; };
    const t = setInterval(poll, 1000);
    return () => { live = false; clearInterval(t); };
  }, [host, loading]);

  /** Saves what the owner changed, at once. @req FR:reactor/board-page/keep.save */
  const patch = useCallback((p: Partial<PageState>) => {
    clearTimeout(draftTimer.current);
    psRef.current = { ...psRef.current, ...p };
    setPs(psRef.current);
    host.state?.(psRef.current).catch(() => undefined);
  }, [host]);
  const savePane = useCallback((pane: NonNullable<PageState['pane']>) => patch({ pane }), [patch]);

  // The first load writes the open and closed groups, so a later change of the defaults never flips one: @req FR:reactor/board-page/keep.defaults.write
  useEffect(() => {
    if (!host.state || !psReady || !list || wroteDefaults.current) return;
    wroteDefaults.current = true;
    if (Object.keys(psRef.current.open ?? {}).length === 0) patch({ open: Object.fromEntries([...GROUP_ORDER, ...PARENT_ORDER].map((g) => [g, DEFAULT_OPEN.includes(g)])) });
  }, [host, psReady, list, patch]);

  const needsMe = !!ps.act;
  const railOn = (rail.shown || rail.over) && !!list && list.rows.length > 0;
  const rowsNow = marked.rows;
  const sel: Sel = { repos: ps.repos ?? [], milestones: ps.milestones ?? [], search };
  const shown = visible(rowsNow, sel);
  // A group with no row after the filters drops out of this list. Its saved open state and order stay in the page state, so it returns as it was:
  // @req FR:reactor/board-page/open.groups.filtered.kinds
  // @req FR:reactor/board-page/open.groups.filtered.keep
  // @req FR:reactor/board-page/open.groups.filtered.back
  const groups = groupRows(shown, needsMe);
  const layout = ps.layout ?? 'layered';
  const nextRow = groups[0]?.rows[0];
  const pane = usePane({ host, saved: ps.pane ?? {}, save: savePane, ready: !loading, rows: rowsNow, next: nextRow, hidden: settingsOpen, reserve: rail.shown && railOn ? rail.width : 0, onSites: openSettings });

  /**
   * Runs every saved action; a 409 with keys opens the gate. The pane reloads when it shows a PR that the run changed.
   * @req FR:reactor/board-page/act.run.confirm
   * @req FR:reactor/board-page/read.run
   */
  const run = async (confirm?: string[]) => {
    setRunNote('');
    const shownKey = pane.active;
    const before = rowsNow.find((r) => rowKey(r) === shownKey)?.detail?.updatedAt;
    setRunning(true);
    try { await host.act(confirm ? { type: 'run', confirm } : { type: 'run' }); setGate(null); }
    catch (e) {
      const pending = (e as { pending?: unknown }).pending;
      if (Array.isArray(pending) && pending.length) {
        const keys = pending.map(String);
        // A native sheet keeps the pane in view; without one the page shows its own dialog.
        if (host.confirm) { setRunning(false); if (await host.confirm({ message: S.runDialog, detail: t('runConfirm', { keys: keys.join(', ') }), confirm: S.runGo, cancel: S.runCancel })) await run(keys); return; }
        setGate(keys);
      } else setRunNote(e instanceof Error ? e.message : String(e));
    }
    setRunning(false);
    const next = await load();
    const after = next?.rows.find((r) => rowKey(r) === shownKey)?.detail?.updatedAt;
    if (shownKey && after !== before) pane.reload();
  };

  /** A plain click loads the PR; the page keeps the number so a later update shows. @req FR:reactor/board-page/read.viewed.keep */
  const open: Open = (url, o) => {
    pane.openUrl(url, o);
    const row = !o?.external && rowsNow.find((r) => r.url === url);
    if (row) patch({ viewed: { ...ps.viewed, [rowKey(row)]: row.detail?.updatedAt ?? list!.at } });
  };

  const focus = (host.focusRepos?.() ?? []).map((f) => f.toLowerCase());
  const isFocus = (repo: string) => focus.includes(repo.toLowerCase()) || focus.includes(baseName(repo).toLowerCase());
  const release = (host.releaseRepos?.() ?? []).map((f) => f.toLowerCase());
  const isRelease = (repo: string) => release.includes(repo.toLowerCase());
  const drafts = ps.drafts ?? {};

  /**
 * The rows in view: those of open groups, in order.
 * @req FR:reactor/board-page/keys.rows.closed
 */
  const view = groups.flatMap((g) => (rowsShown(ps.open ?? {}, g.id, layout) ? g.rows.map((r) => ({ row: r, group: g.id, key: rowKey(r) })) : []));
  const savedFor = (key: string, _row: QueueRow): SavedFor => ({ action: saved.actions[key], comment: saved.comments[key], error: saved.errors[key] });
  const tabKey = view.some((v) => v.key === focusKey) ? focusKey : view[0]?.key ?? null;

/**
 * @req FR:reactor/board-page/act.mark.text
 * @req FR:reactor/board-page/act.mark.live
 */
  const flash = (m: Mark) => { clearTimeout(markTimer.current); setMark(m); markTimer.current = setTimeout(() => setMark(null), 5000); };
/**
 * @req FR:reactor/board-page/act.comment.draft.drop
 */
  const setDraft = (key: string, text: string | undefined, keep = false) => {
    const { [key]: _gone, ...rest } = drafts;
    const next = text === undefined ? rest : { ...rest, [key]: text };
    if (!keep) { patch({ drafts: next }); return; }
    // Each keystroke shows at once and saves within 400 ms: @req FR:reactor/board-page/act.comment.draft
    psRef.current = { ...psRef.current, drafts: next };
    setPs(psRef.current);
    clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(() => { host.state?.(psRef.current).catch(() => undefined); }, 400);
  };
  const setComment = (key: string, text: string | null, row?: QueueRow) => {
    const prev = saved.comments[key]?.text;
    setSaved((s) => { const { [key]: _gone, ...rest } = s.comments; return { ...s, comments: text ? { ...rest, [key]: { text, at: new Date().toISOString() } } : rest }; });
    setDraft(key, undefined);
    host.setComment?.(key, text).catch(() => undefined);
    if (text && row) flash({ text: t('markLine', { icon: '💬', action: S.act_comment.replace('…', ''), repo: repoName(row.repo), n: row.number, until: '' }), key, comment: prev, action: saved.actions[key]?.kind });
  };
  const setAction = (key: string, kind: ActionKind | null, row?: QueueRow) => {
    const prev = saved.actions[key]?.kind;
    setSaved((s) => { const { [key]: _gone, ...rest } = s.actions; const { [key]: _err, ...errs } = s.errors; return { ...s, actions: kind ? { ...rest, [key]: { kind, at: new Date().toISOString() } } : rest, errors: errs }; });
    host.setAction?.(key, kind ? { kind } : null).catch(() => undefined);
    if (kind && row) flash({ text: t('markLine', { icon: ACTION_ICON[kind], action: actionName(kind), repo: repoName(row.repo), n: row.number, until: kind === 'snooze' ? S.markUntil : '' }), key, action: prev, comment: saved.comments[key]?.text });
  };
  /**
   * An action and a comment share one PR: picking one keeps the other.
   * @req FR:reactor/board-page/act.select
   * @req FR:reactor/board-page/act.comment
   * @req FR:reactor/board-page/act.comment.coexist
   * @req FR:reactor/board-page/act.mark
   */
  const pick = (row: QueueRow, v: ActionKind | 'comment' | '') => {
    const key = rowKey(row);
    if (v === 'comment') { setCommentFocus(key); setDraft(key, drafts[key] ?? saved.comments[key]?.text ?? ''); return; }
    setAction(key, v || null, row);
  };
  /** Restores the action and comment the PR had before the mark. @req FR:reactor/board-page/act.mark.undo */
  const undo = () => {
    if (!mark) return;
    clearTimeout(markTimer.current);
    setAction(mark.key, mark.action ?? null);
    setComment(mark.key, mark.comment ?? null);
    setMark(null);
  };

  // Focus the page owes after a render: @req FR:reactor/board-page/keys.group.open
  useLayoutEffect(() => {
    const o = owe.current;
    if (!o) return;
    const el = rowEl(o.key);
    if (!el) return;
    owe.current = null;
    if (o.comment) el.querySelector<HTMLElement>('textarea')?.focus(); else { el.focus(); el.scrollIntoView?.({ block: 'nearest' }); }
  });
  useEffect(() => {
    const seen = (e: FocusEvent) => { const li = (e.target as Element | null)?.closest?.('li.rx-row[data-key]') as HTMLElement | null; if (li) setFocusKey(li.dataset.key ?? null); };
    document.addEventListener('focusin', seen);
    return () => document.removeEventListener('focusin', seen);
  }, []);

  // The menu commands of the shell, and Cmd+, or Ctrl+, for Settings: @req FR:reactor/board-page/keys.settings
  const cmd = useRef<(c: string) => void>(undefined);
  cmd.current = (c) => {
    if (c === 'settings') { if (settingsOpen) closeSettings(); else openSettings?.(); }
    else if (c === 'scope') document.querySelector<HTMLElement>('.rx-rail [data-tile]')?.focus();
    else if (c === 'shortcuts') setHelpOpen(true);
    else if (c === 'refresh') void host.act({ type: 'refresh' });
    else if (c === 'nav') rail.toggle();
    else if (c === 'nav-size') rail.resize();
  };
  useEffect(() => host.onCommand?.((c) => cmd.current?.(c)), [host]);
  useEffect(() => {
    const down = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'f') { e.preventDefault(); searchRef.current?.focus(); searchRef.current?.select(); return; }
      if ((e.metaKey || e.ctrlKey) && e.code === 'KeyB' && !e.shiftKey) { e.preventDefault(); if (e.altKey) rail.resize(); else rail.toggle(); return; }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key === ',' && openSettings) { e.preventDefault(); if (settingsOpen) closeSettings(); else openSettings(); } };
    document.addEventListener('keydown', down);
    return () => document.removeEventListener('keydown', down);
  });

  // The single keys: @req FR:reactor/board-page/keys.@keys
/**
 * @req FR:reactor/board-page/read.active.scroll
 */
  const chord = useRef(0);
  const keys = useRef<(e: KeyboardEvent) => void>(undefined);
  keys.current = (e) => {
    if (e.defaultPrevented || isTyping(e.target as Element)) return;
    const k = keyAction({ key: e.key, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey }, Date.now() - chord.current < 1500);
    chord.current = 0;
    if (!k) return;
    const target = e.target as Element;
    const here = target.closest('li.rx-row[data-key]') as HTMLElement | null;
    const onRowOrBody = target === document.body || target === here || target === document.documentElement;
    const cur = view.find((v) => v.key === (here ? here.dataset.key : (focusKey ?? undefined)));
    const stop = () => e.preventDefault();
    if (k.type === 'help') { stop(); setHelpOpen(true); return; }
    if (k.type === 'search') { stop(); searchRef.current?.focus(); return; }
    if (k.type === 'scope') { stop(); document.querySelector<HTMLElement>('.rx-rail [data-tile]')?.focus(); return; }
    if (k.type === 'chord') { chord.current = Date.now(); return; }
    if (k.type === 'move') {
      if (!view.length) return;
      stop();
      const i = cur ? view.indexOf(cur) : -1;
      const next = view[Math.max(0, Math.min(view.length - 1, i < 0 ? 0 : i + k.by))]!;
      const el = rowEl(next.key);
      el?.focus(); el?.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    if (k.type === 'group') {
      const id = (['approval', 'decision', 'review', 'live', 'autopilot-approved', 'autopilot'] as const)[k.n - 1]!;
      const g = groups.find((x) => x.id === id);
      if (!g) return;
      stop();
      const par = parentOf(id);
      if (!rowsShown(ps.open ?? {}, id, layout)) patch({ open: { ...ps.open, [id]: true, ...(par ? { [par]: true } : {}) } });
      owe.current = { key: rowKey(g.rows[0]!) };
      setFocusKey(rowKey(g.rows[0]!));
      return;
    }
    if (!cur || !onRowOrBody) return;
    const { row, key, group } = cur;
    const more = hasDetails(row.detail, group, savedFor(key, row));
    if (k.type === 'open') { stop(); open(row.url); }
    else if (k.type === 'external') { stop(); open(row.url, { external: true }); }
    else if (k.type === 'action' && host.setAction) { stop(); setMenuKey(key); }
    else if (k.type === 'comment' && host.setComment) { stop(); pick(row, 'comment'); }
    else if (more && (k.type === 'toggle' || k.type === 'expand' || k.type === 'collapse')) {
      stop();
      const on = k.type === 'toggle' ? !ps.details?.[key] : k.type === 'expand';
      patch({ details: { ...ps.details, [key]: on } });
    }
  };
  useEffect(() => {
    const down = (e: KeyboardEvent) => keys.current?.(e);
    document.addEventListener('keydown', down);
    return () => document.removeEventListener('keydown', down);
  }, []);

  const all = marked.rows;
  const snoozedAll = (list?.snoozed ?? 0) + marked.snoozed;
  /**
   * @req FR:reactor/board-page/open.groups.snoozed
   * @req FR:reactor/board-page/open.shown.total
   */
  const total = all.length + snoozedAll;
  /**
   * @req FR:reactor/board-page/open.shown.count
   * @req FR:reactor/board-page/open.none
   * @req FR:reactor/board-page/open.groups.none
   */
  const shownCount = groups.reduce((n, g) => n + g.rows.length, 0);
  const clearAll = () => { setSearch(''); patch({ act: false, repos: [], milestones: [] }); };
  const refresh = async () => { setRefreshing(true); try { await host.act({ type: 'refresh' }); } finally { setRefreshing(false); } };
  const ageMs = list ? now() - Date.parse(list.at) : 0;
  const at = list ? new Date(list.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  const tiles = list ? collectionTiles(rowsNow, sel, list.collections, list.firstRepos, icons) : [];
  const filtered = needsMe || sel.repos.length > 0 || sel.milestones.length > 0;

  /**
   * The top bar, then the rail and the body, in one frame with the pane. Every state keeps the bar, so the window stays draggable.
   * @req FR:reactor/board-page/look.native
   * @req FR:reactor/board-page/look.fill
   */
  const frame = (body: ReactNode, top: ReactNode, side?: ReactNode) => pane.wrap(
    <div className="rx-page" data-platform={platform}>
      <BoardColumn.Provider value={column}><div className="rx-bd">{body}</div></BoardColumn.Provider>
    </div>,
    setColumn, top, settingsOpen ? <SettingsView host={host} search={settingsSearch} onDone={closeSettings} layout={layout} onLayout={(l) => patch({ layout: l })} /> : undefined, side,
  );
  const bar = (extra: Partial<Parameters<typeof TopBar>[0]> = {}) => (
    <TopBar title={list ? scopeName(tiles, sel, needsMe, milestoneChips(rowsNow, sel)) : S.title} subtitle={list ? (loading ? undefined : shownText(shownCount, total, snoozedAll)) : undefined}
      filtered={filtered} onClear={clearAll} search={settingsOpen ? settingsSearch : search} onSearch={settingsOpen ? setSettingsSearch : setSearch} searchRef={searchRef}
      searchLabel={settingsOpen ? S.settingsSearchLabel : S.searchLabel} searchPlaceholder={settingsOpen ? S.settingsSearch : S.search}
      menu={openMenu} back={settingsOpen ? closeSettings : undefined}
      rail={list && list.rows.length > 0 ? { on: rail.fits ? rail.shown : rail.over, toggle: rail.toggle, narrow: !rail.fits } : undefined}
      refresh={list ? { onClick: () => void refresh(), busy: refreshing, tip: t('refreshTip', { age: ageText(ageMs), time: at }), stale: ageMs > STALE_MS ? t('staleAge', { age: ageText(ageMs) }) : undefined } : undefined}
      run={list ? { count: Object.keys(saved.actions).length, running, onClick: () => void run() } : undefined}
      pane={host.pane ? { on: pane.isOpen, toggle: pane.toggle } : undefined} {...extra} />
  );
  if (state.phase === 'error') return frame(<><ErrorNote message={state.message} onRetry={() => void load()} onSettings={openSettings} /><OwnNote status={status} onSettings={openSettings} /></>, bar());
  if (state.phase === 'loading' || !psReady) return frame(<LoadingNote status={status} onSettings={openSettings} />, bar());

/**
 * @req FR:reactor/board-page/act.run.report
 */
  const failed = Object.keys(saved.errors).length;

  const first = !!status.ownOnly && !(state.list.repos ?? []).length;

  const side = railOn ? <Rail disabled={settingsOpen} settingsOn={settingsOpen} lens={{ on: needsMe, count: needsCount(rowsNow, sel), onChange: (on) => patch({ act: on }) }} rows={all} sel={sel} pins={ps.pins ?? []} onPins={(pins, milestones) => patch({ pins, ...(milestones ? { milestones } : {}) })} collections={state.list.collections} firstRepos={state.list.firstRepos} icons={icons} wide={rail.wide} over={rail.over}
    onRepos={(repos) => patch({ repos })} onMilestones={(milestones) => patch({ milestones })} onSettings={openSettings ? (settingsOpen ? closeSettings : openSettings) : undefined} onOpenRepo={(repo) => open(PULLS(repo))} /> : undefined;

  /** One group section; `sub` draws it under its parent. @req FR:reactor/board-page/open.groups.layered */
  const group = (g: { id: GroupId; rows: QueueRow[] }, title?: string, sub?: boolean) => (
    <GroupSection key={g.id} id={g.id} title={title} sub={sub} count={g.rows.length} isOpen={isOpen(ps.open ?? {}, g.id)}
      onToggle={() => patch({ open: { ...ps.open, [g.id]: !isOpen(ps.open ?? {}, g.id) } })}>
      {g.rows.map((r) => {
          const key = rowKey(r);
          const v = ps.viewed?.[key];
          const upd = r.detail?.updatedAt;
          return (
            <BoardRow key={key} row={r} group={g.id} now={now()} open={open} active={pane.active === key} tabbable={key === tabKey} expanded={!!ps.details?.[key]}
              viewed={v ? (upd && Date.parse(upd) > Date.parse(v) ? 'updated' : 'viewed') : undefined}
              onToggle={() => patch({ details: { ...ps.details, [key]: !ps.details?.[key] } })}
              saved={savedFor(key, r)}
              select={host.setAction ? { kind: saved.actions[key]?.kind, focus: isFocus(r.repo), release: isRelease(r.repo), hasComment: saved.comments[key] !== undefined, open: menuKey === key, onOpen: (o) => setMenuKey(o ? key : null), onPick: (x) => pick(r, x) } : undefined}
              comment={host.setComment ? { draft: drafts[key], saved: saved.comments[key]?.text, focus: commentFocus === key, onDraft: (text) => setDraft(key, text, true), onSave: (text) => setComment(key, text.trim() || null, r), onClear: () => setComment(key, null), onCancel: () => setDraft(key, undefined) } : undefined} />
          );
        })}

    </GroupSection>
  );

  return frame(
    <>
      {state.list.limitedUntil && <LimitBanner until={state.list.limitedUntil} />}
      <Banners banners={banners} open={open} />
      <div className="rx-toast2" role="status">{mark && <span className="rx-markin">{mark.text} <Button size="small" appearance="transparent" onClick={undo}>{S.undo}</Button></span>}</div>
      {gate && <RunGate keys={gate} onGo={() => void run(gate)} onCancel={() => setGate(null)} />}
      {runNote && <div className="rx-note" role="alert">{runNote}</div>}
      {!gate && !runNote && failed > 0 && <div className="rx-banner" role="status"><MessageBar intent="warning"><MessageBarBody>{t('runFailed', { n: failed })}</MessageBarBody></MessageBar></div>}
      {all.length === 0 ? <><EmptyNote first={first} onRefresh={() => void host.act({ type: 'refresh' })} onSettings={openSettings} /><OwnNote status={status} onSettings={openSettings} /></> : (
        <>
          <div className="rx-groups">
            {groups.length === 0 && <NoMatch sel={sel} needsMe={needsMe} onNeedsMe={(on) => patch({ act: on })} onRepos={(repos) => patch({ repos })} onMilestones={(milestones) => patch({ milestones })} onSearch={setSearch} onClear={clearAll} />}
            {layout === 'flat' ? groups.map((g) => group(g, flatTitle(g.id))) : layers(groups).map((l) => (l.parent
              ? (
                <GroupSection key={l.id} id={l.id} parent needs={l.needs} count={l.count} isOpen={isOpen(ps.open ?? {}, l.id)} onToggle={() => patch({ open: { ...ps.open, [l.id]: !isOpen(ps.open ?? {}, l.id) } })}>
                  {l.groups.map((g) => group(g, undefined, true))}
                </GroupSection>
              ) : group(l)))}
          </div>
        </>
      )}
      <QueueFooter list={state.list} />
      <CheatSheet open={helpOpen} platform={platform} settings={!!openSettings} onClose={() => { setHelpOpen(false); owe.current = tabKey ? { key: tabKey } : null; }} />
    </>,
    bar(), side,
  );
}
