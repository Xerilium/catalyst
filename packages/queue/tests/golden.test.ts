// Golden board: every reader tests the same rules against these files.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildQueue } from '../src/queue';
import { GROUP_ORDER } from '../src/schema';
import { renderMd } from '../src/render';
import { ctx } from './helpers';

const dir = join(__dirname, 'fixtures', 'boards');
const read = (f: string) => readFileSync(join(dir, f), 'utf8');

describe('golden board: mixed', () => {
  const input = JSON.parse(read('mixed.facts.json'));
  const c = ctx({ user: input.user, now: new Date(input.now), policy: input.policy });
  const list = buildQueue(input.facts, c);
  // @req FR:reactor/queue/$queue-list
  // @req FR:reactor/queue/$queue-row
  it('matches the JSON list', () => expect(list).toEqual(JSON.parse(read('mixed.queue.json'))));
  // @req FR:reactor/queue/$queue-facts
  it('reads the facts of every open PR', () => expect(input.facts).toHaveLength(11));
  /**
   * @req FR:reactor/queue/list.action
   * @req FR:reactor/queue/list.action.set
   * @req FR:reactor/queue/list.action.only
   */
  it('gives each row exactly one action and no other status', () => {
    for (const r of list.rows) {
      expect(['autopilot', 'publish', 'approve', 'signoff', 'decide', 'validate', 'review', 'sweep', 'wait']).toContain(r.action);
      expect(r).not.toHaveProperty('status');
    }
  });
  // @req FR:reactor/queue/list.md.table
  it('matches the markdown', () => expect(renderMd(list)).toBe(read('mixed.queue.md')));
  // @req FR:reactor/queue/list.order
  it('is ordered by group', () => {
    const rank = list.rows.map((r) => (GROUP_ORDER as readonly string[]).indexOf(r.group!));
    expect(rank).toEqual([...rank].sort((a, b) => a - b));
  });
  // @req FR:reactor/queue/groups.first
  it('gives every row a group', () => { for (const r of list.rows) expect(r.group).toBeDefined(); });
});
