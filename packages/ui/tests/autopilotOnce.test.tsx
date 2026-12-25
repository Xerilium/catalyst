import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { cardActions } from '../src/focus/actions';
import { appliedOf, offersAutopilot } from '../src/actionSets';
import { mk, rig, show } from './rig';

const labelled = () => mk(1, 'approval', { mine: true, applied: ['autopilot'], autopilot: true }, { action: 'approve', labelActions: ['autopilot'] });
const bare = () => mk(2, 'approval', { mine: true }, { action: 'approve', labelActions: ['autopilot'] });
const inGroup = () => mk(3, 'autopilot', { mine: true, autopilot: true }, { action: 'autopilot', labelActions: ['autopilot'] });
const draftBare = () => mk(4, 'autopilot-draft', { mine: true, draft: true }, { action: 'autopilot', labelActions: ['autopilot'] });
const paused = () => mk(5, 'paused', { mine: true }, { labelActions: ['autopilot'] });

describe('the Autopilot action is offered once, by one rule', () => {
  /** @req FR:reactor/board-page/act.autopilot.once */
  it('offers Autopilot only for a PR without it that is not paused', () => {
    expect([labelled(), bare(), inGroup(), draftBare(), paused()].map(offersAutopilot)).toEqual([false, true, false, true, false]);
    expect(appliedOf(bare())).not.toContain('autopilot');
    expect(appliedOf(inGroup())).toContain('autopilot');
  });
  /** @req FR:reactor/board-page/act.autopilot.once */
  it('keeps Autopilot out of the Focus card of a PR that has it, and keeps the primary of a draft without it', () => {
    for (const r of [labelled(), inGroup()]) {
      const { primary, alternatives } = cardActions(r, false);
      expect([primary, ...alternatives].map((a) => a.id)).not.toContain('autopilot');
      expect(primary.then).toBeUndefined();
    }
    expect(cardActions(draftBare(), false).primary.id).toBe('autopilot');
    expect(cardActions(bare(), false).alternatives.map((a) => a.id)).toContain('autopilot');
  });
  /** @req FR:reactor/board-page/act.autopilot.once */
  it('shows Autopilot in the row menu of the PR without it and in no other', async () => {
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
    expect(await has(3)).toBe(false);
  });
});
