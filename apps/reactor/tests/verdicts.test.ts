import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildPrompt } from '../src/host/driver/safety';
import { createVerdicts, parseVerdict, VERDICT_PREFIX } from '../src/host/verdicts';
import type { Work } from '../src/host/driver/executor';

const work = (kind: Work['kind']): Work => ({ id: 'q1', key: 'o/r#7', kind, repoClass: 'catalyst', at: '' });

describe('the verdict of a review run', () => {
  // @req FR:reactor/sweep-driver/review.verdict.parse
  it('reads the last verdict line of the report, from the fixed set, in any case and with the usual spellings', () => {
    expect(parseVerdict(`Done.\n${VERDICT_PREFIX} approve`)).toEqual({ verdict: 'approve' });
    expect(parseVerdict(`x\n${VERDICT_PREFIX} Request-Changes  \n`)).toEqual({ verdict: 'request-changes' });
    expect(parseVerdict(`${VERDICT_PREFIX} changes\nmore\n${VERDICT_PREFIX} wait`)).toEqual({ verdict: 'wait' });
    expect(parseVerdict(`${VERDICT_PREFIX} request changes`)).toEqual({ verdict: 'request-changes' });
    expect(parseVerdict(`${VERDICT_PREFIX} escalate`)).toEqual({ verdict: 'escalate' });
    expect(parseVerdict(`${VERDICT_PREFIX} publish`)).toEqual({ verdict: 'publish' });
  });
  // @req FR:reactor/sweep-driver/review.verdict.parse
  it('keeps a free-text verdict as unknown, and answers nothing when the report has no verdict line', () => {
    expect(parseVerdict(`${VERDICT_PREFIX} looks mostly fine to me`)).toEqual({ verdict: 'unknown', raw: 'looks mostly fine to me' });
    expect(parseVerdict('All good. approve')).toBeUndefined();
    expect(parseVerdict(undefined)).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/review.verdict.prompt
  it('asks a review run for the verdict line, and no other run', () => {
    expect(buildPrompt(work('review'))).toContain(`${VERDICT_PREFIX} <approve | request-changes | wait | escalate | publish>`);
    expect(buildPrompt(work('sweep'))).not.toContain(VERDICT_PREFIX);
    expect(buildPrompt(work('assist'))).not.toContain(VERDICT_PREFIX);
  });
  // @req FR:reactor/sweep-driver/review.verdict.store
  it('stores the verdict with the head it reviewed, keeps it across a restart, and hands it to the board as a report', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'reactor-verdict-')), 'verdicts.json');
    const v = createVerdicts({ file });
    expect(v.record('o/r#7', `${VERDICT_PREFIX} request-changes`, 'ABCDEF1234')).toBe('request-changes');
    expect(v.record('o/r#8', `${VERDICT_PREFIX} wait`, 'abcdef1')).toBe('wait');
    expect(v.record('o/r#9', `${VERDICT_PREFIX} escalate`, 'abcdef2')).toBe('escalate');
    expect(v.record('o/r#10', `${VERDICT_PREFIX} so so`, 'abcdef3')).toBe('unknown');
    expect(v.record('o/r#11', 'no line here', 'abcdef4')).toBeUndefined();
    expect(v.record('o/r#12', `${VERDICT_PREFIX} approve`, undefined)).toBeUndefined();
    const r = createVerdicts({ file }).reports();
    expect(r.get('https://github.com/o/r/pull/7')).toMatchObject({ verdict: 'changes', headSha: 'abcdef1234', state: 'reviewed', owner: 'none' });
    expect(r.get('https://github.com/o/r/pull/8')).toMatchObject({ verdict: 'wait' });
    expect(r.get('https://github.com/o/r/pull/9')).toMatchObject({ verdict: 'escalate', ask: expect.stringContaining('decision') });
    expect(r.get('https://github.com/o/r/pull/10')).toMatchObject({ verdict: 'unknown', ask: expect.stringContaining('so so') });
    expect(r.size).toBe(4);
  });
});
