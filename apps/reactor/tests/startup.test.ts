import { describe, expect, it } from 'vitest';
import { failedPage, loadWithRetry, startingPage, LOAD_WAITS_MS } from '../electron/startup';

const win = (fails: number) => {
  const loaded: string[] = [];
  let n = 0;
  return {
    loaded,
    w: { isDestroyed: () => false, loadURL: async (u: string) => { loaded.push(u); if (u.startsWith('http') && n++ < fails) throw Object.assign(new Error('ERR_EMPTY_RESPONSE (-324)'), { code: 'ERR_EMPTY_RESPONSE' }); } },
  };
};

describe('the first load of the window', () => {
  // @req FR:reactor/app/host.window.start
  it('shows the starting page first, then the host, and tries again after a load that fails', async () => {
    const waited: number[] = [];
    const x = win(3);
    const logs: string[] = [];
    const ok = await loadWithRetry(x.w, 'http://127.0.0.1:1/', { dark: false, wait: async (ms) => { waited.push(ms); }, log: (e) => logs.push(e) });
    expect(ok).toBe(true);
    expect(x.loaded[0]).toMatch(/^data:text\/html/);
    expect(decodeURIComponent(x.loaded[0]!)).toContain('Starting Reactor');
    expect(x.loaded.filter((u) => u.startsWith('http'))).toHaveLength(4);
    expect(waited).toEqual(LOAD_WAITS_MS.slice(0, 3));
    expect(logs).toContain('app.load.retried');
  });

  // @req FR:reactor/app/host.window.start
  it('ends on a plain page with a way to try again, and never throws, when every try fails', async () => {
    const x = win(99);
    const ok = await loadWithRetry(x.w, 'http://127.0.0.1:1/', { dark: true, wait: async () => undefined });
    expect(ok).toBe(false);
    expect(x.loaded.filter((u) => u.startsWith('http'))).toHaveLength(LOAD_WAITS_MS.length + 1);
    const last = decodeURIComponent(x.loaded.at(-1)!);
    expect(last).toContain('Reactor could not start');
    expect(last).toContain('Try again');
    expect(last).not.toMatch(/ERR_|Error|-324/);
  });

  // @req FR:reactor/app/host.window.start
  it('stops when the window is gone, and the pages follow the color of the system', () => {
    expect(startingPage(true)).not.toBe(startingPage(false));
    expect(failedPage(true, 'http://h/')).toContain(encodeURIComponent('#1f1f1f'));
    let gone = false;
    const w = { isDestroyed: () => gone, loadURL: async (u: string) => { if (u.startsWith('http')) { gone = true; throw new Error('x'); } } };
    return expect(loadWithRetry(w, 'http://h/', { dark: false, wait: async () => undefined })).resolves.toBe(false);
  });
});
