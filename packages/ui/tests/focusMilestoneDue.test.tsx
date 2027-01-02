import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { mk, rig, show } from './rig';

/**
 * Every card shows its milestone with the due date and the days left.
 * @req FR:reactor/focus/layout.context.due
 */
const go = async (milestone: { name: string; dueOn?: string }) => {
  const user = userEvent.setup();
  await show(rig([mk(1, 'approval', { milestone }, { action: 'approve', minutes: 1 }), mk(2, 'approval', { milestone: { name: 'other' } }, { action: 'approve', minutes: 1 })], { open: { approval: true } } as never, {}, { setAction: vi.fn(async () => undefined), confirm: vi.fn(async () => true) } as never));
  await user.click(screen.getByTestId('focus-start'));
  const pre = screen.queryByTestId('pre-start');
  if (pre) await user.click(pre);
  return screen.findByTestId('focus-milestone');
};

describe('the milestone line of a card', () => {
  it('shows the name with the due date and the days left', async () => {
    expect((await go({ name: 'v16', dueOn: '2026-12-25T00:00:00Z' })).textContent).toBe('v16 · Due Dec 25 – 12 days left');
  });
  it('shows the name alone with no due date', async () => {
    expect((await go({ name: 'v16' })).textContent).toBe('v16');
  });
});
