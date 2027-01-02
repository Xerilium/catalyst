/**
 * The desktop shell (Reactor): starts the local host, opens one window on it, and loads PR links in the pane beside the board.
 */
import { randomBytes } from 'node:crypto';
import { createAwake } from './awake';
import { failedPage, loadWithRetry, recoverRenderer } from './startup';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, powerMonitor, powerSaveBlocker, screen, session, shell, utilityProcess, webContents } from 'electron';
import { autoUpdater } from 'electron-updater';
import { flushLazy } from '../src/host/atomic';
import { buildHost } from './host-core';
import { guardNewerData } from './newer';
import { readPort, savePort } from './port';
import { FEED } from './release';
import { claimSchema } from '../src/host/userdir';
import { inProcessLink, isolatedLink, type HostLink } from './host-link';
import { refusal } from '../src/host/webread';
import { createRestart, shouldOffer, updateSkip } from './update';
import { allowedAgent, allowedNavigation, badgeOf, allowedPermission, trustedSender, windowPrefs } from './policy';
import { openRoute, parsePaneCommand } from './pane';
import { createPane } from './paneview';
import { claimScheme, createLinkGate, linkInArgv } from './link';
import { createPageReader } from './webread';
import { CATALYST_VERSION } from '../src/version';
import { aboutOptions, HELP_LINKS, menuTemplate, OVERLAY_HEIGHT, overlayColors, parseCommand, windowOptions, type ShellCommand } from './chrome';
import { confirmOptions, parseTheme } from './bridge';
import { parseWindowState, placeWindow, type WindowState } from './windowstate';
import { createLog } from '../src/host/log';
import { guardProcess } from '../src/host/process-guard';
import { TYPING_SCRIPT, isOwnerInput, quitAsk, quitGuard } from './quit';
import { AWAKE_CHECK_MS, WINDOW_SAVE_MS } from '../src/host/limits';

// An unpackaged run names itself Electron; the menu and About panel must read Reactor. Runs before the menu builds. @req FR:reactor/app/host.name.dev
app.setName('Reactor');

/** The Reactor icon, copied next to the main bundle at build. @req FR:reactor/app/host.icon */
const ICON = join(__dirname, 'icon.png');

/** Origin of the one window; the bridge answers only to pages from it. */
let trusted = '';
let pane: ReturnType<typeof createPane> | null = null;
let board: BrowserWindow | null = null;
/** @req FR:reactor/app/native.paths */
const preload = () => join(__dirname, 'preload.cjs');

/**
 * The window opens no new window of its own.
 * @req FR:reactor/app/host.navigate.popup
 */
function denyNewWindows(win: BrowserWindow) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

/**
 * The window never leaves the host's own address, by navigation or redirect.
 * @req FR:reactor/app/host.navigate
 */
function pinToOrigin(win: BrowserWindow, origin: string) {
  const guard = (e: { preventDefault(): void }, url: string) => { if (!allowedNavigation(url, origin)) e.preventDefault(); };
  win.webContents.on('will-navigate', guard);
  win.webContents.on('will-redirect', guard);
}

/**
 * The page title ends in `(n)`; that one number becomes the dock badge.
 * @req FR:reactor/app/host.badge
 */
function badgeFromTitle(win: BrowserWindow) {
  win.on('page-title-updated', (_e, title) => { app.setBadgeCount(badgeOf(title)); });
}

/**
 * A second launch focuses the one window.
 * @req FR:reactor/app/host.single
 * @req FR:reactor/app/host.config
 */
function focusExistingWindow() {
  const w = board;
  if (w && !w.isDestroyed()) { if (w.isMinimized()) w.restore(); w.focus(); }
}

/** Holds a link until the board listens. */
const links = createLinkGate({
  send: (l) => { if (board && !board.isDestroyed()) board.webContents.send('reactor:link', l); },
  log: (event, fields) => linkLog(event, fields),
});
/** The host log, once it exists. */
let linkLog: (event: string, fields: Record<string, unknown>) => void = () => undefined;

