/**
 * The Electron edge of the page tool: one hidden view in the signed-in partition of the PR pane.
 * The view is never added to a window, so it cannot take the visible tab. It returns the text of the page and nothing else.
 * A redirect off the list stops the load. The agent cannot run script, click, type, or download here.
 * @req FR:reactor/chat/tori.web.view
 */
import { WebContentsView } from 'electron';
import { lockPermissions, PANE_PARTITION, readViews } from './pane';
import type { WebReadDeps } from '../src/host/webread';
import { WEB_READ_TIMEOUT_MS } from '../src/host/limits';


export function createPageReader(): WebReadDeps['load'] {
  // The session is shared and lives on, so it gets one listener, which stops only a download of a read view.
  const guarded = new WeakSet<object>();
  const readers = new WeakSet<object>();
  return async (url, allowed, signal) => {
    const view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: PANE_PARTITION } });
    const wc = view.webContents;
    // This view loads the listed hosts; the PR pane keeps the GitHub-only lock. @req FR:reactor/chat/tori.web.view
    const id = wc.id;
    readViews.set(id, allowed);
    let stopped = false;
    const guard = (e: { preventDefault(): void }, to: string) => { if (!allowed(to)) { stopped = true; e.preventDefault(); } };
    wc.on('will-navigate', (d) => guard(d, d.url));
    wc.on('will-redirect', (d) => guard(d, d.url));
    wc.on('will-frame-navigate', (d) => guard(d, d.url));
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    lockPermissions(wc.session);
    readers.add(wc);
    if (!guarded.has(wc.session)) { guarded.add(wc.session); wc.session.on('will-download', (e, _item, from) => { if (!from || readers.has(from)) e.preventDefault(); }); }
    const timer = setTimeout(() => wc.stop(), WEB_READ_TIMEOUT_MS);
    const abort = () => wc.stop();
    signal?.addEventListener('abort', abort);
    try {
      try { await wc.loadURL(url); } catch (e) { if (!stopped) throw e; }
      if (stopped) throw new Error('A redirect was stopped');
      // Fixed script of Reactor, not of the agent: it reads the visible text only.
      const text = String(await wc.executeJavaScript('document.body ? document.body.innerText : ""'));
      return { url: wc.getURL(), text };
    } finally {
      readViews.delete(id);
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (!wc.isDestroyed()) wc.close();
    }
  };
}
