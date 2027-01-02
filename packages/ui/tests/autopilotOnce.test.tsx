import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { cardActions } from '../src/focus/actions';
import { GROUP_ORDER } from '@xerilium/catalyst-queue/schema';
import { appliedOf, offersAutopilot } from '../src/actionSets';
import { mk, rig, show } from './rig';

const labelled = () => mk(1, 'approval', { mine: true, applied: ['autopilot'], autopilot: true }, { action: 'approve', labelActions: ['autopilot'] });
const bare = () => mk(2, 'approval', { mine: true }, { action: 'approve', labelActions: ['autopilot'] });
const inGroup = () => mk(3, 'autopilot', { mine: true }, { action: 'autopilot', labelActions: ['autopilot'] });
const draftBare = () => mk(4, 'autopilot-draft', { mine: true, draft: true }, { action: 'autopilot', labelActions: ['autopilot'] });
const paused = () => mk(5, 'paused', { mine: true }, { labelActions: ['autopilot'] });

describe('the Autopilot action is offered once, by one rule', () => {
  /** @req FR:reactor/board-page/act.autopilot.once */
  it('offers Autopilot for every PR of the owner without the label, in every group, draft or not, and for no other PR', () => {
    const bad: string[] = [];
    let n = 0;
    for (const group of GROUP_ORDER) for (const mine of [true, false]) for (const label of [false, true]) for (const draft of [false, true]) for (const loaded of [true, false]) {
      const detail = loaded ? { mine, draft, ...(label ? { applied: ['autopilot'], autopilot: true } : {}) } : undefined;
      const r = mk((n += 1), group, detail as never, { labelActions: ['autopilot'] });
      // A row whose detail has not loaded has no author and no label yet: it is the owner's, and it offers the action.
      const expected = (loaded ? mine : true) && !(loaded && label);
      if (offersAutopilot(r) !== expected) bad.push(`${group} mine=${mine} label=${label} draft=${draft} loaded=${loaded}`);
      if (appliedOf(r).includes('autopilot') === offersAutopilot(r) && (loaded || !expected)) bad.push(`applied ${group} ${mine} ${label} ${loaded}`);
    }
    expect(bad).toEqual([]);
    expect(offersAutopilot(paused())).toBe(true);
    expect(offersAutopilot(inGroup())).toBe(true);
  });
  /** @req FR:reactor/board-page/act.autopilot.once */
  it('keeps Autopilot out of the Focus card of a PR that has it, and keeps the primary of a draft without it', () => {
    for (const r of [labelled()]) {
      const { primary, alternatives } = cardActions(r, false);
      expect([primary, ...alternatives].map((a) => a.id)).not.toContain('autopilot');
    }
    expect(cardActions(draftBare(), false).primary.id).toBe('autopilot');
    expect(cardActions(bare(), false).alternatives.map((a) => a.id)).toContain('autopilot');
  });
  /** @req FR:reactor/board-page/act.autopilot.once */
  it('shows Autopilot in the row menu of every PR of the owner without it', async () => {
    const user = userEvent.setup();
    await show(rig([labelled(), bare(), inGroup()], { open: { approval: true, 'grp-needs-autopilot': true, autopilot: true } } as never, {}, { setAction: vi.fn(async () => undefined), actions: vi.fn(async () => ({ actions: [], comments: [] })) } as never));
    const has = async (n: number) => {
      const row = screen.getByRole('link', { name: String(n) }).closest('li') as HTMLElement;
      await user.click(within(row).getByRole('button', { name: 'Action' }));
      const found = screen.queryAllByRole('menuitem').some((m) => /^Autopilot$/.test(m.textContent ?? ''));
      await user.keyboard('{Escape}');
      return found;
    };
    expect(await has(1)).toBe(false);
    expect(await has(2)).toBe(true);
    expect(await has(3)).toBe(true);
  });
});