/**
 * Takes one link from outside; a good one brings the window to the front.
 * @req FR:reactor/app/link.front
 * @req FR:reactor/app/link.safe
 */
function openLink(url: unknown) {
  if (!links.receive(url) || !board || board.isDestroyed()) return;
  if (board.isMinimized()) board.restore();
  board.show();
  board.focus();
  app.focus({ steal: true });
}

/**
 * Checks for a newer release. Asks before it downloads, and again before it restarts.
 * @req FR:reactor/app/install.update
 * @req FR:reactor/app/install.update.feed
 */
function offerUpdates(win: BrowserWindow, log: (event: string, fields: Record<string, unknown>) => void) {
  // A skipped check says why in the log, never silently. @req FR:reactor/app/install.update.feed
  const skip = updateSkip(app.isPackaged, process.env);
  if (skip) { log('update.skip', { reason: skip }); return; }
  autoUpdater.autoDownload = false;
  autoUpdater.on('update-available', async (info) => {
    if (!shouldOffer(app.getVersion(), info.version)) return;
    const { response } = await dialog.showMessageBox(win, { type: 'info', message: `Reactor ${info.version} is available.`, detail: 'Download it now? Reactor offers to restart when it is ready.', buttons: ['Download', 'Later'], defaultId: 0, cancelId: 1 });
    if (response === 0) void autoUpdater.downloadUpdate().catch(console.error);
  });
  autoUpdater.on('update-downloaded', async () => {
    const { response } = await dialog.showMessageBox(win, { type: 'info', message: 'The update is ready.', buttons: ['Restart now', 'Later'], defaultId: 0, cancelId: 1 });
    if (response === 0) restart.now();
  });
  autoUpdater.on('error', (e) => console.error('update check failed', e));
  void autoUpdater.checkForUpdates().catch(console.error);
}

// @req FR:reactor/app/install.update.restart
const restart = createRestart({ quit: () => app.quit(), install: () => autoUpdater.quitAndInstall() });

/** True once the app really quits: only then may the window close. */
let windowMayClose = false;
/** When the owner last pressed a key in a window of this app; 0 before any. */
let lastInputAt = 0;
app.on('web-contents-created', (_e, wc) => { wc.on('input-event', (_ev, input) => { if (isOwnerInput(String(input.type))) lastInputAt = Date.now(); }); });

/** The file that keeps the window's place. */
const stateFilePath = () => join(app.getPath('userData'), 'window.json');
const readState = (): WindowState | null => { try { return parseWindowState(readFileSync(stateFilePath(), 'utf8')); } catch { return null; } };

/**
 * Saves the window's bounds and maximized state as the owner changes them, and on close.
 * @req FR:reactor/app/native.window
 */
function keepState(win: BrowserWindow) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    if (win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
    const b = win.getNormalBounds();
    try { writeFileSync(stateFilePath(), JSON.stringify({ ...b, maximized: win.isMaximized() })); } catch { /* the place is not kept this time */ }
  };
  const later = () => { clearTimeout(timer); timer = setTimeout(save, WINDOW_SAVE_MS); };
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize'] as const) win.on(ev as 'resize', later);
  win.on('close', () => { clearTimeout(timer); save(); });
}

