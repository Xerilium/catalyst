import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createSaver } from '../src/host/driver/saver';

// @req FR:reactor/sweep-driver/nfr.writes
describe('the saver of a state file', () => {
  const rig = (windowMs = 1000) => {
    let t = 0;
    const out: unknown[] = [];
    const s = createSaver(join(mkdtempSync(join(tmpdir(), 'saver-')), 'x.json'), { windowMs, now: () => t, write: (_f, d) => { out.push(d); } });
    return { s, out, at: (ms: number) => { t = ms; } };
  };
  it('writes the first change at once and skips a write with the same content', () => {
    const r = rig();
    r.s.save({ a: 1 }); r.s.save({ a: 1 });
    expect(r.out).toEqual([{ a: 1 }]);
  });
  it('turns many changes in one window into one write at the end, with the last content', () => {
    const r = rig();
    r.s.save({ a: 1 });
    for (let i = 2; i < 50; i++) { r.at(i * 10); r.s.save({ a: i }); }
    expect(r.out).toHaveLength(1);
    r.s.flush();
    expect(r.out).toEqual([{ a: 1 }, { a: 49 }]);
    r.s.flush();
    expect(r.out).toHaveLength(2);
  });
  it('writes at once again after the window, so a quiet file is never late', () => {
    const r = rig();
    r.s.save({ a: 1 }); r.at(1500); r.s.save({ a: 2 });
    expect(r.out).toEqual([{ a: 1 }, { a: 2 }]);
  });
  it('stays under a budget of 2 writes in a second of 100 changes, a real file at the end', () => {
    const dir = mkdtempSync(join(tmpdir(), 'saver-'));
    const file = join(dir, 'y.json');
    const s = createSaver(file);
    for (let i = 0; i < 100; i++) s.save({ i });
    s.flush();
    expect(s.writes()).toBeLessThanOrEqual(2);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ i: 99 });
  });
});
