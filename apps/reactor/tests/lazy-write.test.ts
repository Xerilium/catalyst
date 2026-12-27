import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flushLazy, pendingText, setLazyWrites, writeTextLazy } from '../src/host/atomic';
import { createSaver } from '../src/host/driver/saver';
import { watchStalls } from '../src/host/stall';

const settle = async (file: string) => { for (let i = 0; i < 200 && pendingText(file) !== undefined; i++) await new Promise((r) => setTimeout(r, 5)); };

describe('a state file written off the main loop', () => {
  beforeEach(() => setLazyWrites(true));
  afterEach(() => setLazyWrites(false));
  // @req NFR:reactor/sweep-driver/perf.stall
  it('returns before the disk flush, writes only the last text of a burst, and leaves no temp file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-lazy-'));
    const f = join(dir, 'a.json');
    writeTextLazy(f, 'one');
    expect(existsSync(f)).toBe(false);
    writeTextLazy(f, 'two'); writeTextLazy(f, 'three');
    expect(pendingText(f)).toBe('three');
    await settle(f);
    expect(readFileSync(f, 'utf8')).toBe('three');
    expect(readdirSync(dir)).toEqual(['a.json']);
  });
  // @req NFR:reactor/sweep-driver/perf.stall
  it('writes the waiting text at quit, and an older async write never replaces it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-lazy-'));
    const f = join(dir, 'b.json');
    writeTextLazy(f, 'old');
    writeTextLazy(f, 'new');
    flushLazy();
    expect(readFileSync(f, 'utf8')).toBe('new');
    await new Promise((r) => setTimeout(r, 80));
    expect(readFileSync(f, 'utf8')).toBe('new');
    expect(readdirSync(dir)).toEqual(['b.json']);
  });
  // @req NFR:reactor/sweep-driver/perf.stall
  it('keeps the main loop free while the saver writes a big file many times: no timer is late by 150 ms', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-lazy-'));
    const big = { runs: Array.from({ length: 3000 }, (_, i) => ({ id: `r${i}`, key: 'o/r#1', note: 'x'.repeat(60) })) };
    const stalls: number[] = [];
    const off = watchStalls({ write: (_e, f) => { stalls.push(f.ms as number); } });
    const s = createSaver(join(dir, 'runs.json'), { windowMs: 0 });
    for (let i = 0; i < 40; i++) { s.save({ ...big, i }); await new Promise((r) => setTimeout(r, 20)); }
    off();
    expect(Math.max(0, ...stalls)).toBeLessThan(150);
    flushLazy();
    expect(JSON.parse(readFileSync(join(dir, 'runs.json'), 'utf8')).i).toBe(39);
  });
});

describe('the text a lazy write holds', () => {
  // @req NFR:reactor/sweep-driver/perf.stall
  it('is the newest text while an older one lands, so a read in between never sees an older state', async () => {
    const { mkdtempSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { pendingText, setLazyWrites, writeTextLazy, flushLazy } = await import('../src/host/atomic');
    setLazyWrites(true);
    try {
      const file = join(mkdtempSync(join(tmpdir(), 'reactor-lazy-')), 'a.json');
      writeTextLazy(file, 'one');
      writeTextLazy(file, 'two');
      // While the first write lands and the second one starts, a read never sees the first text again.
      const seen: (string | undefined)[] = [];
      for (const t0 = Date.now(); Date.now() - t0 < 5000 && pendingText(file) !== undefined;) { seen.push(pendingText(file)); await new Promise((r) => setTimeout(r, 1)); }
      expect(seen).not.toContain('one');
      expect(readFileSync(file, 'utf8')).toBe('two');
      flushLazy();
    } finally { setLazyWrites(false); }
  });
});
