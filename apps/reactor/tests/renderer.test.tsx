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
    const f = vi.fn(async () => ({ ok: true, status: 204, json: async () => ({}) }));
    vi.stubGlobal('fetch', f);
    await httpHost().act({ type: 'refresh' });
    expect(f).toHaveBeenCalledWith('/api/refresh', { method: 'POST' });
  });
  // @req FR:reactor/board-page/state.refresh.result
  it('gives the page what the host did for a refresh', async () => {
    const body = { state: 'updated', readAt: '2026-12-17T10:00:00Z', added: 2, changed: 3, removed: 0 };
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => body })));
    expect(await httpHost().act({ type: 'refresh' })).toEqual(body);
  });
  // @req FR:reactor/board-page/state.refresh.error
  it('rejects a failed refresh with the host message and the reset time', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 502, json: async () => ({ message: 'GitHub rate limit reached.', resetAt: '2026-12-17T10:00:00Z' }) })));
    await expect(httpHost().act({ type: 'refresh' })).rejects.toMatchObject({ message: 'GitHub rate limit reached.', resetAt: '2026-12-17T10:00:00Z' });
  });
  // @req FR:reactor/board-page/settings.log
  it('asks the host to open and to reveal the log', async () => {
    const f = vi.fn(async () => ({ ok: true, status: 204, json: async () => ({}) }));
    vi.stubGlobal('fetch', f);
    const h = httpHost();
    await h.openLog!();
    await h.revealLog!();
    expect(f).toHaveBeenCalledWith('/api/log/open', { method: 'POST' });
    expect(f).toHaveBeenCalledWith('/api/log/reveal', { method: 'POST' });
  });
  // @req FR:reactor/queue-feed/fresh.@http.status
  it('reads the read status from /api/status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ ownOnly: true }) })));
    expect(await httpHost().status!()).toEqual({ ownOnly: true });
  });
  // @req FR:reactor/app/host.autopilot.@http
  it('reads the queue with no focus route, and asks /api/autopilot with the repos', async () => {
    const f = vi.fn(async (u: string) => ({ ok: true, status: 200, json: async () => (u.startsWith('/api/autopilot') ? { missing: ['o/off'], label: { name: 'L', color: '000000', description: 'd' } } : { v: 1, rows: [] }) }));
    vi.stubGlobal('fetch', f);
    const h = httpHost();
    await h.queue();
    expect(f.mock.calls.map((c) => c[0])).toEqual(['/api/queue']);
    expect((await h.autopilot!(['o/on', 'o/off'])).missing).toEqual(['o/off']);
    expect(f).toHaveBeenLastCalledWith('/api/autopilot?repos=o%2Fon%2Co%2Foff');
    await h.enableAutopilot!('o/off');
    expect(f).toHaveBeenLastCalledWith('/api/autopilot', { method: 'POST', body: '{"repo":"o/off"}' });
  });
  // @req FR:reactor/app/host.bridge
  it('opens through the shell bridge when there is one', () => {
    const open = vi.fn();
    vi.stubGlobal('reactor', { open });
    httpHost().open('https://github.com/a/b/pull/1');
    expect(open).toHaveBeenCalledWith('https://github.com/a/b/pull/1');
  });
  // @req FR:reactor/app/host.bridge.external
  it('passes the external choice to the shell bridge', () => {
    const open = vi.fn();
    vi.stubGlobal('reactor', { open });
    httpHost().open('https://github.com/a/b/pull/1', { external: true });
    expect(open).toHaveBeenCalledWith('https://github.com/a/b/pull/1', { external: true });
  });
  // @req FR:reactor/board-page/read.web
  // @req FR:reactor/app/host.bridge.open
  it('falls back to a new tab without the shell, so a link is never dead', () => {
    const w = vi.fn();
    vi.stubGlobal('reactor', undefined);
    vi.stubGlobal('open', w);
    httpHost().open('https://github.com/a/b/pull/1');
    expect(w).toHaveBeenCalledWith('https://github.com/a/b/pull/1', '_blank', 'noopener');
  });
  // @req FR:reactor/app/host.bridge.state
  // @req FR:reactor/app/host.bridge.pane
  it('gives the page the pane only when the shell has one', () => {
    vi.stubGlobal('reactor', undefined);
    expect(httpHost().pane).toBeUndefined();
    const pane = vi.fn();
    const off = vi.fn();
    const onPane = vi.fn(() => off);
    vi.stubGlobal('reactor', { open: vi.fn(), pane, onPane });
    const p = httpHost().pane!;
    p.command({ type: 'back' });
    expect(pane).toHaveBeenCalledWith({ type: 'back' });
    const fn = vi.fn();
    expect(p.onState(fn)).toBe(off);
    expect(onPane).toHaveBeenCalledWith(fn);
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

describe('httpHost post', () => {
  // @req FR:reactor/board-page/notify.action
  it('posts to a route the host named, with a JSON body, and answers the JSON', async () => {
    const f = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ open: 'cloud-setup', repo: 'o/r' }) }));
    vi.stubGlobal('fetch', f);
    expect(await httpHost().post!('/api/driver/prompts/setup%3Ao%2Fr', { choice: 'setup' })).toEqual({ open: 'cloud-setup', repo: 'o/r' });
    expect(f).toHaveBeenCalledWith('/api/driver/prompts/setup%3Ao%2Fr', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"choice":"setup"}' });
  });
  // @req FR:reactor/board-page/notify.action
  it('refuses a path that is not a route of this host, and throws the host message on a refusal', async () => {
    const f = vi.fn(async () => ({ ok: false, status: 409, json: async () => ({ message: 'Auto-sweep is not paused, so there is nothing to resume.' }) }));
    vi.stubGlobal('fetch', f);
    await expect(httpHost().post!('https://example.com/api/x')).rejects.toThrow('not a route');
    await expect(httpHost().post!('/api/../x')).rejects.toThrow('not a route');
    expect(f).not.toHaveBeenCalled();
    await expect(httpHost().post!('/api/driver/resume')).rejects.toThrow('Auto-sweep is not paused, so there is nothing to resume.');
  });
});