/** The host is in this process, or with `REACTOR_HOST=isolated` in its own process, so a stall of the host never freezes the window. @req FR:reactor/app/host.isolated */
async function openHost(port: number | undefined): Promise<{ link: HostLink; log: ReturnType<typeof createLog> }> {
  const secret = randomBytes(32).toString('hex');
  if (process.env.REACTOR_HOST === 'isolated') {
    const log = createLog();
    guardProcess(process, (e, f) => log.write(e, f));
    const reader = createPageReader();
    const link = await isolatedLink({
      secret, ...(port ? { port } : {}), log: (e, f) => log.write(e, f),
      spawn: () => {
        const p = utilityProcess.fork(join(__dirname, 'host-process.cjs'), [], { serviceName: 'Reactor background', stdio: 'pipe' });
        p.stderr?.on('data', (b: Buffer) => log.write('host.stderr', { text: String(b).slice(0, 2000) }));
        return { port: { postMessage: (m) => p.postMessage(m), onMessage: (fn) => { p.on('message', fn); } }, onExit: (fn) => { p.on('exit', fn); }, kill: () => { p.kill(); } };
      },
      metrics: () => { const metrics = app.getAppMetrics(); const kinds: Record<number, 'board' | 'pane'> = {}; for (const m of metrics) { const k = kindOf(m.pid); if (k) kinds[m.pid] = k; } return { metrics, kinds }; },
      readPage: async (url, hosts) => reader(url, (to) => !refusal(to, hosts)),
      restart: () => { app.relaunch(); app.quit(); },
      restarted: () => log.write('host.restarted.notice', { text: 'Reactor restarted its background work' }),
      gone: () => { void dialog.showMessageBox({ type: 'error', message: 'Part of Reactor stopped.', detail: 'Running sessions keep working. Quit Reactor, then open it again.' }); },
    });
    return { link, log };
  }
  const core = await buildHost({ appDir: __dirname, secret, ...(port ? { port } : {}), metrics: () => app.getAppMetrics(), kindOf, readPage: createPageReader(), restart: () => { app.relaunch(); app.quit(); }, focused: () => BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.isFocused()) });
  return { link: inProcessLink(core), log: core.log };
}

/** The parts of Reactor by process: the board window is the main web contents of a window; any other is the PR browser. @req FR:reactor/sweep-driver/memory */
const kindOf = (pid: number): 'board' | 'pane' | undefined => { const wc = webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getOSProcessId() === pid); return !wc ? undefined : BrowserWindow.getAllWindows().some((w) => w.webContents === wc) ? 'board' : 'pane'; };

/**
 * Starts the host and opens the one window on it.
 * @req FR:reactor/app/host.window
 */
