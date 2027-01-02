import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GROUP_ORDER, PARENT_ORDER, QUEUED_SUBS, parentOf, type GroupId } from '@xerilium/catalyst-queue/schema';
import { DECISION_SUBS } from '../src/board';
import { S, groupTitle } from '../src/strings';

/** The approved tree of the spec: each line of FR:groups.tree, as `Parent: a, b` or a lone group. */
function approved(): string[] {
  const lines = readFileSync(join(__dirname, '..', '..', '..', '.xe', 'features', 'reactor', 'queue', 'spec.md'), 'utf8').split('\n');
  const at = lines.findIndex((l) => l.includes('**FR:groups.tree**'));
  const out: string[] = [];
  for (const l of lines.slice(at + 1)) {
    if (/^  - \*\*FR:/.test(l)) break;
    const m = /^  - (.+)$/.exec(l);
    if (m) out.push(m[1]!.replace(/\s*\(`[^`]*`\)/g, '').trim());
  }
  return out;
}
/** A title with its emoji dropped, as the spec writes it. */
const plain = (s: string) => s.replace(/^[^\p{L}\p{N}]+/u, '').trim();

/** The tree the code shows: the same lines, from GROUP_ORDER, the parents, the Queued for AI subs, and the decision subs. */
function shown(): string[] {
  const out: string[] = [];
  const done = new Set<string>();
  for (const g of GROUP_ORDER) {
    const p = parentOf(g);
    if (p) {
      if (done.has(p)) continue;
      done.add(p);
      out.push(`${plain(groupTitle(p))}: ${GROUP_ORDER.filter((x) => parentOf(x) === p).map((x) => plain(groupTitle(x))).join(', ')}`);
    } else if (g === 'pending') out.push(`${plain(groupTitle(g))}: ${QUEUED_SUBS.map((s) => S[`qsub_${s}` as 'qsub_review']).join(', ')}`);
    else if (g === 'decision') out.push(`${plain(groupTitle(g))}: ${DECISION_SUBS.map((s) => S[`dsub_${s}` as 'dsub_questions']).join(', ')}`);
    else out.push(plain(groupTitle(g as GroupId)));
  }
  return out;
}

describe('the groups of the board', () => {
  // @req FR:reactor/queue/groups.tree
  it('are exactly the approved list of the spec: no group can be added, removed, or renamed without the spec changing', () => {
    expect(shown()).toEqual(approved());
  });
  // @req FR:reactor/queue/groups.tree
  it('keep their parents in the order of the spec, and take every label from the one table of strings', () => {
    expect(PARENT_ORDER.map((p) => plain(groupTitle(p)))).toEqual(['Needs review', 'Needs live test', 'Needs Autopilot', 'On hold', 'Waiting on others']);
    for (const id of [...GROUP_ORDER, ...PARENT_ORDER]) expect(S[`group_${id}` as 'group_pending'], id).toBeTruthy();
  });
});