describe('httpHost actions', () => {
  // @req FR:reactor/actions/set.@http
  // @req FR:reactor/actions/comment.@http
  it('puts and deletes an action and a comment on the PR route', async () => {
    const f = vi.fn(async () => ({ ok: true, status: 204, json: async () => ({}) }));
    vi.stubGlobal('fetch', f);
    const h = httpHost();
    await h.setAction('o/r#5', { kind: 'review' });
    await h.setAction('o/r#5', null);
    await h.setComment('o/r#5', 'rebase');
    await h.setComment('o/r#5', null);
    expect(f.mock.calls).toEqual([
      ['/api/actions/o/r/5', { method: 'PUT', body: '{"kind":"review"}' }],
      ['/api/actions/o/r/5', { method: 'DELETE' }],
      ['/api/comments/o/r/5', { method: 'PUT', body: '{"text":"rebase"}' }],
      ['/api/comments/o/r/5', { method: 'DELETE' }],
    ]);
  });
  // @req FR:reactor/actions/set.kinds.autopilot
  it('throws the host message when a set is refused', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 409, json: async () => ({ message: 'Autopilot is off.' }) })));
    await expect(httpHost().setAction('o/r#5', { kind: 'autopilot' })).rejects.toThrow('Autopilot is off.');
  });
  // @req FR:reactor/actions/set.result
  it('sends a flag with its op and returns the answer of the host', async () => {
    const answer = { key: 'o/r#1', kind: 'stretch', added: true, message: 'Added.' };
    const f = vi.fn(async () => ({ ok: true, status: 200, json: async () => answer }));
    vi.stubGlobal('fetch', f);
    expect(await httpHost().setAction('o/r#1', { kind: 'stretch', op: 'add' })).toEqual(answer);
    expect(f).toHaveBeenCalledWith('/api/actions/o/r/1', { method: 'PUT', body: '{"kind":"stretch","op":"add"}' });
  });
  // @req FR:reactor/queue-feed/fresh.@http.state
  it('reads and saves the page state', async () => {
    const f = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ repos: ['a'] }) }));
    vi.stubGlobal('fetch', f);
    expect(await httpHost().state()).toEqual({ repos: ['a'] });
    await httpHost().saveState({ repos: ['a'] });
    expect(f).toHaveBeenLastCalledWith('/api/state', { method: 'PUT', body: '{"repos":["a"]}' });
  });
  // @req FR:reactor/app/host.state
  it('saves the page state through the state call the page makes', async () => {
    const f = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }));
    vi.stubGlobal('fetch', f);
    expect(await httpHost().state({ open: { paused: true } })).toEqual({ open: { paused: true } });
    expect(f).toHaveBeenLastCalledWith('/api/state', { method: 'PUT', body: '{"open":{"paused":true}}' });
  });
});
