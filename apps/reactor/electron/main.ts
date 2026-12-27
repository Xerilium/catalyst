/**
 * The desktop shell (Reactor): starts the local host, opens one window on it, and loads PR links in the pane beside the board.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, powerMonitor, screen, session, shell, webContents } from 'electron';
import { autoUpdater } from 'electron-updater';
import { startHost } from '../src/host/serve';
import { autopilotLabelOf, hostActions, hostStore } from '../src/host/queue';
import { stateFile, withLog } from '../src/host/actions';
import { shouldOffer, updateSkip } from './update';
import { allowedAgent, allowedNavigation, badgeOf, trustedSender, windowPrefs } from './policy';
import { openRoute, parsePaneCommand } from './pane';
import { createPane } from './paneview';
import { createPageReader } from './webread';
import { CATALYST_VERSION } from '../src/version';
import { aboutOptions, HELP_LINKS, menuTemplate, OVERLAY_HEIGHT, overlayColors, parseCommand, windowOptions, type ShellCommand } from './chrome';
import { confirmOptions, parseTheme } from './bridge';
import { parseWindowState, placeWindow, type WindowState } from './windowstate';
import { createAccount } from '../src/host/account';
import { loadPty } from '../src/host/driver/executor-cloud-setup';
import { execTool } from '../src/host/proc';
import { createSetup, createSetupRoutes, terminalLine } from '../src/host/setup';
import { createPolicy } from '../src/host/policy';
import { policyFile } from '../src/host/queue';
import { readValues } from '../src/host/driver/host';
import { prLabel } from '@xerilium/catalyst-queue/settings';
import { createCatalyst } from '../src/host/catalyst';
import { createCommands } from '../src/host/commands';
import { createInstall } from '../src/host/install';
import { createHistory, withHistory } from '../src/host/history';
import { intentsFile, withIntents } from '../src/host/intents';
import { withReactorWork } from '../src/host/reactor-work';
import { adoptedStore, createBotAssigner, createHandoffPruner } from '../src/host/adopted';
import { pinStore, withPins } from '../src/host/pins';
import { createDispatcher, dispatchFile } from '../src/host/dispatch';
import { importPolicy, migrateLegacy } from '../src/host/userdir';
import { createLog } from '../src/host/log';
import { createHostDriver } from '../src/host/driver/host';
import { guardProcess } from '../src/host/process-guard';
import { TYPING_SCRIPT, isOwnerInput, quitAsk, quitGuard } from './quit';
import { isActive } from '../src/host/driver/types';
import { fixPath } from '../src/host/path';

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
    if (response === 0) { windowMayClose = true; autoUpdater.quitAndInstall(); }
  });
  autoUpdater.on('error', (e) => console.error('update check failed', e));
  void autoUpdater.checkForUpdates().catch(console.error);
}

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
  const later = () => { clearTimeout(timer); timer = setTimeout(save, 400); };
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize'] as const) win.on(ev as 'resize', later);
  win.on('close', () => { clearTimeout(timer); save(); });
}

/**
 * Starts the host and opens the one window on it.
 * @req FR:reactor/app/host.window
 */