async function open() {
  // Before anything writes to the data. @req FR:reactor/release/keep.newer
  const start = await guardNewerData({
    // The owner hears of a damaged file and where the copy is. @req FR:reactor/release/keep.version.damaged
    claim: () => claimSchema({ app: CATALYST_VERSION, damaged: (copy) => { void dialog.showMessageBox({ type: 'warning', message: 'Reactor could not read its version file.', detail: `It kept a copy at ${copy} and started a new file.` }); } }),
    ask: (o) => dialog.showMessageBox(o),
    open: () => shell.openExternal(`https://github.com/${FEED.owner}/${FEED.repo}/releases`),
  });
  if (!start) { windowMayClose = true; app.quit(); return; }
  // The port of the last start keeps the address of the page. @req FR:reactor/app/host.port
  const portFile = join(app.getPath('userData'), 'port.json');
  const { link, log } = await openHost(readPort(portFile));
  const origin = link.origin;
  savePort(portFile, origin);
  trusted = origin;
  // @req FR:reactor/app/host.isolation.permission
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done, details) => done(allowedPermission(permission, details.requestingUrl, origin)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission, requestingOrigin) => allowedPermission(permission, requestingOrigin, origin));
  app.setAboutPanelOptions(aboutOptions(CATALYST_VERSION, ICON));
  // A plain `electron .` run shows the Electron icon in the Dock; show the Reactor icon. @req FR:reactor/app/host.icon
  if (!app.isPackaged) app.dock?.setIcon(nativeImage.createFromPath(ICON));
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate({ platform: process.platform, packaged: app.isPackaged, run: runCommand }) as Electron.MenuItemConstructorOptions[]));
  const saved = placeWindow(readState(), screen.getAllDisplays().map((d) => d.workArea));
  const win = new BrowserWindow({ ...windowOptions(process.platform, nativeTheme.shouldUseDarkColors), ...(process.platform === 'darwin' ? {} : { icon: ICON }), width: saved.width, height: saved.height, ...(saved.x !== undefined && saved.y !== undefined ? { x: saved.x, y: saved.y } : {}), webPreferences: windowPrefs(preload()) });
  if (saved.maximized) win.maximize();
  keepState(win);
  board = win;
  linkLog = (e, f) => log.write(e, f);
  // A page that loads again is not ready until it listens. @req FR:reactor/app/link.wait
  win.webContents.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument) links.reset(); });
  win.webContents.on('render-process-gone', () => links.reset());
  denyNewWindows(win);
  pinToOrigin(win, origin);
  badgeFromTitle(win);
  followTheme();
  // The page moves its toggle when the traffic lights go: @req FR:reactor/app/native.titlebar.lights
  const tell = (on: boolean) => { if (!win.isDestroyed()) win.webContents.send('reactor:fullscreen', on); };
  win.on('enter-full-screen', () => tell(true));
  win.on('leave-full-screen', () => tell(false));
  win.on('closed', () => { board = null; });
  // The window never closes, hides, or minimizes on its own: a close is a quit, which the guard may hold, and the window stays. @req FR:reactor/sweep-driver/run.stop.quit.window
  win.on('close', (e) => { if (!windowMayClose) { e.preventDefault(); app.quit(); } });
  pane = createPane(win, (e) => { if (!win.isDestroyed()) win.webContents.send('reactor:pane', e); }, (e, f) => log.write(e, f));
  // A board page that dies comes back by itself. @req FR:reactor/app/host.window.recover
  const recover = recoverRenderer({
    hidePane: () => pane?.run({ type: 'bounds', bounds: null }),
    reload: () => { if (!win.isDestroyed()) win.webContents.reload(); },
    giveUp: () => { if (!win.isDestroyed()) void win.loadURL(failedPage(nativeTheme.shouldUseDarkColors, link.entry)).catch(() => undefined); },
    log: (e, f) => log.write(e, f),
  });
  win.webContents.on('render-process-gone', (_e, d) => recover(d));
  // The first address carries the secret of this launch once. @req FR:reactor/queue-feed/private.session.cookie
  // A plain starting page shows at once; a load that fails is tried again, never a blank window and never a quit. @req FR:reactor/app/host.window.start
  await loadWithRetry(win, link.entry, { dark: nativeTheme.shouldUseDarkColors, log: (e, f) => log.write(e, f) });
  offerUpdates(win, (e, f) => log.write(e, f));
  link.start();
  // The runs end before the app goes. @req FR:reactor/sweep-driver/run.stop.quit
  // A quit with local runs asks first; a cloud run goes on without the app. @req FR:reactor/sweep-driver/run.stop.quit.ask
  const active = () => link.activeRuns();
  const ask = async (n: number) => {
    const q = quitAsk(n);
    const opts = { type: 'warning' as const, message: q.message, detail: q.detail, buttons: [q.cancel, q.whenDone, q.confirm], defaultId: 1, cancelId: 0 };
    const { response } = board && !board.isDestroyed() ? await dialog.showMessageBox(board, opts) : await dialog.showMessageBox(opts);
    return response === 2 ? 'quit' as const : response === 1 ? 'when-done' as const : 'cancel' as const;
  };
  // The runs and the sweep that a quit when done waits for. @req FR:reactor/sweep-driver/run.stop.quit.done
  // The view is heavy to build, so a quit never builds it for one flag. @req FR:reactor/sweep-driver/run.stop.quit.report
  const busy = () => active() + (link.sweeping() ? 1 : 0);
  // After the runs, the app quits only when the owner is idle, and never with a field of unsent input. @req FR:reactor/sweep-driver/run.stop.quit.settle
  const guard = quitGuard({
    stop: () => link.stop(), close: () => link.close(), quit: () => restart.finish(), stayed: () => restart.stayed(), active, ask, busy, drain: (on) => link.drain(on),
    mark: (step) => log.write('app.quit', { step, at: Date.now() }),
    idleMs: () => Date.now() - lastInputAt,
    typing: () => (board && !board.isDestroyed() ? (board.webContents.executeJavaScript(TYPING_SCRIPT) as Promise<boolean>) : Promise.resolve(false)),
    announce: (s) => link.setQuit(s),
    // The state that waits in memory reaches the disk before the app goes, whatever the stop did. @req NFR:reactor/sweep-driver/perf.quit
    closing: () => { windowMayClose = true; flushLazy(); },
    status: (text) => { for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('reactor:quit-status', text); },
    // Typing before the choice never holds the quit. @req FR:reactor/sweep-driver/run.stop.quit.settle
    chosen: () => { lastInputAt = 0; },
  });
  link.onQuitAction((a) => guard.act(a));
  // @req FR:reactor/app/host.awake
  const awake = createAwake({ blocker: powerSaveBlocker, want: () => link.keepAwake(), log: (e) => log.write(e, {}) });
  setInterval(() => awake.update(), AWAKE_CHECK_MS).unref();
  // Catch up on GitHub after a sleep or when the owner comes back to the app. @req FR:reactor/github-connection/poll.catchup @req FR:reactor/github-connection/poll.catchup.focus
  powerMonitor.on('resume', () => link.catchUp('resume'));
  powerMonitor.on('unlock-screen', () => link.catchUp('unlock'));
  app.on('browser-window-focus', () => { link.catchUp('focus'); link.focus(true); });
  app.on('browser-window-blur', () => link.focus(BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.isFocused())));
  // The page shows the quit at once, before the guard asks the host. @req FR:reactor/sweep-driver/quit.local
  app.on('before-quit', () => { for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('reactor:quitting'); });
  app.on('before-quit', guard);
}

