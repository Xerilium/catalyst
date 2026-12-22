import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { createAdopted, createBotAssigner, withHandoffs } from '../src/host/adopted';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const file = () => { const d = mkdtempSync(join(tmpdir(), 'adopted-')); dirs.push(d); return join(d, 'adopted.json'); };

// @req FR:reactor/queue/rows.adopted
describe('adopted and handed-off PRs', () => {
  it('keeps both sets in a file that survives a restart, by lower-case key, and ignores a bad entry', () => {
    const f = file();
    const a = createAdopted({ file: f });
    a.adopt('o/r#1', true); a.adopt('O/R#1', true); a.handOff('o/r#2', true); a.handOff('not a key', true);
    const b = createAdopted({ file: f });
    expect(b.adopted()).toEqual(['o/r#1']);
    expect(b.handedOff()).toEqual(['o/r#2', 'not a key'].slice(0, 1));
    b.adopt('o/R#1', false);
    expect(createAdopted({ file: f }).adopted()).toEqual([]);
  });
  // @req FR:reactor/actions/assign
  it('marks a handed-off row Assign back only while it is still with someone else', () => {
    const row = (n: number, assignee?: string) => ({ repo: 'o/r', number: n, detail: assignee ? { assignee } : {} }) as unknown as QueueRow;
    const a = createAdopted();
    a.handOff('o/r#1', true); a.handOff('o/r#2', true);
    const out = withHandoffs({ rows: [row(1, 'dev'), row(2), row(3, 'dev')] } as unknown as QueueList, a);
    expect(out.rows.map((r) => r.detail?.handedOff)).toEqual([true, undefined, undefined]);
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
