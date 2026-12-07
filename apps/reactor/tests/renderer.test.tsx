import { afterEach, describe, expect, it, vi } from 'vitest';
import { httpHost } from '../src/renderer/host';

afterEach(() => { vi.unstubAllGlobals(); });

describe('httpHost', () => {
  it('reads the list from /api/queue', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ v: 1, rows: [] }) })));
    expect(await httpHost().queue()).toEqual({ v: 1, rows: [] });
  });
  it('turns a failed read into the host message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 502, json: async () => ({ message: 'No GitHub token.' }) })));
    await expect(httpHost().queue()).rejects.toThrow('No GitHub token.');
  });
  it('posts a refresh', async () => {
    const f = vi.fn(async () => ({ ok: true, status: 204 }));
    vi.stubGlobal('fetch', f);
    await httpHost().act({ type: 'refresh' });
    expect(f).toHaveBeenCalledWith('/api/refresh', { method: 'POST' });
  });
  // @req FR:reactor/queue-feed/fresh.@http.status
  it('reads the read status from /api/status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ ownOnly: true }) })));
    expect(await httpHost().status!()).toEqual({ ownOnly: true });
  });
  // @req FR:reactor/app/host.bridge
  it('opens through the shell bridge when there is one', () => {
    const open = vi.fn();
    vi.stubGlobal('reactor', { open });
    httpHost().open('https://github.com/a/b/pull/1');
    expect(open).toHaveBeenCalledWith('https://github.com/a/b/pull/1');
  });
  it('subscribes to change events and unsubscribes', () => {
    const closes: string[] = [];
    class ES { listeners: Record<string, () => void> = {}; addEventListener(t: string, f: () => void) { this.listeners[t] = f; } close() { closes.push('x'); } }
    const made: ES[] = [];
    vi.stubGlobal('EventSource', class extends ES { constructor() { super(); made.push(this); } });
    const fn = vi.fn();
    const off = httpHost().subscribe(fn);
    made[0]!.listeners.change!();
    expect(fn).toHaveBeenCalledTimes(1);
    off();
    expect(closes).toHaveLength(1);
  });
});
