/**
 * The desktop shell (Reactor): starts the local host, opens one window on it, and loads PR links in the pane beside the board.
 */
import { join } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, session, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import { startHost } from '../src/host/serve';
import { hostActions, hostStore } from '../src/host/queue';
import { stateFile } from '../src/host/actions';
import { shouldOffer, updateEnabled } from './update';
import { allowedAgent, allowedExternal, allowedNavigation, badgeOf, trustedSender, windowPrefs } from './policy';
import { parsePaneCommand } from './pane';
import { createPane } from './paneview';

/** Origin of the one window; the bridge answers only to pages from it. */
let trusted = '';
let pane: ReturnType<typeof createPane> | null = null;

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
  const [w] = BrowserWindow.getAllWindows();
  if (w) { if (w.isMinimized()) w.restore(); w.focus(); }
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
  const host = await startHost({ store: hostStore(__dirname, process.env, actions), extras: { actions, stateFile: stateFile() }, staticDir: join(__dirname, '..', 'renderer') });
  const origin = host.origin;
  trusted = origin;
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, done) => done(false));
  const win = new BrowserWindow({ width: 1200, height: 800, title: 'Reactor', webPreferences: windowPrefs(join(__dirname, 'preload.cjs')) });
  denyNewWindows(win);
  pinToOrigin(win, origin);
  badgeFromTitle(win);
  pane = createPane(win, (e) => { if (!win.isDestroyed()) win.webContents.send('reactor:pane', e); });
  await win.loadURL(origin);
  offerUpdates(win);
  app.on('before-quit', () => void host.close());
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

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', focusExistingWindow);
  app.whenReady().then(open).catch((e) => { console.error(e); app.quit(); });
  app.on('window-all-closed', () => app.quit());
}
