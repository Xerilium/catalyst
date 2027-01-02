import { describe, expect, it } from 'vitest';
import { buildQueue } from '../src/queue';
import { GROUP_ORDER, GROUP_TREE, LEGACY_GROUP_ID, QUEUED_SUBS, normalizeGroup, normalizeSub } from '../src/schema';
import { ctx, pr } from './helpers';

const AP = 'Status: 🤖 Autopilot';
const pick = <T>(xs: readonly T[], i: number): T => xs[i % xs.length]!;

describe('the approved groups', () => {
  // @req FR:reactor/queue/groups.tree
  it('hold no Held by someone, no Waiting on a gate, and no Merge sub-group', () => {
    expect(GROUP_ORDER).not.toContain('waiting-other');
    expect(GROUP_ORDER).not.toContain('waiting-gate');
    expect(Object.values(GROUP_TREE).flat()).not.toContain('waiting-other');
    expect(QUEUED_SUBS).toEqual(['running', 'review', 'update', 'checking', 'wip']);
  });
  // @req FR:reactor/queue/groups.tree.legacy
  it('read an id of an older saved list as its new leaf, and never write it', () => {
    expect(normalizeGroup('waiting-other')).toBe('changes');
    expect(normalizeGroup('waiting-gate')).toBe('pending');
    expect(normalizeGroup('waiting')).toBe('waiting');
    expect(normalizeGroup('nope')).toBeUndefined();
    expect(normalizeSub('merge')).toBe('update');
    expect(normalizeSub('review')).toBe('review');
    const rows = buildQueue([pr({ author: 'owner', assignees: ['other'] } as never)], ctx()).rows;
    for (const r of rows) expect(Object.keys(LEGACY_GROUP_ID)).not.toContain(r.group);
  });
  // @req FR:reactor/queue/groups.tree
  it('keep every PR of a generated board in exactly one leaf with a next action, none idle and none in Does not fit', () => {
    const prs = [];
    for (let i = 0; i < 400; i++) {
      const mine = i % 2 === 0;
      const labels = [...(i % 3 === 0 ? [AP] : []), ...(i % 11 === 0 ? ['Status: 🚧 WIP'] : []), ...(i % 17 === 0 ? ['Status: ⏸️ Paused'] : [])];
      prs.push(pr({
        number: i + 1,
        author: mine ? 'owner' : 'other',
        draft: i % 7 === 0,
        labels,
        assignees: i % 5 === 0 ? ['someone'] : [],
        requested: mine ? [] : ['owner'],
        mergeState: pick(['CLEAN', 'DIRTY', 'BEHIND', 'BLOCKED', 'UNSTABLE'] as const, i),
        checks: pick([[], [{ name: 'ci', state: 'pending', startedAt: '2026-11-12T11:55:00Z' }], [{ name: 'ci', state: 'failing' }]] as never[], i),
        reviews: i % 4 === 0 ? [{ author: pick(['owner', 'other', 'third'], i), state: 'APPROVED', commitOid: 'abc1234def' }] : [],
      } as never));
    }
    const rows = buildQueue(prs, ctx()).rows;
    const seen = new Set<string>();
    for (const r of rows) {
      const k = `${r.repo}#${r.number}`;
      expect(seen.has(k), `${k} twice`).toBe(false);
      seen.add(k);
      expect(GROUP_ORDER, `${k} in ${r.group}`).toContain(r.group);
      expect(r.group, `${k} idle`).not.toBe('fit');
      expect(r.action, k).toBeTruthy();
    }
  });
});
