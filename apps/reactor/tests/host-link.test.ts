import { describe, expect, it, vi } from 'vitest';
import { isolatedLink, type Child } from '../electron/host-link';
import { createRpc, pairPorts, type Rpc } from '../src/host/rpc';

/** A host process that lives in this test: its end of the line, and a way to stop it. */
const fakeHost = (mute = false) => {
  const [shellEnd, hostEnd] = pairPorts();
  const rpc: Rpc = createRpc(hostEnd);
  const exits: ((code: number | null) => void)[] = [];
  const seen: { init?: { secret: string; port: number; restarted: boolean }; calls: string[]; drain: boolean[]; metrics: number } = { calls: [], drain: [], metrics: 0 };
  rpc.on('init', (d) => { seen.init = d as never; if (!mute) rpc.emit('ready', { origin: 'http://127.0.0.1:4000', entry: 'http://127.0.0.1:4000/?k=s', port: 4000 }); });
  rpc.on('metrics', () => { seen.metrics++; });
  rpc.on('drain', (d) => seen.drain.push(!!d));
  for (const name of ['start', 'stop', 'close']) rpc.handle(name, () => { seen.calls.push(name); if (name === 'close') return new Promise(() => undefined); return undefined; });
  const child: Child = { port: shellEnd, onExit: (fn) => { exits.push(fn); }, kill: () => { for (const f of exits) f(null); } };
  return { child, rpc, seen, crash: (code = 1) => { for (const f of exits) f(code); } };
};

const flush = () => new Promise((ok) => setTimeout(ok, 10));

describe('the isolated host link', () => {
  // @req FR:reactor/app/host.isolated
  it('gets the address from the host, sends the secret over the line only, and reads the pushed state', async () => {
    const h = fakeHost();
    const log = vi.fn();
    const link = await isolatedLink({ spawn: () => h.child, secret: 'SECRET-1', log, metrics: () => ({ metrics: [], kinds: {} }), restart: () => undefined, every: () => () => undefined });
    expect(link.origin).toBe('http://127.0.0.1:4000');
    expect(link.entry).toContain('?k=');
    expect(h.seen.init?.secret).toBe('SECRET-1');
    expect(JSON.stringify(log.mock.calls)).not.toContain('SECRET-1');
    h.rpc.emit('state', { active: 3, sweeping: true });
    await flush();
    expect(link.activeRuns()).toBe(3);
    expect(link.sweeping()).toBe(true);
  });

  // @req FR:reactor/app/host.isolated
  it('starts the host again once with the same address and secret, then gives up on a second stop within a minute', async () => {
    const hosts: ReturnType<typeof fakeHost>[] = [];
    let t = 1_000_000;
    const log = vi.fn();
    const restarted = vi.fn();
    const gone = vi.fn();
    const link = await isolatedLink({ spawn: () => { const h = fakeHost(); hosts.push(h); return h.child; }, secret: 'S', log, metrics: () => ({ metrics: [], kinds: {} }), restart: () => undefined, restarted, gone, now: () => t, every: () => () => undefined });
    link.start();
    link.drain(true);
    await flush();
    hosts[0]!.crash(1);
    await flush();
    expect(hosts).toHaveLength(2);
    expect(hosts[1]!.seen.init).toMatchObject({ secret: 'S', port: 4000, restarted: true });
    expect(hosts[1]!.seen.calls).toContain('start');
    expect(hosts[1]!.seen.drain).toContain(true);
    expect(restarted).toHaveBeenCalledTimes(1);
    expect(link.activeRuns()).toBe(0);
    t += 30_000;
    hosts[1]!.crash(1);
    await flush();
    expect(hosts).toHaveLength(2);
    expect(gone).toHaveBeenCalledTimes(1);
    expect(log.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining(['host.exit', 'host.restarted', 'host.gone']));
    // A stop after a quiet minute starts the host again.
    expect(restarted).toHaveBeenCalledTimes(1);
  });

  // @req FR:reactor/app/host.isolated
  it('never starts the host again after a quit, and a host that never answers does not hold the quit', async () => {
    vi.useFakeTimers();
    const h = fakeHost();
    const restarted = vi.fn();
    const log = vi.fn();
    const link = await isolatedLink({ spawn: () => h.child, secret: 'S', log, metrics: () => ({ metrics: [], kinds: {} }), restart: () => undefined, restarted, stopMs: 1000, every: () => () => undefined });
    const closing = link.close();
    await vi.advanceTimersByTimeAsync(1500);
    await closing;
    expect(log.mock.calls.map((c) => c[0])).toContain('host.close.late');
    await vi.advanceTimersByTimeAsync(100);
    expect(restarted).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  // @req FR:reactor/app/host.isolated
  it('fails with a plain message when the host does not say it is ready', async () => {
    vi.useFakeTimers();
    const h = fakeHost(true);
    const p = isolatedLink({ spawn: () => h.child, secret: 'S', log: () => undefined, metrics: () => ({ metrics: [], kinds: {} }), restart: () => undefined, readyMs: 500, every: () => () => undefined }).catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(600);
    expect(await p).toBe('Reactor did not start in time. Quit and open it again.');
    vi.useRealTimers();
  });

  // @req FR:reactor/app/host.isolated
  it('pushes the process list to the host, and passes quit actions and catch-up requests', async () => {
    const h = fakeHost();
    let tick: () => void = () => undefined;
    const link = await isolatedLink({ spawn: () => h.child, secret: 'S', log: () => undefined, metrics: () => ({ metrics: [], kinds: {} }), restart: () => undefined, every: (fn) => { tick = fn; return () => undefined; } });
    await flush();
    const first = h.seen.metrics;
    tick();
    await flush();
    expect(h.seen.metrics).toBe(first + 1);
    const got: string[] = [];
    link.onQuitAction((a) => got.push(a));
    h.rpc.emit('quit-action', 'snooze');
    await flush();
    expect(got).toEqual(['snooze']);
  });
});

describe('the host code', () => {
  // @req FR:reactor/app/host.isolated
  it('imports nothing from electron, so the same build runs in the host process', async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const { join } = await import('node:path');
    const root = join(__dirname, '..', 'src', 'host');
    const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : []; });
    const bad = walk(root).filter((f) => /from 'electron'|require\('electron'\)/.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });
});

describe('the first start of the isolated host', () => {
  // @req FR:reactor/app/host.port
  it('asks the host for the port of the last start', async () => {
    const h = fakeHost();
    await isolatedLink({ spawn: () => h.child, secret: 'S', port: 51234, log: vi.fn(), metrics: () => ({ metrics: [], kinds: {} }), restart: () => undefined, every: () => () => undefined });
    expect(h.seen.init?.port).toBe(51234);
  });
});
