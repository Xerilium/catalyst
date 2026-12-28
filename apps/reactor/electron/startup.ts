/**
 * The first load of the board window. The window shows a plain "Starting Reactor" page at once, then loads the host address; a load that fails is tried again with a wait between tries, and a last failure shows a plain page with a button, never a blank or error window and never a quit.
 * @req FR:reactor/app/host.window.start
 */

/** The waits between tries of the first load, in ms. The sum is the time the window waits for a host that is slow to answer. */
export const LOAD_WAITS_MS = [150, 300, 600, 1000, 1500, 2000, 3000, 5000];

const page = (dark: boolean, title: string, line: string, extra = ''): string => {
  const bg = dark ? '#1f1f1f' : '#fafafa';
  const fg = dark ? '#e8e8e8' : '#242424';
  const html = `<!doctype html><meta charset="utf-8"><title>Reactor</title><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:${bg};color:${fg};font:15px system-ui,sans-serif"><div style="text-align:center;max-width:420px;padding:24px"><div style="font-size:20px;font-weight:600;margin-bottom:8px">${title}</div><div style="opacity:.75">${line}</div>${extra}</div></body>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
};

/** The page of a window that waits for the host. */
export const startingPage = (dark: boolean): string => page(dark, 'Starting Reactor', 'This takes a moment.');

/** The page of a window whose host did not answer: one plain line and a way to try again. */
export const failedPage = (dark: boolean, retryUrl: string): string => page(dark, 'Reactor could not start', 'The window could not reach its host. Quit and open Reactor again if this stays.', `<p><a href="${retryUrl}" style="color:inherit">Try again</a></p>`);

export interface LoadTarget {
  loadURL(url: string): Promise<void>;
  isDestroyed(): boolean;
}

/**
 * Shows the starting page, then loads the address, trying again after each wait. Answers true when the address loaded and false when every try failed (the failed page shows then).
 * @req FR:reactor/app/host.window.start
 */
export async function loadWithRetry(win: LoadTarget, url: string, o: { dark: boolean; waits?: number[]; wait?: (ms: number) => Promise<void>; log?: (event: string, fields: Record<string, unknown>) => void }): Promise<boolean> {
  const waits = o.waits ?? LOAD_WAITS_MS;
  const wait = o.wait ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)));
  // The starting page is a local page: it never fails the way the host can.
  await win.loadURL(startingPage(o.dark)).catch(() => undefined);
  for (let i = 0; i <= waits.length; i++) {
    if (win.isDestroyed()) return false;
    try {
      await win.loadURL(url);
      if (i > 0) o.log?.('app.load.retried', { tries: i + 1 });
      return true;
    } catch (e) {
      const code = (e as { code?: string })?.code ?? 'unknown';
      o.log?.('app.load.failed', { try: i + 1, code });
      if (i < waits.length) await wait(waits[i]!);
    }
  }
  if (!win.isDestroyed()) await win.loadURL(failedPage(o.dark, url)).catch(() => undefined);
  return false;
}

/** A window that dies this many times within the time below stays down, so a crash that repeats does not loop. */
export const RECOVER_MAX = 3;
export const RECOVER_WINDOW_MS = 60_000;

/**
 * Brings the board back after its page process dies: the pane hides (it lives on by itself and would be all that shows), then the page loads again. After repeated deaths the plain failed page shows.
 * @req FR:reactor/app/host.window.recover
 */
export function recoverRenderer(o: { hidePane: () => void; reload: () => void; giveUp: () => void; log: (event: string, fields: Record<string, unknown>) => void; now?: () => number }) {
  const now = o.now ?? Date.now;
  let deaths: number[] = [];
  return (d: { reason: string; exitCode: number }) => {
    if (d.reason === 'clean-exit') return;
    deaths = [...deaths.filter((t) => now() - t < RECOVER_WINDOW_MS), now()];
    o.log('app.renderer.gone', { reason: d.reason, exitCode: d.exitCode, count: deaths.length });
    o.hidePane();
    if (deaths.length > RECOVER_MAX) o.giveUp();
    else o.reload();
  };
}
