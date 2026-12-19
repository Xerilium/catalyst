import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDecisions } from '../src/host/decisions';

const raise = { key: 'o/r#4', kind: 'wrong-catalyst' as const, tag: 'Fix Catalyst', ask: 'Replace it', problem: 'Wrong package.', proposal: 'Use @xerilium/catalyst.' };

describe('decisions', () => {
  // @req FR:reactor/sweep-driver/decision
  it('keeps one decision for each PR, saves it to a file, and gives it up as a report only while it waits', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'reactor-dec-')), 'decisions.json');
    const a = createDecisions({ file, now: () => new Date('2026-12-17T10:00:00Z') });
    a.raise(raise);
    a.raise({ ...raise, problem: 'Again.' });
    expect(a.list()).toHaveLength(1);
    expect(a.list()[0]).toMatchObject({ at: '2026-12-17T10:00:00.000Z', problem: 'Again.' });
    expect(createDecisions({ file }).open('O/R#4')).toBeDefined();
    a.answer('o/r#4');
    expect(a.open('o/r#4')).toBeUndefined();
    expect(a.reports().size).toBe(0);
    a.reopen('o/r#4');
    expect([...a.reports().keys()]).toEqual(['https://github.com/o/r/pull/4']);
    a.clear('o/r#4');
    expect(createDecisions({ file }).list()).toEqual([]);
  });
});
