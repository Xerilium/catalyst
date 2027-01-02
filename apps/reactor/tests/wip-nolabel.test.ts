import { describe, expect, it } from 'vitest';
import { createWip, NO_LABEL_MS } from '../src/host/driver/driver-wip';

describe('a repo with no WIP label', () => {
  // @req FR:reactor/sweep-driver/wip.nolabel
  it('is told once, tried no more for a while, and tried again after the time; a repo with the label is not held back', async () => {
    let t = 0;
    const calls: string[] = [];
    const notes: unknown[] = [];
    const logs: string[] = [];
    const wip = { label: () => 'WIP', drop: async () => undefined, ensure: async (k: string) => { calls.push(k); if (k.startsWith('o/none')) throw new Error('o/none has no label "WIP". Add the label to the repo first.'); return { added: true }; } };
    const w = createWip({ d: { values: () => ({}), registry: { update: () => undefined } as never, wip }, log: (e) => { logs.push(e); }, addNote: (n) => { notes.push(n); }, now: () => t });
    const run = (key: string) => w.wipOn({ id: key, key, kind: 'sweep', repoClass: 'other', at: '' } as never, { runId: 'r' } as never);
    for (let n = 1; n <= 5; n++) expect(await run(`o/none#${n}`)).toBe(false);
    expect(calls).toHaveLength(1);
    expect(notes).toHaveLength(1);
    // A missing label stops nothing, so the note informs and never reports a failure.
    expect(notes[0]).toMatchObject({ level: 'info', outcome: 'done', text: expect.stringContaining('works without it') });
    expect(logs).toEqual(['driver.wip']);
    await run('o/has#1');
    expect(calls).toHaveLength(2);
    t = NO_LABEL_MS + 1;
    await run('o/none#9');
    expect(calls).toHaveLength(3);
  });
});