/**
 * The title bar overlay of the window follows the system light or dark appearance.
 * @req FR:reactor/app/native.theme
 * @req FR:reactor/app/native.titlebar.windows
 */
function followTheme() {
  nativeTheme.on('updated', () => {
    if (process.platform !== 'win32') return;
    const overlay = { ...overlayColors(nativeTheme.shouldUseDarkColors), height: OVERLAY_HEIGHT };
    if (board && !board.isDestroyed()) board.setTitleBarOverlay(overlay);
  });
}

/**
 * A menu item runs here. The shell handles `about` and `toggle-pane`; the page hears the rest, `settings` included: Settings shows in the board window.
 * @req FR:reactor/app/native.menu
 * @req FR:reactor/app/native.menu.settings
 * @req FR:reactor/board-page/settings.@page.keys
 */
function runCommand(command: ShellCommand) {
  if (command === 'about') return app.showAboutPanel();
  if (command in HELP_LINKS) return void shell.openExternal(HELP_LINKS[command as keyof typeof HELP_LINKS]);
  if (!board || board.isDestroyed()) return;
  if (command === 'toggle-pane') {
    // The page owns Cmd/Ctrl+\, so the menu replays that key to it.
    const modifiers: ('meta' | 'control')[] = [process.platform === 'darwin' ? 'meta' : 'control'];
    for (const type of ['keyDown', 'keyUp'] as const) board.webContents.sendInputEvent({ type, keyCode: '\\', modifiers });
    return;
  }
  const c = parseCommand(command);
  if (c) board.webContents.send('reactor:command', c);
}

/** True when the call comes from the board page. */
const fromPage = (e: { senderFrame?: { url: string } | null }) => trustedSender(e.senderFrame?.url ?? '', trusted);

/**
 * A GitHub address loads in the pane, or opens in the default browser when asked; a `claude://` address opens in its app.
 * @req FR:reactor/app/host.bridge.open
 * @req FR:reactor/app/host.bridge.external
 * @req FR:reactor/app/host.bridge.agent
 */
