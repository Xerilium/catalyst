/**
 * The desktop shell (Reactor): starts the local host, opens one window on it, and opens PR links in the browser.
 */
import { join } from 'node:path';
import { app, BrowserWindow, ipcMain, session, shell } from 'electron';
import { startHost } from '../src/host/serve';
import { hostActions, hostStore } from '../src/host/queue';
import { stateFile } from '../src/host/actions';
import { allowedExternal, allowedNavigation, badgeOf, windowPrefs } from './policy';

/** Origin of the one window; the bridge answers only to pages from it. */
let trusted = '';

/**
 * Only `https://github.com/` addresses open, in the default browser; the window opens no other.
 * @req FR:reactor/app/host.bridge.allow
 */
function sendLinksToBrowser(win: BrowserWindow) {
  win.webContents.setWindowOpenHandler(({ url }) => { if (allowedExternal(url)) void shell.openExternal(url); return { action: 'deny' }; });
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
  sendLinksToBrowser(win);
  pinToOrigin(win, origin);
  badgeFromTitle(win);
  await win.loadURL(origin);
  app.on('before-quit', () => void host.close());
}

ipcMain.handle('reactor:open', (e, url: unknown) => { if (trusted && allowedNavigation(e.senderFrame?.url ?? '', trusted) && allowedExternal(url)) return shell.openExternal(url as string); });

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', focusExistingWindow);
  app.whenReady().then(open).catch((e) => { console.error(e); app.quit(); });
  app.on('window-all-closed', () => app.quit());
}
