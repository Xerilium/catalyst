import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const whole = vi.fn();
vi.mock('node:fs', async (real) => {
  const fs = await real<typeof import('node:fs')>();
  return { ...fs, readFileSync: (...a: Parameters<typeof fs.readFileSync>) => { whole(a[0]); return fs.readFileSync(...a); } };
});

describe('the output file of a run', () => {
  // @req NFR:reactor/sweep-driver/perf.output
  it('is read from the last offset, never whole', async () => {
    const { readFrom } = await import('../src/host/driver/runner');
    const file = join(mkdtempSync(join(tmpdir(), 'reactor-out-')), 'run.jsonl');
    writeFileSync(file, 'one\ntwo\n');
    expect(readFrom(file, 4).toString()).toBe('two\n');
    expect(readFrom(file, 8).length).toBe(0);
    expect(readFrom(`${file}.gone`, 0).length).toBe(0);
    expect(whole).not.toHaveBeenCalledWith(file);
  });
});
