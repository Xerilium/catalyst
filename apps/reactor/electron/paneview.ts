/**
 * The PR pane's browser view. The main process owns it; the page sets where it sits and what it shows.
 */
import { app, BrowserWindow, clipboard, dialog, Menu, nativeImage, shell, WebContentsView, session } from 'electron';
import type { PaneCommand, PaneEvent, PaneNotice, PaneState } from '@xerilium/catalyst-ui';
import { reactorLinkOf } from '@xerilium/catalyst-queue/prLink';
import { menuIconPng } from './menuicons';
import { contextMenuTemplate, paneMenuTemplate, paneShortcut, type PaneMenuCommand } from './panemenu';
import { allowedExternal } from './policy';
import { MAX_HOSTS, forwardedKey, PANE_PARTITION, missingNotice, noticeFor, paneNavAllowed, lockPermissions, requestAllowed, paneWebPrefs, paneWindowOpen, sameAddress, jumpsToReview, paneFactor, scaleBounds, serverAddress, serverNavAllowed, serverTarget, serverWindowOpen, signinUrl } from './pane';

const ZOOM_STEP = 0.5;
/** The Server tab's own session, apart from the GitHub pane and the board, kept for the run. */
const SERVER_PARTITION = 'persist:reactor-server';
/** Keys the page keeps for the pane: it gets them back, so one key map serves both. */

/**
 * Locks the pane's session down: no permission but the clipboard write of github.com, no download, and no insecure or off-site frame.
 * @req FR:reactor/app/pane.secure.permissions
 * @req FR:reactor/app/pane.secure.auth
 * @req FR:reactor/app/pane.secure.auth.keep
 * @req FR:reactor/app/pane.secure.sub
 */
function lockSession(extra: ReadonlySet<string>) {
  const ses = session.fromPartition(PANE_PARTITION);
  lockPermissions(ses);
  ses.on('will-download', (e) => e.preventDefault());
  ses.webRequest.onBeforeRequest((d, done) => done({ cancel: !requestAllowed(d.url, d.resourceType ?? '', d.webContentsId, extra) }));
  return ses;
}

/**
 * Makes the pane. It creates the view on the first load, so a closed pane costs nothing.
 * @req FR:reactor/app/pane.@view
 * @req FR:reactor/app/host.bridge.state
 * @req FR:reactor/app/pane.secure.isolation
 * @req FR:reactor/app/pane.secure.allow
 * @req FR:reactor/app/pane.secure.popup
 * @req FR:reactor/app/pane.secure.tools
 * @req FR:reactor/app/pane.session.clear
 * @req FR:reactor/app/pane.load
 * @req FR:reactor/app/pane.load.same
 * @req FR:reactor/app/pane.load.history
 * @req FR:reactor/app/host.bridge.pane
 * @req FR:reactor/app/pane.bounds
 * @req FR:reactor/app/pane.bounds.track
 * @req FR:reactor/app/pane.bounds.scale
 * @req FR:reactor/app/pane.toolbar.menu.native
 * @req FR:reactor/app/pane.notice.signin
 * @req FR:reactor/app/pane.notice.hidden
 * @req FR:reactor/app/pane.layer
 */
