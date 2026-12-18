import { describe, expect, it } from 'vitest';
import { createKeyQueue, createStreams, type StreamLike } from '../src/renderer/streams';
import { mockCloudSetup } from '../src/host/driver/mock';

/** A scripted event stream: the test sends each event. No connection opens. */
function fakeOpen() {
  const opened: { url: string; fire(type: string, data: string): void; closed: boolean }[] = [];
  const open = (url: string): StreamLike => {
    const fns = new Map<string, ((e: { data: string }) => void)[]>();
    const s = { url, closed: false, fire: (type: string, data: string) => { for (const f of fns.get(type) ?? []) f({ data }); } };
    opened.push(s);
    return { addEventListener: (t, f) => { fns.set(t, [...(fns.get(t) ?? []), f]); }, close: () => { s.closed = true; } };
  };
  return { open, opened };
}

describe('the event streams of the page', () => {
  // @req FR:reactor/sweep-driver/cloud.setup.terminal.keys
  it('opens one stream per address for all its subscribers, and closes it after the last one leaves', () => {
    const f = fakeOpen();
    const listen = createStreams(f.open);
    const a: string[] = [];
    const b: string[] = [];
    const offA = listen('/api/events', ['change'], (t) => a.push(t));
    const offB = listen('/api/events', ['change'], (t) => b.push(t));
    expect(f.opened).toHaveLength(1);
    f.opened[0]!.fire('change', '{}');
    expect([a, b]).toEqual([['change'], ['change']]);
    offA();
    expect(f.opened[0]!.closed).toBe(false);
    offB();
    expect(f.opened[0]!.closed).toBe(true);
    listen('/api/events', ['change'], () => undefined);
    expect(f.opened).toHaveLength(2);
  });

  // @req FR:reactor/sweep-driver/cloud.setup.terminal.keys
  it('gives a later subscriber the terminal output so far and the last step, so the panel shows the trust question', () => {
    const f = fakeOpen();
    const listen = createStreams(f.open);
    const url = '/api/cloud/setup/events?repo=o%2Fr';
    listen(url, ['out', 'state'], () => undefined, { out: 'all', state: 'last' });
    const s = f.opened[0]!;
    s.fire('state', '"copy"');
    s.fire('out', '"Trust this folder?"');
    s.fire('state', '"trust"');
    s.fire('out', '" 1. Yes"');
    const late: [string, string][] = [];
    listen(url, ['out', 'state'], (t, d) => late.push([t, d]), { out: 'all', state: 'last' });
    expect(late).toEqual([['out', '"Trust this folder?"'], ['out', '" 1. Yes"'], ['state', '"trust"']]);
    expect(f.opened).toHaveLength(1);
  });
});

describe('the keys of the terminal panel', () => {
  // @req FR:reactor/sweep-driver/cloud.setup.terminal.keys
  it('sends one request at a time, in order, and joins the keys typed while one goes', async () => {
    const sent: string[] = [];
    let going = 0;
    let most = 0;
    const gates: (() => void)[] = [];
    const key = createKeyQueue(async (_repo, data) => { going++; most = Math.max(most, going); sent.push(data); await new Promise<void>((ok) => gates.push(ok)); going--; });
    const first = key('o/r', '1');
    void key('o/r', '2');
    void key('o/r', '\r');
    expect(sent).toEqual(['1']);
    gates.shift()!();
    await new Promise((r) => setTimeout(r, 0));
    expect(sent).toEqual(['1', '2\r']);
    gates.shift()!();
    await first;
    expect(most).toBe(1);
  });

  // @req FR:reactor/sweep-driver/cloud.setup.terminal.keys
  it('keeps sending after a request fails', async () => {
    const sent: string[] = [];
    const key = createKeyQueue(async (_repo, data) => { sent.push(data); if (data === 'x') throw new Error('gone'); });
    await key('o/r', 'x');
    await key('o/r', 'y');
    expect(sent).toEqual(['x', 'y']);
  });
});

describe('the scripted cloud setup of the mock host', () => {
  // @req FR:reactor/sweep-driver/cloud.setup.terminal
  it('runs a shell script in place of claude, and starts no claude', () => {
    const calls: { cmd: string; args: string[] }[] = [];
    const m = mockCloudSetup({ get: () => ({ sessions: [], repos: {} }), setRepo: () => undefined }, '/tmp/none');
    const pty = m.wrap((cmd, args) => { calls.push({ cmd, args }); return { onData: () => undefined, onExit: () => undefined, write: () => undefined, resize: () => undefined, kill: () => undefined }; })!;
    pty('claude', [], { cwd: '/tmp/none/o/r', env: {}, cols: 80, rows: 24 });
    expect(calls[0]!.cmd).toBe('/bin/sh');
    expect(calls[0]!.args.join(' ')).toMatch(/trust/);
    expect(calls.some((c) => c.cmd === 'claude')).toBe(false);
    expect(m.wrap(undefined)).toBeUndefined();
  });
});
