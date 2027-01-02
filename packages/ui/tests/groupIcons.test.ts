import { describe, expect, it } from 'vitest';
import { GROUP_ORDER, GROUP_TREE, PARENT_ORDER } from '@xerilium/catalyst-queue/schema';
import { groupTitle } from '../src/strings';

// @req FR:reactor/board-page/open.groups
describe('board group icons', () => {
  it('gives every group that stands alone and every parent an icon, as the first character of its title', () => {
    const inTree = new Set(Object.values(GROUP_TREE).flat());
    const top = [...GROUP_ORDER.filter((g) => !inTree.has(g)), ...PARENT_ORDER];
    for (const id of top) expect(groupTitle(id), id).toMatch(/^\p{Extended_Pictographic}/u);
  });
});
