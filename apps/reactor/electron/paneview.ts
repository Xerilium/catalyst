/**
 * The PR pane's browser view. The main process owns it; the page sets where it sits and what it shows.
 */
import { app, BrowserWindow, WebContentsView, session } from 'electron';
import type { PaneCommand, PaneEvent, PaneNotice, PaneState } from '@xerilium/catalyst-ui';
import { MAX_HOSTS, PANE_PARTITION, noticeFor, paneNavAllowed, paneRequestAllowed, paneWebPrefs, paneWindowOpen, sameAddress } from './pane';

const ZOOM_STEP = 0.5;
/** Keys the page keeps for the pane: it gets them back, so one key map serves both. */
const FORWARDED = (i: { key: string; meta: boolean; control: boolean }) => i.key === 'Escape' || i.key === 'F6' || ((i.meta || i.control) && ['\\', '[', ']'].includes(i.key));

/**
 * Locks the pane's session down: no permission, no download, and no insecure or off-site frame.
 * @req FR:reactor/app/pane.secure.permissions
 * @req FR:reactor/app/pane.secure.auth
 * @req FR:reactor/app/pane.secure.auth.keep
 * @req FR:reactor/app/pane.secure.sub
 */
function lockSession(extra: ReadonlySet<string>) {
  const ses = session.fromPartition(PANE_PARTITION);
  ses.setPermissionRequestHandler((_wc, _p, done) => done(false));
  ses.setPermissionCheckHandler(() => false);
  ses.on('will-download', (e) => e.preventDefault());
  ses.webRequest.onBeforeRequest((d, done) => done({ cancel: !paneRequestAllowed(d.url, d.resourceType ?? '', extra) }));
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
 */
export function createPane(win: BrowserWindow, send: (e: PaneEvent) => void) {
  // The sign-in hosts the owner confirmed. The page sends the kept ones again at launch.
  const extra = new Set<string>();
  let blocked = '';
  const ses = lockSession(extra);
  let view: WebContentsView | null = null;
  let notice: PaneNotice | undefined;
  let zoom = 0;

  const state = (): PaneState => {
    const wc = view!.webContents;
    return { url: wc.getURL(), title: wc.getTitle(), loading: wc.isLoading(), canBack: wc.navigationHistory.canGoBack(), canForward: wc.navigationHistory.canGoForward(), ...(notice ? { notice } : {}) };
  };
  const emit = () => { if (view && !win.isDestroyed()) send({ type: 'state', state: state() }); };

  function ensure(): WebContentsView {
    if (view) return view;
    view = new WebContentsView({ webPreferences: { ...paneWebPrefs } });
    view.setVisible(false);
    win.contentView.addChildView(view);
    const wc = view.webContents;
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
    wc.setWindowOpenHandler(({ url }) => { if (paneWindowOpen(url, extra) === 'pane') void wc.loadURL(url); return { action: 'deny' }; });
    // A later load on the sign-in page keeps its notice.
    wc.on('did-start-loading', () => { notice = noticeFor(wc.getURL()); emit(); });
    wc.on('did-navigate', () => { notice = noticeFor(wc.getURL()) ?? notice; emit(); });
    for (const ev of ['did-stop-loading', 'did-navigate-in-page', 'page-title-updated'] as const) wc.on(ev as 'did-stop-loading', emit);
    // Error -3 is a load the page cancelled.
    wc.on('did-fail-load', (_e, code, _d, _u, main) => { if (main && code !== -3) { notice = { kind: 'error' }; emit(); } });
    if (app.isPackaged) wc.on('devtools-opened', () => wc.closeDevTools());
    wc.on('before-input-event', (e, i) => {
      if (i.type !== 'keyDown' || !FORWARDED(i)) return;
      e.preventDefault();
      send({ type: 'key', key: i.key, meta: i.meta, ctrl: i.control, shift: i.shift });
    });
    return view;
  }

  return {
    /** Loads an address; one the pane already shows keeps its history. */
    load(url: string) {
      const v = ensure();
      if (sameAddress(v.webContents.getURL(), url)) { emit(); return; }
      notice = undefined;
      void v.webContents.loadURL(url).catch(() => undefined);
    },
    /** Runs one page command. */
    run(c: PaneCommand) {
      if (c.type === 'bounds') {
        if (!c.bounds) { view?.setVisible(false); return; }
        const v = ensure();
        v.setBounds(c.bounds);
        v.setVisible(true);
        return;
      }
      if (c.type === 'allow') {
        if (extra.size < MAX_HOSTS) extra.add(c.host);
        // The blocked address loads once its host is allowed.
        try { if (view && blocked && new URL(blocked).hostname === c.host) { const u = blocked; blocked = ''; notice = undefined; void view.webContents.loadURL(u).catch(() => undefined); } } catch { /* not an address */ }
        return;
      }
      if (!view) return;
      const wc = view.webContents;
      switch (c.type) {
        case 'back': wc.navigationHistory.goBack(); break;
        case 'forward': wc.navigationHistory.goForward(); break;
        case 'reload': notice = undefined; wc.reload(); break;
        case 'stop': wc.stop(); break;
        case 'close': view.setVisible(false); break;
        case 'focus': wc.focus(); break;
        case 'zoom': zoom = c.value === 'reset' ? 0 : Math.max(-3, Math.min(5, zoom + (c.value === 'in' ? ZOOM_STEP : -ZOOM_STEP))); wc.setZoomLevel(zoom); break;
        case 'find': if (c.text) wc.findInPage(c.text, { forward: c.forward ?? true }); else wc.stopFindInPage('clearSelection'); break;
        case 'clear': void Promise.all([ses.clearStorageData(), ses.clearCache()]).then(() => { notice = undefined; return wc.loadURL('https://github.com/login'); }).catch(() => undefined); break;
      }
    },
  };
}
