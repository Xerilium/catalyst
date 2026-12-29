import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { QueueFacts } from '@xerilium/catalyst-queue/schema';
import { createTldr } from '../src/host/tldr';

const pr = (head = 'h1') => ({ url: 'https://github.com/o/r/pull/7', repo: 'o/r', number: 7, title: 'Drift checks', body: 'Adds checks.', headOid: head, checks: [{ name: 'ci', state: 'pass' }], files: [
  { path: '.xe/features/a/spec.md', additions: 30, deletions: 10 }, { path: 'src/a.ts', additions: 150, deletions: 20 }, { path: 'tests/a.test.ts', additions: 40, deletions: 0 },
] }) as unknown as QueueFacts;
const file = () => join(mkdtempSync(join(tmpdir(), 'reactor-tldr-')), 'tldr.json');
const FACTS = '40 spec lines, 210 code lines. Tests included and passing.';

// @req FR:reactor/focus/layout.question.plain.autopilot.draft
// @req FR:reactor/focus/layout.question.plain.autopilot.draft.cache
describe('the line of a draft PR', () => {
  it('writes the summary once for each head, with the cheapest model, and adds the facts', async () => {
    let head = 'h1';
    const complete = vi.fn(async () => 'Adds checks to reduce UI and spec drift.\n');
    const path = file();
    const make = () => createTldr({ facts: () => [pr(head)], complete, model: () => 'haiku', file: path });
    const t = make();
    expect(await t.get('o/r#7')).toBe(`Adds checks to reduce UI and spec drift. ${FACTS}`);
    await make().get('O/R#7');
    expect(complete).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledWith(expect.stringContaining('Drift checks'), 'haiku');
    head = 'h2';
    await t.get('o/r#7');
    expect(complete).toHaveBeenCalledTimes(2);
  });
  it('gives the facts alone when AI is unavailable, and nothing for a PR it does not know', async () => {
    const t = createTldr({ facts: () => [pr()], complete: async () => { throw new Error('no claude'); }, model: () => 'haiku', file: file() });
    expect(await t.get('o/r#7')).toBe(FACTS);
    expect(await t.get('o/r#8')).toBeUndefined();
  });
});