async function open() {
  // Files an earlier build kept in the old folder move to the Reactor folder once. @req FR:reactor/queue-feed/fresh.userdir.migrate
  const moved: [string, Record<string, unknown>][] = [];
  migrateLegacy({ log: (e, fields) => moved.push([e, fields]) });
  importPolicy({ appDir: __dirname, log: (e, fields) => moved.push([e, fields]) });
  const log = createLog();
  // A stray error never ends the host. @req FR:reactor/sweep-driver/failure.survive
  guardProcess(process, (e, f) => log.write(e, f));
  for (const [e, fields] of moved) log.write(e, fields);
  // A Dock or Finder start has a bare PATH; take the login shell one before any tool runs. @req FR:reactor/app/host.path
  await fixPath({ log: (e, fields) => log.write(e, fields) });
  const history = createHistory();
  // A click writes its intent to the journal and answers at once; the work runs from the journal, and a restart resumes it. @req FR:reactor/actions/intent
  const dispatched = createDispatcher({ file: dispatchFile(process.env) });
  let relist: () => void = () => undefined;
  const actions = withIntents(withHistory(withLog(hostActions(__dirname), log), history), {
    file: intentsFile(process.env),
    // The notice of work in flight names the PR by its friendly name. @req FR:reactor/actions/intent.context
    label: (key) => prLabel(key, readValues(policyFile(process.env, __dirname))['queue.names']),
    has: (i) => ['review', 'sweep', 'assist'].includes(i.kind) && dispatched.list().some((r) => r.key.toLowerCase() === i.key.toLowerCase() && r.kind === i.kind && (r.status === 'queued' || r.status === 'claimed' || Date.parse(r.at) >= Date.parse(i.at))),
    onChange: () => relist(),
  });
  const store = hostStore(__dirname, process.env, actions, log);
  const assignBots = createBotAssigner({ act: (key, body) => actions.act(key, body) });
  const pruneHandoffs = createHandoffPruner({ store: adoptedStore(process.env), state: (key) => actions.prInfo(key) });
  relist = () => { void store.relist().catch(() => undefined); };
  actions.resume();
  // Catch up on GitHub after a sleep or when the owner comes back to the app. @req FR:reactor/github-connection/poll.catchup @req FR:reactor/github-connection/poll.catchup.focus
  powerMonitor.on('resume', () => void store.catchUp('resume'));
  powerMonitor.on('unlock-screen', () => void store.catchUp('unlock'));
  app.on('browser-window-focus', () => void store.catchUp('focus'));
  // The parts of Reactor by process: the board window is the main web contents of a window; any other is the PR browser. @req FR:reactor/sweep-driver/memory
  const kindOf = (pid: number): 'board' | 'pane' | undefined => { const wc = webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getOSProcessId() === pid); return !wc ? undefined : BrowserWindow.getAllWindows().some((w) => w.webContents === wc) ? 'board' : 'pane'; };
  const sweep = createHostDriver({ appDir: __dirname, env: process.env, actions, store, log, metrics: () => app.getAppMetrics(), kindOf, readPage: createPageReader() });
  history.bind((e) => sweep.driver.record(e), () => sweep.driver.quick());
  actions.bind({ release: (key) => sweep.driver.release(key) });
  // With no window in focus and Auto-sweep off, the host reads nothing on its own timer; a focus reads what is due. @req FR:reactor/github-connection/poll.quiet
  store.setQuiet(() => !sweep.driver.autoOn() && !BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.isFocused()));
  const policy = createPolicy({ appDir: __dirname, env: process.env, store, changed: (c) => sweep.settingsChanged(c) });
  sweep.bindSettings((p) => { policy.put(p); });
  const catalystApi = createCatalyst({ env: process.env, current: CATALYST_VERSION, held: () => !!store.polling().heldUntil, autopilotLabel: () => autopilotLabelOf(process.env, __dirname) });
  // First-run setup: detect, install on one click, and sign in in a terminal. @req FR:reactor/setup/first.@http
  const setup = createSetup({
    env: process.env, preflight: sweep.preflight, pty: loadPty(), restart: () => { app.relaunch(); app.quit(); },
    openApp: async (text) => { const c = terminalLine(process.platform, text); return !!c && (await execTool(c.cmd, c.args, { env: process.env, timeout: 20_000 })).code === 0; },
    catalystRepos: async () => { const repos = [...new Set((await store.get()).rows.map((r) => r.repo))]; if (!repos.length) return undefined; const v = await catalystApi.get(repos); return repos.filter((r) => { const x = v.repos[r] ?? v.repos[r.toLowerCase()]; return x && !x.catalyst; }); },
  });
  let overlayRev = 0;
  sweep.driver.subscribe(() => { overlayRev++; });
  const host = await startHost({ store, extras: { revision: () => overlayRev, overlay: (l) => { const pins = pinStore(process.env); for (const key of pins.prune(l)) sweep.driver.record({ key, kind: 'action', action: 'unpin', what: 'Unpinned: PR merged or closed', outcome: 'done' }); assignBots(l); void pruneHandoffs(l).then((keys) => { for (const key of keys) sweep.driver.record({ key, kind: 'action', action: 'assign-back', what: 'Hand-off ended: The PR is no longer with the other person', outcome: 'done' }); }); return withPins(withReactorWork(l, sweep.driver.work()), pins); }, actions, history, log, policy, polling: () => store.polling(), driver: sweep.routes, preflight: sweep.preflight, account: createAccount({ env: process.env, store }), setup: createSetupRoutes(setup), catalyst: catalystApi, commands: createCommands({ checkouts: () => process.env.REACTOR_CHECKOUTS || policy.get().values['queue.checkouts']?.split(',')[0]?.trim() || '' }), install: createInstall({ env: process.env, names: () => policy.get().values['queue.names'] }), refreshPr: (key) => store.refreshPr(key), autopilot: store.autopilot, stateFile: stateFile() }, staticDir: join(__dirname, '..', 'renderer'), secret: randomBytes(32).toString('hex') });
  const origin = host.origin;
  trusted = origin;
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, done) => done(false));
  // Only the board page may write the clipboard (Copy link); every other check fails.
  session.defaultSession.setPermissionCheckHandler((_wc, permission, requestingOrigin) => permission === 'clipboard-sanitized-write' && trustedSender(requestingOrigin, origin));
  app.setAboutPanelOptions(aboutOptions(CATALYST_VERSION, ICON));
  // A plain `electron .` run shows the Electron icon in the Dock; show the Reactor icon. @req FR:reactor/app/host.icon
  if (!app.isPackaged) app.dock?.setIcon(nativeImage.createFromPath(ICON));
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate({ platform: process.platform, packaged: app.isPackaged, run: runCommand }) as Electron.MenuItemConstructorOptions[]));
  const saved = placeWindow(readState(), screen.getAllDisplays().map((d) => d.workArea));
  const win = new BrowserWindow({ ...windowOptions(process.platform, nativeTheme.shouldUseDarkColors), ...(process.platform === 'darwin' ? {} : { icon: ICON }), width: saved.width, height: saved.height, ...(saved.x !== undefined && saved.y !== undefined ? { x: saved.x, y: saved.y } : {}), webPreferences: windowPrefs(preload()) });
  if (saved.maximized) win.maximize();
  keepState(win);
  board = win;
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
  // The first address carries the secret of this launch once. @req FR:reactor/queue-feed/private.session.cookie
  await win.loadURL(host.entry);
  offerUpdates(win, (e, f) => log.write(e, f));
  sweep.start();
  // The runs end before the app goes. @req FR:reactor/sweep-driver/run.stop.quit
  // A quit with local runs asks first; a cloud run goes on without the app. @req FR:reactor/sweep-driver/run.stop.quit.ask
  const active = () => sweep.driver.runs().filter((r) => isActive(r) && r.backend !== 'cloud').length;
  const ask = async (n: number) => {
    const q = quitAsk(n);
    const opts = { type: 'warning' as const, message: q.message, detail: q.detail, buttons: [q.cancel, q.whenDone, q.confirm], defaultId: 1, cancelId: 0 };
    const { response } = board && !board.isDestroyed() ? await dialog.showMessageBox(board, opts) : await dialog.showMessageBox(opts);
    return response === 2 ? 'quit' as const : response === 1 ? 'when-done' as const : 'cancel' as const;
  };
  // The runs and the sweep that a quit when done waits for. @req FR:reactor/sweep-driver/run.stop.quit.done
  // The view is heavy to build, so a quit never builds it for one flag. @req FR:reactor/sweep-driver/run.stop.quit.report
  const busy = () => active() + (sweep.driver.sweeping() ? 1 : 0);
  // After the runs, the app quits only when the owner is idle, and never with a field of unsent input. @req FR:reactor/sweep-driver/run.stop.quit.settle
  const guard = quitGuard({
    stop: () => sweep.stop(), close: () => host.close(), quit: () => app.quit(), active, ask, busy, drain: (on) => sweep.driver.drain(on),
    mark: (step) => log.write('app.quit', { step, at: Date.now() }),
    idleMs: () => Date.now() - lastInputAt,
    typing: () => (board && !board.isDestroyed() ? (board.webContents.executeJavaScript(TYPING_SCRIPT) as Promise<boolean>) : Promise.resolve(false)),
    announce: (s) => sweep.driver.setQuit(s),
    closing: () => { windowMayClose = true; },
    // Typing before the choice never holds the quit. @req FR:reactor/sweep-driver/run.stop.quit.settle
    chosen: () => { lastInputAt = 0; },
  });
  sweep.driver.onQuitAction = (a) => guard.act(a);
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

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', focusExistingWindow);
  app.whenReady().then(open).catch((e) => { console.error(e); app.quit(); });
  app.on('window-all-closed', () => app.quit());
}
