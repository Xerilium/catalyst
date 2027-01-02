import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { createBriefs } from '../src/host/briefs';

const row = (n: number, o: Record<string, unknown> = {}, group = 'review'): QueueRow => ({
  url: `https://github.com/o/r/pull/${n}`, repo: 'o/r', number: n, title: `T${n}`, action: 'review', reason: '', minutes: 1, collection: 'c', group,
  detail: { subject: `T${n}`, head: `h${n}`, talk: 1, preparing: true, ...o },
} as never);
const NOW = Date.parse('2026-12-20T12:00:00Z');
const rig = (rows: QueueRow[], file = join(mkdtempSync(join(tmpdir(), 'br-')), 'briefs.json')) => {
  const sent: { key: string; kind: string; lean?: boolean; command?: string }[] = [];
  const state = { rows };
  const make = () => createBriefs({ file, rows: () => state.rows, now: () => NOW, plan: async () => ({ repoClass: 'other', command: '/c review' }), dispatch: (i) => { sent.push(i); }, log: () => undefined });
  return { make, sent, state, file };
};

// @req FR:reactor/sweep-driver/brief.lazy
describe('the lazy brief pass', () => {
  it('asks one lean review for each of the next three cards with no brief, and none for the rest', async () => {
    const r = rig([1, 2, 3, 4, 5].map((n) => row(n)));
    await r.make().run();
    expect(r.sent).toHaveLength(3);
    expect(r.sent.every((s) => s.kind === 'review' && s.lean === true)).toBe(true);
  });
  it('skips a card that has a brief, and a PR no human waits on', async () => {
    const r = rig([row(1, { preparing: undefined, brief: 'b' }), row(2, {}, 'waiting'), row(3)]);
    await r.make().run();
    expect(r.sent.map((s) => s.key)).toEqual(['o/r#3']);
  });
  // @req FR:reactor/sweep-driver/brief.cache
  it('never asks again for the same head and last comment, also after a restart, and asks again when either changes', async () => {
    const r = rig([row(1)]);
    await r.make().run();
    await r.make().run();
    expect(r.sent).toHaveLength(1);
    r.state.rows = [row(1, { head: 'h1b' })];
    await r.make().run();
    expect(r.sent).toHaveLength(2);
    r.state.rows = [row(1, { head: 'h1b', talk: 2 })];
    await r.make().run();
    expect(r.sent).toHaveLength(3);
  });
});