function handleOpen(e: Parameters<typeof fromPage>[0], url: unknown, options: unknown) {
  if (!fromPage(e)) return;
  // A live-test server opens beside its PR, as the Server tab or in the default browser. @req FR:reactor/app/pane.server
  const route = openRoute(url, options);
  if (route === 'server') { pane?.openServer(url as string, (options as { server: string }).server); return; }
  if (route === 'browser') return shell.openExternal(url as string);
  if (route === 'pane') { pane?.load(url as string); return; }
  if (allowedAgent(url)) return shell.openExternal(url as string);
}
ipcMain.handle('reactor:open', handleOpen);

/**
 * Runs a page command on the pane, for the board page only.
 * @req FR:reactor/app/host.bridge.pane
 */
function handlePane(e: Parameters<typeof fromPage>[0], command: unknown) {
  const c = fromPage(e) ? parsePaneCommand(command) : null;
  if (c) pane?.run(c);
}
ipcMain.handle('reactor:pane', handlePane);

/**
 * The page asks for a folder with the native picker.
 * @req FR:reactor/sweep-driver/settings.card.details
 */
ipcMain.handle('reactor:pick-folder', async (e) => {
  if (!fromPage(e)) return null;
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : (r.filePaths[0] ?? null);
});

/**
 * The page asks for a native confirmation sheet, for the Run gate.
 * @req FR:reactor/app/host.bridge
 */
ipcMain.handle('reactor:confirm', async (e, options: unknown) => {
  const o = confirmOptions(options);
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!fromPage(e) || !o || !win) return false;
  const { response } = await dialog.showMessageBox(win, { type: 'question', message: o.message, ...(o.detail ? { detail: o.detail } : {}), buttons: [o.confirm, o.cancel], defaultId: 0, cancelId: 1 });
  return response === 0;
});

/**
 * The page sets the theme source, so the window follows the `ui.theme` setting.
 * @req FR:reactor/app/native.theme
 */
ipcMain.handle('reactor:theme', (e, value: unknown) => { const v = parseTheme(value); if (fromPage(e) && v) nativeTheme.themeSource = v; });
/** @req FR:reactor/app/native.titlebar.lights */
ipcMain.handle('reactor:fullscreen', (e) => (fromPage(e) ? !!BrowserWindow.fromWebContents(e.sender)?.isFullScreen() : false));
/** @req FR:reactor/app/host.version */
ipcMain.on('reactor:version', (e) => { e.returnValue = fromPage(e) ? app.getVersion() : ''; });
ipcMain.handle('reactor:about', (e) => { if (fromPage(e)) app.showAboutPanel(); });

/**
 * The page asks for the app menu under its Menu button, where the menu bar hides.
 * @req FR:reactor/app/native.menu.windows.button
 */
ipcMain.handle('reactor:menu', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (fromPage(e) && win) Menu.getApplicationMenu()?.popup({ window: win, x: 8, y: 44 });
});

/** The board page listens for links. @req FR:reactor/app/link.wait */
ipcMain.on('reactor:link-ready', (e) => { if (fromPage(e) && e.sender === board?.webContents) links.ready(); });

if (!app.requestSingleInstanceLock()) app.quit();
else {
  // Windows sends a link as an argument of a second start; macOS sends an event, which may come before the app is ready. @req FR:reactor/app/link.scheme @req FR:reactor/app/host.single
  app.on('second-instance', (_e, argv) => { focusExistingWindow(); const url = linkInArgv(argv); if (url) openLink(url); });
  app.on('open-url', (e, url) => { e.preventDefault(); openLink(url); });
  const first = linkInArgv(process.argv);
  if (first) openLink(first);
  claimScheme(app, { execPath: process.execPath, defaultApp: !!process.defaultApp });
  app.whenReady().then(open).catch((e) => { console.error(e); app.quit(); });
  app.on('window-all-closed', () => app.quit());
}
