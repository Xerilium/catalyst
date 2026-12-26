import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GroupId, QueueRow } from '../src/schema';
import { CLAIMS } from './claims-table';

// A read-only audit of the board the host wrote last. It runs only when REACTOR_LIVE_AUDIT is set, never in CI.
const file = join(process.env.REACTOR_DIR ?? join(homedir(), '.xe', 'reactor'), 'cache', 'queue.json');
// @req FR:reactor/queue/groups.claims
describe.skipIf(!process.env.REACTOR_LIVE_AUDIT || !existsSync(file))('the live board', () => {
  it('holds no row that contradicts the label of its group, and no PR with no group', () => {
    const rows = (JSON.parse(readFileSync(file, 'utf8')) as { rows: QueueRow[] }).rows;
    const bad = rows.filter((r) => { const c = CLAIMS[r.group as GroupId]; return (c && !c(r)) || !r.group; }).map((r) => `${r.repo}#${r.number} in ${r.group}`);
    expect(bad).toEqual([]);
  });
});
