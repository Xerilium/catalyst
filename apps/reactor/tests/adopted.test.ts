import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { createAdopted, createBotAssigner, pruneHandoffs } from '../src/host/adopted';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const file = () => { const d = mkdtempSync(join(tmpdir(), 'adopted-')); dirs.push(d); return join(d, 'adopted.json'); };

// @req FR:reactor/queue/rows.adopted
describe('adopted and handed-off PRs', () => {
  it('keeps both sets in a file that survives a restart, by lower-case key, and ignores a bad entry', () => {
    const f = file();
    const a = createAdopted({ file: f, now: () => new Date('2026-12-22T10:00:00Z') });
    a.adopt('o/r#1', true); a.adopt('O/R#1', true); a.handOff('o/r#2', true, 'dev'); a.handOff('not a key', true, 'x'); a.handOff('o/r#3', true);
    const b = createAdopted({ file: f });
    expect(b.adopted()).toEqual(['o/r#1']);
    expect(b.handedOff()).toEqual([{ key: 'o/r#2', login: 'dev', at: '2026-12-22T10:00:00.000Z' }]);
    b.adopt('o/R#1', false); b.handOff('O/R#2', false);
    expect(createAdopted({ file: f }).adopted()).toEqual([]);
    expect(createAdopted({ file: f }).handedOff()).toEqual([]);
  });
  // @req FR:reactor/queue/groups.assignee.mark
  it('drops a mark when the PR left the list or the board no longer shows it handed off, and none while the list is stale', () => {
    const a = createAdopted();
    a.handOff('o/r#1', true, 'dev'); a.handOff('o/r#2', true, 'dev'); a.handOff('o/r#3', true, 'dev');
    const row = (n: number, handedOff?: boolean) => ({ repo: 'o/r', number: n, detail: { handedOff } });
    const list = { rows: [row(1, true), row(2)] } as unknown as QueueList;
    expect(pruneHandoffs({ ...list, stale: true } as QueueList, a)).toEqual([]);
    expect(pruneHandoffs(list, a)).toEqual(['o/r#2', 'o/r#3']);
    expect(a.handedOff().map((h) => h.key)).toEqual(['o/r#1']);
  });
});

// @req FR:reactor/queue/rows.adopted.assign
describe('assigning adopted bot PRs', () => {
  const rows = (...n: number[]) => ({ rows: n.map((x) => ({ repo: 'o/r', number: x, detail: { adopted: 'bot' } })) }) as unknown as QueueList;
  it('tries each adopted bot PR once, three at a time, with the owner action, and never again after a refusal', async () => {
    const acts: string[] = [];
    const assign = createBotAssigner({ act: async (k, b) => { acts.push(`${k} ${(b as { kind: string }).kind}`); throw new Error('refused'); } });
    expect(assign(rows(1, 2, 3, 4))).toEqual(['o/r#1', 'o/r#2', 'o/r#3']);
    await Promise.resolve();
    expect(assign(rows(1, 2, 3, 4))).toEqual(['o/r#4']);
    expect(assign(rows(1, 2, 3, 4))).toEqual([]);
    expect(acts).toEqual(['o/r#1 assign-me', 'o/r#2 assign-me', 'o/r#3 assign-me', 'o/r#4 assign-me']);
  });
  it('skips a PR that is assigned to the owner or to someone else', () => {
    const assign = createBotAssigner({ act: async () => undefined });
    const l = { rows: [{ repo: 'o/r', number: 1, detail: { adopted: 'bot', assignedToMe: true } }, { repo: 'o/r', number: 2, detail: { adopted: 'bot', assignee: 'dev' } }] } as unknown as QueueList;
    expect(assign(l)).toEqual([]);
  });
});
