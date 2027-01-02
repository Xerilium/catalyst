import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createBlockWatch } from '../src/host/blockwatch';
import { watchStalls } from '../src/host/stall';

// @req NFR:reactor/sweep-driver/perf.stall.attribution
describe('the block watch', () => {
  const rig = () => { let t = 0; const logs: { event: string; fields: Record<string, unknown> }[] = []; const w = createBlockWatch({ write: (event, fields) => logs.push({ event, fields }) }, { now: () => t }); return { w, logs, tick: (ms: number) => { t += ms; } }; };

  it('logs a sync section of 25 ms or more as host.block with its name, and a faster one never', () => {
    const r = rig();
    expect(r.w.timed('fast', () => { r.tick(24); return 7; })).toBe(7);
    expect(r.logs).toEqual([]);
    expect(r.w.timed('board.build', () => { r.tick(60); return 'x'; }, 1234)).toBe('x');
    expect(r.logs).toEqual([{ event: 'host.block', fields: { op: 'board.build', ms: 60, bytes: 1234 } }]);
  });
  it('rate-limits the log to 30 lines a minute, and names the slowest operations of a window', () => {
    const r = rig();
    for (let i = 0; i < 50; i++) r.w.timed(`op${i}`, () => r.tick(30 + i));
    expect(r.logs).toHaveLength(30);
    expect(r.w.top(100_000, 2)[0]!.op).toBe('op49');
  });
  it('wraps sync fs calls and JSON with the same results, names a file without its folder, and puts everything back', () => {
    const r = rig();
    const dir = mkdtempSync(join(tmpdir(), 'reactor-bw-'));
    const f = join(dir, 'state.json');
    const mod: Record<string, unknown> = { writeFileSync, readFileSync, notSync: 5 };
    const json = { parse: JSON.parse, stringify: JSON.stringify } as unknown as JSON;
    const orig = [mod.writeFileSync, json.parse];
    const undo = r.w.patch({ fs: mod }, json);
    expect(mod.writeFileSync).not.toBe(orig[0]);
    (mod.writeFileSync as typeof writeFileSync)(f, JSON.stringify({ a: [1, 2] }));
    expect(json.parse((mod.readFileSync as typeof readFileSync)(f, 'utf8'))).toEqual({ a: [1, 2] });
    expect(() => (mod.readFileSync as typeof readFileSync)(join(dir, 'none'))).toThrow(/ENOENT/);
    expect(mod.notSync).toBe(5);
    undo();
    expect([mod.writeFileSync, json.parse]).toEqual(orig);
  });
  it('names a slow call by function and file name only', () => {
    const r = rig();
    const mod: Record<string, unknown> = { slowSync: (_p: string) => { r.tick(40); return 1; } };
    r.w.patch({ fs: mod }, { parse: JSON.parse, stringify: JSON.stringify } as unknown as JSON);
    (mod.slowSync as (p: string) => number)('/home/someone/.xe/reactor/runs.json');
    expect(r.logs[0]!.fields.op).toBe('fs.slowSync runs.json');
  });
  it('puts the blockers in the stall line', () => {
    const r = rig();
    const lines: Record<string, unknown>[] = [];
    let t = 0; let fn: () => void = () => undefined;
    watchStalls({ write: (_e, f) => lines.push(f) }, { now: () => t, every: (f) => { fn = f; return () => undefined; }, blame: () => r.w.top(1000) });
    r.w.timed('fs.writeFileSync runs.json', () => r.tick(300));
    t = 50; fn(); t = 400; fn();
    expect(lines).toEqual([{ ms: 300, top: [{ op: 'fs.writeFileSync runs.json', ms: 300 }] }]);
  });
});
