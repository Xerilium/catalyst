import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ChildProcess } from 'node:child_process';
import { cleanOrphanScans, createDiskMeter, SCAN_FRESH_MS } from '../src/host/driver/disk';

const dir = tmpdir();
/** A fake child: only `once` and `kill`. */
const child = () => Object.assign(new EventEmitter(), { kill: () => true }) as unknown as ChildProcess;

function rig(over: { fail?: boolean } = {}) {
  let t = 1_000_000;
  const calls: string[] = [];
  const gates: (() => void)[] = [];
  const logs: Record<string, unknown>[] = [];
  const m = createDiskMeter({
    now: () => t, log: (_e, f) => logs.push(f),
    du: (dirs, _ms, onChild) => { calls.push(dirs.join('+')); onChild(child()); return new Promise((ok, no) => gates.push(() => (over.fail ? no(new Error('too long')) : ok(`1024\t${dirs[0]}\n`)))); },
  });
  return { m, calls, gates, logs, advance: (ms: number) => { t += ms; } };
}

// @req FR:reactor/sweep-driver/monitor.storage.scan
describe('the disk meter', () => {
  it('runs one scan at a time: a second folder waits and the same folder shares the scan', async () => {
    const x = rig();
    const a = x.m.kb([dir]); const a2 = x.m.kb([dir]);
    const b = x.m.kb([process.cwd()]);
    await Promise.resolve(); await Promise.resolve();
    expect(x.calls).toEqual([dir]);
    x.gates[0]!(); expect(await a).toBe(1024); expect(await a2).toBe(1024);
    await Promise.resolve(); await Promise.resolve();
    expect(x.calls).toEqual([dir, process.cwd()]);
    x.gates[1]!(); expect(await b).toBe(1024);
  });
  it('answers a fresh value at once and a stale one at once while it scans again in the background', async () => {
    const x = rig();
    const first = x.m.kb([dir]); await Promise.resolve(); await Promise.resolve(); x.gates[0]!(); await first;
    expect(await x.m.kb([dir])).toBe(1024);
    expect(x.calls).toHaveLength(1);
    x.advance(SCAN_FRESH_MS + 1);
    expect(await x.m.kb([dir])).toBe(1024);
    await Promise.resolve(); await Promise.resolve();
    expect(x.calls).toHaveLength(2);
  });
  it('keeps the last good value when a scan runs past its limit, and logs the duration', async () => {
    const x = rig();
    const ok = x.m.kb([dir]); await Promise.resolve(); await Promise.resolve(); x.gates[0]!(); await ok;
    const bad = rig({ fail: true });
    const p = bad.m.kb([dir]); await Promise.resolve(); await Promise.resolve(); bad.gates[0]!();
    expect(await p).toBe(0);
    expect(bad.logs[0]).toMatchObject({ outcome: 'failed', error: 'too long' });
    expect(x.logs[0]).toMatchObject({ outcome: 'done', dirs: 1 });
  });
  it('kills the scans it started at exit, and only those', async () => {
    const x = rig();
    void x.m.kb([dir]); await Promise.resolve(); await Promise.resolve();
    expect(x.m.running()).toBe(1);
    expect(x.m.killAll()).toBe(1);
    expect(x.m.running()).toBe(0);
  });
});

// @req FR:reactor/sweep-driver/monitor.storage.scan.children
describe('a folder too big for one scan', () => {
  const tree = () => {
    const root = mkdtempSync(join(tmpdir(), 'reactor-du-'));
    for (const n of ['a', 'b', 'c']) mkdirSync(join(root, n));
    let t = 1_000_000;
    const calls: string[] = [];
    const logs: Record<string, unknown>[] = [];
    const m = createDiskMeter({
      now: () => t, log: (_e, f) => logs.push(f),
      du: async (dirs) => {
        calls.push(dirs.map((d) => basename(d)).join('+'));
        if (dirs[0] === root) throw new Error('The scan took too long and was stopped.');
        return dirs.map((d) => `100\t${d}\n`).join('');
      },
    });
    const settle = () => new Promise((ok) => setTimeout(ok, 20));
    return { root, m, calls, logs, settle, advance: (ms: number) => { t += ms; } };
  };

  it('scans each child folder after the whole scan is stopped, and adds them up', async () => {
    const x = tree();
    expect(await x.m.kb([x.root])).toBe(0);
    x.advance(SCAN_FRESH_MS + 1);
    expect(await x.m.kb([x.root])).toBe(0);
    await x.settle();
    expect(await x.m.kb([x.root])).toBe(300);
    expect(x.calls.slice(1)).toEqual(['a', 'b', 'c']);
    expect(await x.m.kb([join(x.root, 'b')])).toBe(100);
    expect(x.calls).toHaveLength(4);
    expect(x.logs.at(-1)).toMatchObject({ outcome: 'done', children: 3 });
    expect(x.logs).toHaveLength(2);
  });

  it('measures again only a child that changed, until a day passes', async () => {
    const x = tree();
    await x.m.kb([x.root]); x.advance(SCAN_FRESH_MS + 1); await x.m.kb([x.root]); await x.settle();
    x.calls.length = 0;
    utimesSync(join(x.root, 'b'), new Date(5_000_000), new Date(5_000_000));
    x.advance(SCAN_FRESH_MS + 1);
    await x.m.kb([x.root]); await x.settle();
    expect(x.calls).toEqual(['b']);
    x.calls.length = 0;
    x.advance(24 * 60 * 60_000);
    await x.m.kb([x.root]); await x.settle();
    expect(x.calls).toEqual(['a', 'b', 'c']);
  });
});

describe('the orphaned scans of an earlier instance', () => {
  it('stops a du of only Reactor folders whose parent is init, and nothing else', () => {
    const home = '/home/o/.xe/reactor';
    const ps = () => [
      ` 100     1 du -sk ${home}/worktrees ${home}/repos`,
      ` 101     1 du -sk /home/o/other`,
      ` 102   555 du -sk ${home}/worktrees`,
      ` 103     1 du -sk ${home}/worktrees /home/o/other`,
      ` 104     1 node app.js`,
    ].join('\n');
    const killed: number[] = [];
    expect(cleanOrphanScans(home, { ps, kill: (p) => killed.push(p) })).toEqual([100]);
    expect(killed).toEqual([100]);
  });
});

// @req FR:reactor/sweep-driver/monitor.storage.scan
describe('a slow first scan', () => {
  it('holds the caller only for the budget, answers unknown, and a failed scan is not repeated before the fresh time', async () => {
    let calls = 0;
    const m = createDiskMeter({ waitMs: 20, du: (_d, _ms, onChild) => { calls++; onChild(child()); return new Promise(() => undefined); } });
    const t0 = Date.now();
    expect(await m.kb([dir])).toBe(0);
    expect(Date.now() - t0).toBeLessThan(500);
    let t = 1_000_000;
    const f = createDiskMeter({ now: () => t, du: async () => { calls++; throw new Error('too long'); } });
    expect(await f.kb([dir])).toBe(0);
    const before = calls;
    t += 1000;
    await f.kb([dir]);
    expect(calls).toBe(before);
  });
});
