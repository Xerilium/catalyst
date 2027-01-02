import { describe, expect, it } from 'vitest';
import { failedPage, loadWithRetry, recoverRenderer, startingPage, LOAD_WAITS_MS, RECOVER_MAX, RECOVER_WINDOW_MS } from '../electron/startup';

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

describe('a board page that dies', () => {
  const rig = () => {
    const did: string[] = [];
    let at = 0;
    const gone = recoverRenderer({ hidePane: () => did.push('hide'), reload: () => did.push('reload'), giveUp: () => did.push('give-up'), log: (e) => did.push(e), now: () => at });
    return { did, gone, tick: (ms: number) => { at += ms; } };
  };

  // @req FR:reactor/app/host.window.recover
  it('hides the pane and loads the board again', () => {
    const r = rig();
    r.gone({ reason: 'crashed', exitCode: 5 });
    expect(r.did).toEqual(['app.renderer.gone', 'hide', 'reload']);
  });

  // @req FR:reactor/app/host.window.recover
  it('stops loading after repeated deaths, and starts over after a quiet minute', () => {
    const r = rig();
    for (let i = 0; i <= RECOVER_MAX; i++) r.gone({ reason: 'oom', exitCode: 1 });
    expect(r.did.filter((d) => d === 'reload')).toHaveLength(RECOVER_MAX);
    expect(r.did.at(-1)).toBe('give-up');
    r.tick(RECOVER_WINDOW_MS);
    r.gone({ reason: 'oom', exitCode: 1 });
    expect(r.did.at(-1)).toBe('reload');
  });

  // @req FR:reactor/app/host.window.recover
  it('does nothing when the page ends cleanly', () => {
    const r = rig();
    r.gone({ reason: 'clean-exit', exitCode: 0 });
    expect(r.did).toEqual([]);
  });
});
