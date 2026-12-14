/**
 * The desktop shell (Reactor): starts the local host, opens one window on it, and loads PR links in the pane beside the board.
 */
import { join } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import { startHost } from '../src/host/serve';
import { hostActions, hostStore } from '../src/host/queue';
import { stateFile } from '../src/host/actions';
import { shouldOffer, updateEnabled } from './update';
import { allowedAgent, allowedExternal, allowedNavigation, badgeOf, trustedSender, windowPrefs } from './policy';
import { parsePaneCommand } from './pane';
import { createPane } from './paneview';
import { aboutOptions, menuTemplate, overlayColors, parseCommand, settingsWindowOptions, windowOptions, type ShellCommand } from './chrome';
import { createPolicy } from '../src/host/policy';

// An unpackaged run names itself Electron; the menu and About panel must read Reactor.
app.setName('Reactor');

/** Origin of the one window; the bridge answers only to pages from it. */
let trusted = '';
let pane: ReturnType<typeof createPane> | null = null;
let board: BrowserWindow | null = null;
let settings: BrowserWindow | null = null;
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
 */
function offerUpdates(win: BrowserWindow) {
  if (!updateEnabled(app.isPackaged, process.env)) return;
  autoUpdater.autoDownload = false;
  autoUpdater.on('update-available', async (info) => {
    if (!shouldOffer(app.getVersion(), info.version)) return;
    const { response } = await dialog.showMessageBox(win, { type: 'info', message: `Reactor ${info.version} is available.`, detail: 'Download it now? Reactor offers to restart when it is ready.', buttons: ['Download', 'Later'], defaultId: 0, cancelId: 1 });
    if (response === 0) void autoUpdater.downloadUpdate().catch(console.error);
  });
  autoUpdater.on('update-downloaded', async () => {
    const { response } = await dialog.showMessageBox(win, { type: 'info', message: 'The update is ready.', buttons: ['Restart now', 'Later'], defaultId: 0, cancelId: 1 });
    if (response === 0) autoUpdater.quitAndInstall();
  });
  autoUpdater.on('error', (e) => console.error('update check failed', e));
  void autoUpdater.checkForUpdates().catch(console.error);
}

/**
 * Starts the host and opens the one window on it.
 * @req FR:reactor/app/host.window
 */
async function open() {
  const actions = hostActions(__dirname);
  const store = hostStore(__dirname, process.env, actions);
  const policy = createPolicy({ appDir: __dirname, env: process.env, store });
  const host = await startHost({ store, extras: { actions, policy, stateFile: stateFile() }, staticDir: join(__dirname, '..', 'renderer') });
  const origin = host.origin;
  trusted = origin;
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, done) => done(false));
  app.setAboutPanelOptions(aboutOptions(app.getVersion()));
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate({ platform: process.platform, packaged: app.isPackaged, run: runCommand }) as Electron.MenuItemConstructorOptions[]));
  const win = new BrowserWindow({ ...windowOptions(process.platform, nativeTheme.shouldUseDarkColors), webPreferences: windowPrefs(preload()) });
  board = win;
  denyNewWindows(win);
  pinToOrigin(win, origin);
  badgeFromTitle(win);
  followTheme();
  win.on('closed', () => { board = null; settings?.close(); });
  pane = createPane(win, (e) => { if (!win.isDestroyed()) win.webContents.send('reactor:pane', e); });
  await win.loadURL(origin);
  offerUpdates(win);
  app.on('before-quit', () => void host.close());
}

/**
 * The title bar overlay of each window follows the system light or dark appearance.
 * @req FR:reactor/app/native.theme
 * @req FR:reactor/app/native.titlebar.windows
 */
function followTheme() {
  nativeTheme.on('updated', () => {
    if (process.platform !== 'win32') return;
    const overlay = { ...overlayColors(nativeTheme.shouldUseDarkColors), height: 40 };
    for (const w of [board, settings]) if (w && !w.isDestroyed()) w.setTitleBarOverlay(overlay);
  });
}

/**
 * Opens Settings in its own window, or focuses it when it is open.
 * @req FR:reactor/board-page/settings.@page.one
 * @req FR:reactor/board-page/settings.@page.keys
 * @req FR:reactor/board-page/settings.@page.close
 */
function openSettings() {
  if (!trusted) return;
  if (settings && !settings.isDestroyed()) { if (settings.isMinimized()) settings.restore(); settings.focus(); return; }
  const win = new BrowserWindow({ ...settingsWindowOptions(process.platform, nativeTheme.shouldUseDarkColors), webPreferences: windowPrefs(preload()) });
  settings = win;
  denyNewWindows(win);
  pinToOrigin(win, trusted);
  win.on('closed', () => { if (settings === win) settings = null; });
  void win.loadURL(`${trusted}/#/settings`);
}

/**
 * A menu item runs here. The shell handles `settings`, `about`, and `toggle-pane`; the page hears the rest.
 * @req FR:reactor/app/native.menu
 */
function runCommand(command: ShellCommand) {
  if (command === 'settings') return openSettings();
  if (command === 'about') return app.showAboutPanel();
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
  const external = !!options && typeof options === 'object' && (options as { external?: unknown }).external === true;
  if (allowedExternal(url)) { if (external) return shell.openExternal(url as string); pane?.load(url as string); return; }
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
 * The board page asks for the Settings window.
 * @req FR:reactor/board-page/settings.@page.open
 */
ipcMain.handle('reactor:settings', (e) => { if (fromPage(e)) openSettings(); });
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