export function createPane(win: BrowserWindow, send: (e: PaneEvent) => void, log?: (event: string, fields?: Record<string, unknown>) => void) {
  // The sign-in hosts the owner confirmed. The page sends the kept ones again at launch.
  const extra = new Set<string>();
  let blocked = '';
  const ses = lockSession(extra);
  let view: WebContentsView | null = null;
  // The live-test server of the PR in the pane: its own view on the same spot, shown while the Server tab is active. @req FR:reactor/app/pane.server
  let serverView: WebContentsView | null = null;
  let serverOrigin = '';
  let tab: 'pr' | 'server' = 'pr';
  /** The view the page sees: the Server tab when it is active. */
  const shown = (): WebContentsView | null => (tab === 'server' && serverView ? serverView : view);
  let visible = false;
  // A dialog over the pane: the view is hidden and the page shows its snapshot. @req FR:reactor/app/pane.cover
  let covered = false;
  const apply = () => { view?.setVisible(visible && !covered && shown() === view); serverView?.setVisible(visible && !covered && shown() === serverView); };
  // The last good picture of the view, taken while the pane is idle, so a cover never waits on a capture. @req FR:reactor/app/pane.cover
  let snap: string | null = null;
  let snapBusy = false;
  const snapshot = () => {
    const v = shown();
    if (snapBusy || covered || !visible || !v || v.webContents.isLoading()) return;
    snapBusy = true;
    v.webContents.capturePage().then((img) => { if (!covered && !(img.isEmpty?.() ?? false)) snap = img.toDataURL(); }, () => undefined).finally(() => { snapBusy = false; });
  };
  const snapTimer = setInterval(snapshot, 3000);
  (snapTimer as { unref?: () => void }).unref?.();
  let snapSoon: ReturnType<typeof setTimeout> | undefined;
  const snapAfterLoad = () => { clearTimeout(snapSoon); snapSoon = setTimeout(snapshot, 400); };
  /** Hides the view first and shows the last snapshot, so the view never paints above a menu while a capture runs. */
  const cover = (on: boolean, reason?: string) => {
    // Every decision is logged, so a miss shows in reactor.log: the page asked, and what the shell did.
    log?.('pane.cover.cmd', { on, reason, covered, visible, hasView: !!shown() });
    if (on === covered) return;
    if (!on) {
      covered = false;
      apply();
      log?.('pane.cover', { on: false, reason });
      // The page drops the snapshot a moment after the view is back, so nothing flashes.
      setTimeout(() => { if (!covered && !win.isDestroyed()) send({ type: 'cover', image: null }); }, 60);
      return;
    }
    // The cover is remembered even while the view does not exist or is hidden, so a view that shows later stays hidden until the page lifts the cover.
    covered = true;
    const v = shown();
    if (!v || !visible) { apply(); log?.('pane.cover.skip', { reason, hasView: !!v, visible, kept: true }); return; }
    const t0 = Date.now();
    // Ask for a fresh picture before the hide; the hide does not wait for it.
    const fresh = v.webContents.capturePage().then((img) => ((img.isEmpty?.() ?? false) ? null : img.toDataURL()), () => null);
    apply();
    if (snap) send({ type: 'cover', image: snap });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<null>((r) => { timer = setTimeout(() => r(null), 80); });
    void Promise.race([fresh, limit]).then((img) => {
      clearTimeout(timer);
      if (img) snap = img;
      if (covered && img) send({ type: 'cover', image: img });
      log?.('pane.cover', { on: true, reason, captureMs: Date.now() - t0, fresh: !!img, cached: !!snap, visibleAfter: !!(v as { getVisible?: () => boolean }).getVisible?.() });
    });
    // If the view shows while covered, hide it again.
    setTimeout(() => {
      if (!covered) return;
      const showing = (v as { getVisible?: () => boolean }).getVisible?.();
      if (showing !== false) { apply(); log?.('pane.cover.watchdog', { reason, showing }); }
    }, 150);
  };
  const closeServer = () => { if (serverView) { win.contentView.removeChildView(serverView); (serverView.webContents as { close?: () => void }).close?.(); serverView = null; serverOrigin = ''; } tab = 'pr'; apply(); };
  let notice: PaneNotice | undefined;
  // The zoom of each tab, kept apart; a new PR resets both. @req FR:reactor/app/pane.zoom
  const zooms = { pr: 0, server: 0 };
  const zoomTab = (c: 'in' | 'out' | 'reset', which: 'pr' | 'server' = tab) => {
    const v = which === 'server' ? serverView : view;
    zooms[which] = c === 'reset' ? 0 : Math.max(-3, Math.min(5, zooms[which] + (c === 'in' ? ZOOM_STEP : -ZOOM_STEP)));
    v?.webContents.setZoomLevel(zooms[which]);
    if (c === 'reset') pinch(v);
  };
  /** Turns on pinch zoom, which is visual and starts at 1; toggling the limits puts it back at 1. */
  const pinch = (v: WebContentsView | null, reset = false) => { if (!v) return; if (reset) v.webContents.setVisualZoomLevelLimits(1, 1); v.webContents.setVisualZoomLevelLimits(1, 3); };
  const gesture = (v: WebContentsView, which: 'pr' | 'server') => v.webContents.on('zoom-changed', (_e, dir) => zoomTab(dir === 'in' ? 'in' : 'out', which));
  // The page's last rectangle, in CSS pixels, so a window change can place the view again.
  let last: { x: number; y: number; width: number; height: number } | null = null;
  // The CSS width of the page when it sent the rectangle. @req FR:reactor/app/pane.bounds.factor
  let lastWidth: number | undefined;
  const factor = () => paneFactor(win.getContentSize()[0] ?? 0, lastWidth, win.webContents.getZoomFactor());
  // The PR address the owner left to sign in, so the pane returns to it.
  let returnTo = '';
  const place = () => { if (last) for (const v of [view, serverView]) v?.setBounds(scaleBounds(last, factor())); };
  // A zoom by gesture places the view again at once. @req FR:reactor/app/pane.bounds.zoom
  win.webContents.on('zoom-changed', place);
  for (const ev of ['resize', 'enter-full-screen', 'leave-full-screen', 'maximize', 'unmaximize'] as const) win.on(ev as 'resize', place);

  // The load phase of each page, set when a load begins and ended by the page's own events. @req FR:reactor/app/pane.state.load
  const phase = new Map<unknown, 'loading' | 'loaded' | 'failed'>();
  const nav = (wc: { loadURL(u: string): Promise<void> }, url: string) => { phase.set(wc, 'loading'); if (view && !win.isDestroyed()) send({ type: 'state', state: state() }); return wc.loadURL(url); };
  const track = (wc: { on(ev: string, fn: (...a: never[]) => void): unknown }) => {
    wc.on('did-start-loading', () => { phase.set(wc, 'loading'); });
    wc.on('did-finish-load', () => { phase.set(wc, 'loaded'); emit(); snapAfterLoad(); });
    // A frame or an in-page load starts the spinner and never finishes the main frame, so its stop ends the phase too.
    wc.on('did-stop-loading', () => { if (phase.get(wc) !== 'loading') return; phase.set(wc, 'loaded'); emit(); snapAfterLoad(); });
    // Error -3 is a load the page cancelled.
    wc.on('did-fail-load', ((_e: unknown, code: number, _d: unknown, _u: unknown, main: boolean) => { if (main && code !== -3) { phase.set(wc, 'failed'); emit(); } }) as never);
  };
  const state = (): PaneState => {
    const wc = shown()!.webContents;
    return { ...(serverView ? { tabs: { active: tab, server: serverOrigin }, serverUrl: serverView.webContents.getURL() } : {}), prUrl: view!.webContents.getURL(), url: wc.getURL(), title: wc.getTitle(), loading: wc.isLoading(), load: phase.get(wc) ?? 'loaded', canBack: wc.navigationHistory.canGoBack(), canForward: wc.navigationHistory.canGoForward(), ...(notice ? { notice } : {}) };
  };
  const emit = () => { if (view && !win.isDestroyed()) send({ type: 'state', state: state() }); };

  /** The Server tab: a view with no sign-in and no GitHub, held to the origin of its server. @req FR:reactor/app/pane.server */
  function openServer(url: string) {
    const origin = new URL(url).origin;
    if (serverView && serverOrigin !== origin) closeServer();
    if (!serverView) {
      serverView = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: SERVER_PARTITION } });
      serverOrigin = origin;
      serverView.setVisible(false);
      pinch(serverView);
      gesture(serverView, 'server');
      win.contentView.addChildView(serverView);
      const wc = serverView.webContents;
      track(wc);
      const guard = (e: { preventDefault(): void }, to: string) => { if (!serverNavAllowed(to, origin)) e.preventDefault(); };
      wc.on('will-navigate', (d) => guard(d, d.url));
      wc.on('will-redirect', (d) => guard(d, d.url));
      wc.on('will-frame-navigate', (d) => guard(d, d.url));
      // A sign-in popup is a child window in the same session, so the app that opened it gets the answer. @req FR:reactor/app/pane.server.auth
      wc.setWindowOpenHandler(({ url: to }) => (serverWindowOpen(to, origin) === 'child' ? { action: 'allow', overrideBrowserWindowOptions: { parent: win, width: 520, height: 720, autoHideMenuBar: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: SERVER_PARTITION } } } : { action: 'deny' }));
      wc.on('did-create-window', (child) => {
        const g = (e: { preventDefault(): void }, to: string) => { if (!serverNavAllowed(to, origin) && to !== 'about:blank') e.preventDefault(); };
        child.webContents.on('will-navigate', (d) => g(d, d.url));
        child.webContents.on('will-redirect', (d) => g(d, d.url));
        child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      });
      for (const ev of ['did-start-loading', 'did-stop-loading', 'did-navigate', 'did-navigate-in-page', 'page-title-updated'] as const) wc.on(ev as 'did-stop-loading', emit);
      place();
    }
    tab = 'server';
    void nav(serverView.webContents, url).catch(() => undefined);
    apply();
    emit();
  }

  function ensure(): WebContentsView {
    if (view) return view;
    view = new WebContentsView({ webPreferences: { ...paneWebPrefs } });
    view.setVisible(false);
    pinch(view);
    gesture(view, 'pr');
    win.contentView.addChildView(view);
    const wc = view.webContents;
    track(wc);
    const guard = (e: { preventDefault(): void }, url: string) => {
      if (paneNavAllowed(url, extra)) return;
      e.preventDefault();
      blocked = url;
      let host = '';
      try { host = new URL(url).host; } catch { /* not an address */ }
      notice = { kind: 'blocked', host: host || url.slice(0, 40) };
      emit();
    };
    wc.on('will-navigate', (d) => guard(d, d.url));
    wc.on('will-redirect', (d) => guard(d, d.url));
    wc.on('will-frame-navigate', (d) => guard(d, d.url));
    wc.setWindowOpenHandler(({ url }) => { if (paneWindowOpen(url, extra) === 'pane') void nav(wc, url); return { action: 'deny' }; });
    // A later load on the sign-in page keeps its notice.
    wc.on('did-start-loading', () => { notice = noticeFor(wc.getURL()); emit(); });
    wc.on('did-navigate', (_e, url, code) => {
      notice = noticeFor(wc.getURL()) ?? notice;
      // A 404 on a PR address is a sign-in problem unless GitHub knows the owner.
      if (code === 404) {
        void ses.cookies.get({ url: 'https://github.com', name: 'logged_in' }).then((c) => {
          notice = missingNotice(url, code, c.some((x) => x.value === 'yes')) ?? notice;
          if (notice && (notice.kind === 'signin' && notice.missing)) returnTo = url;
          emit();
        }).catch(() => undefined);
      } else if (returnTo && url === returnTo) {
        returnTo = '';
      } else if (returnTo && url !== returnTo && /^https:\/\/github\.com\/(?!login|session)/.test(url) && !noticeFor(url)) {
        // Sign-in finished and GitHub left the login pages: go back to the PR.
        const to = returnTo;
        returnTo = '';
        void nav(wc, to).catch(() => undefined);
        return;
      }
      emit();
    });
    for (const ev of ['did-stop-loading', 'did-navigate-in-page', 'page-title-updated'] as const) wc.on(ev as 'did-stop-loading', emit);
    // Error -3 is a load the page cancelled.
    wc.on('did-fail-load', (_e, code, _d, _u, main) => { if (main && code !== -3) { notice = { kind: 'error' }; emit(); } });
    wc.on('context-menu', () => {
      Menu.buildFromTemplate(contextMenuTemplate({ canBack: wc.navigationHistory.canGoBack(), canForward: wc.navigationHistory.canGoForward(), run: exec, pr: !!reactorLinkOf(wc.getURL()) })).popup({ window: win });
    });
    if (app.isPackaged) wc.on('devtools-opened', () => wc.closeDevTools());
    wc.on('before-input-event', (e, i) => {
      const short = i.type === 'keyDown' ? paneShortcut(i, process.platform === 'darwin') : null;
      if (short) { e.preventDefault(); exec(short); return; }
      if (i.type !== 'keyDown' || !forwardedKey(i)) return;
      e.preventDefault();
      send({ type: 'key', key: i.key, meta: i.meta, ctrl: i.control, shift: i.shift, alt: i.alt } as PaneEvent);
    });
    return view;
  }

  /** One command of the pane menus. @req FR:reactor/app/pane.toolbar.menu */
  function exec(c: PaneMenuCommand) {
    if (!view) return;
    // Each action is of the tab shown: the PR address on the PR tab, the server address on the Server tab. @req FR:reactor/app/pane.tab.actions
    const wc = shown()!.webContents;
    switch (c) {
      case 'copy': clipboard.writeText(wc.getURL()); break;
      // @req FR:reactor/app/link.copy
      case 'copy-reactor': { const link = reactorLinkOf(wc.getURL()); if (link) clipboard.writeText(link); break; }
      case 'browser': if (allowedExternal(wc.getURL()) || (tab === 'server' && serverAddress(wc.getURL()))) void shell.openExternal(wc.getURL()); break;
      case 'find': if (!win.isDestroyed()) send({ type: 'find' }); break;
      case 'zoom-in': zoomTab('in'); break;
      case 'zoom-out': zoomTab('out'); break;
      case 'zoom-reset': zoomTab('reset'); pinch(shown(), true); break;
      case 'sites': if (!win.isDestroyed()) send({ type: 'sites' }); break;
      case 'back': wc.navigationHistory.goBack(); break;
      case 'forward': wc.navigationHistory.goForward(); break;
      case 'reload': notice = undefined; phase.set(wc, 'loading'); wc.reload(); break;
      case 'signout': void signOut(); break;
    }
  }
  /** Asks in a native sheet, then clears the sign-in. @req FR:reactor/app/pane.session.clear */
  async function signOut() {
    const { response } = await dialog.showMessageBox(win, { type: 'warning', message: 'Sign out of GitHub?', detail: 'Reactor forgets your GitHub sign-in and the sites you allowed. You sign in again to read private PRs.', buttons: ['Sign out', 'Cancel'], defaultId: 1, cancelId: 1 });
    if (response === 0) void api.run({ type: 'clear' });
  }
  /** The pane's three-dot menu, native so it paints over the view. @req FR:reactor/app/pane.toolbar.menu.native */
  function popup(x: number, y: number) {
    if (!view) return;
    const f = win.webContents.getZoomFactor();
    // Each item shows its icon. A template image takes the color of the menu on macOS. @req FR:reactor/app/pane.toolbar.menu
    const mac = process.platform === 'darwin';
    const items = paneMenuTemplate({ run: exec, pr: !!reactorLinkOf(shown()!.webContents.getURL()) }).map(({ glyph, ...i }) => {
      if (!glyph) return i;
      const icon = nativeImage.createFromBuffer(menuIconPng(glyph, 32, mac ? [0, 0, 0] : [90, 90, 90]), { scaleFactor: 2 });
      if (mac) icon.setTemplateImage(true);
      return { ...i, icon };
    });
    Menu.buildFromTemplate(items).popup({ window: win, x: Math.round(x * f), y: Math.round(y * f) });
  }

  const api = {
    /** Loads an address; one the pane already shows keeps its history. */
    load(url: string) {
      const v = ensure();
      // Another PR closes the Server tab of the one before. @req FR:reactor/app/pane.server
      if (serverView && !sameAddress(v.webContents.getURL(), url)) closeServer();
      // Another PR starts at actual size. @req FR:reactor/app/pane.zoom
      if (v.webContents.getURL() && !sameAddress(v.webContents.getURL(), url)) { zooms.pr = 0; zooms.server = 0; v.webContents.setZoomLevel(0); pinch(v, true); }
      if (tab === 'server') { tab = 'pr'; apply(); }
      if (sameAddress(v.webContents.getURL(), url) && !jumpsToReview(v.webContents.getURL(), url)) { emit(); return; }
      notice = undefined;
      void nav(v.webContents, url).catch(() => undefined);
    },
    /** Opens the live-test server beside its PR: the PR loads when it is not shown, and the Server tab shows the server. @req FR:reactor/app/pane.server */
    openServer(url: string, pr: string) {
      if (!serverAddress(url)) return;
      api.load(pr);
      openServer(url);
    },
    /** Runs one page command. */
    run(c: PaneCommand) {
      if (c.type === 'cover') { cover(c.on, c.reason); return; }
      if (c.type === 'bounds') {
        // A hide keeps the page, so the view comes back with its address, history, and scroll. @req FR:reactor/app/pane.layer
        if (!c.bounds) { last = null; visible = false; apply(); return; }
        ensure();
        last = c.bounds;
        lastWidth = c.viewport?.width;
        place();
        // One line when the sent rectangle changes: what the page sent, what Electron holds, and the layout facts. Diagnostic; remove with `diag`.
        if (log && c.diag) { const zoom = factor(); log('pane.bounds', { sent: c.bounds, applied: view?.getBounds(), zoom, content: win.getContentBounds(), ...c.diag }); }
        visible = true;
        apply();
        return;
      }
      if (c.type === 'allow') {
        if (extra.size < MAX_HOSTS) extra.add(c.host);
        // The blocked address loads once its host is allowed.
        try { if (view && blocked && new URL(blocked).hostname === c.host) { const u = blocked; blocked = ''; notice = undefined; void nav(view.webContents, u).catch(() => undefined); } } catch { /* not an address */ }
        return;
      }
      if (!view) return;
      if (c.type === 'external') { exec('browser'); return; }
      if (c.type === 'copy') { exec('copy'); return; }
      if (c.type === 'go') {
        // The PR tab takes an address on GitHub or on an allowed host; the Server tab takes one on its origin. @req FR:reactor/app/pane.address.pr
        if (tab === 'pr') {
          let to: string | undefined;
          try { const u = new URL(c.url.trim(), view.webContents.getURL() || 'https://github.com/'); to = paneNavAllowed(u.href, extra) ? u.href : undefined; } catch { to = undefined; }
          if (to) { notice = undefined; void nav(view.webContents, to).catch(() => undefined); } else { notice = { kind: 'blocked', host: (c.url.match(/^[a-z]+:\/\/([^/]+)/i)?.[1] ?? c.url).slice(0, 40) }; emit(); }
          return;
        }
        if (!serverView) return;
        const to = serverTarget(c.url, serverOrigin);
        if (to) { notice = undefined; void nav(serverView.webContents, to).catch(() => undefined); } else { notice = { kind: 'blocked', host: (c.url.match(/^[a-z]+:\/\/([^/]+)/i)?.[1] ?? c.url).slice(0, 40) }; emit(); }
        return;
      }
      if (c.type === 'tab') { if (c.tab === 'server' && !serverView) return; tab = c.tab; apply(); emit(); return; }
      const wc = shown()!.webContents;
      if (c.type === 'menu') { popup(c.x, c.y); return; }
      switch (c.type) {
        case 'back': wc.navigationHistory.goBack(); break;
        case 'forward': wc.navigationHistory.goForward(); break;
        case 'reload': notice = undefined; phase.set(wc, 'loading'); wc.reload(); break;
        case 'signin': returnTo = wc.getURL(); notice = undefined; void nav(wc, signinUrl(returnTo)).catch(() => undefined); break;
        case 'stop': wc.stop(); break;
        case 'close': closeServer(); visible = false; apply(); emit(); break;
        case 'focus': wc.focus(); break;
        case 'zoom': zoomTab(c.value); if (c.value === 'reset') pinch(shown(), true); break;
        case 'find': if (c.text) wc.findInPage(c.text, { forward: c.forward ?? true }); else wc.stopFindInPage('clearSelection'); break;
        case 'clear': void Promise.all([ses.clearStorageData(), ses.clearCache()]).then(() => { notice = undefined; return nav(wc, 'https://github.com/login'); }).catch(() => undefined); break;
      }
    },
  };
  return api;
}
