import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { cardActions } from '../src/focus/actions';
import { mk, rig, show } from './rig';

// @req FR:reactor/focus/layout.question.plain.autopilot.draft.author
describe('who a draft card offers Autopilot to', () => {
  const offered = (mine: boolean) => {
    const c = cardActions(mk(1, 'autopilot-draft', { draft: true, mine }, { action: mine ? 'autopilot' : 'approve' }), false);
    return [c.primary, ...c.alternatives].map((a) => a.kind);
  };
  it('offers Autopilot on the PR of the owner only, and Approve on the PR of someone else only', () => {
    expect(offered(true)).toContain('autopilot');
    expect(offered(true)).not.toContain('approve');
    expect(offered(false)).toContain('approve');
    expect(offered(false)).not.toContain('autopilot');
  });
});

// @req FR:reactor/focus/layout.question.plain.autopilot.draft
describe('the card of a draft PR of the owner', () => {
  it('is headed Review and Autopilot and says what the PR does', async () => {
    const tldr = vi.fn(async () => 'Adds drift checks. 40 spec lines, 210 code lines. Tests included and passing.');
    const row = mk(1, 'autopilot-draft', { draft: true, mine: true }, { action: 'autopilot' });
    await show(rig([row], { open: { 'autopilot-draft': true } } as never, {}, { tldr } as never));
    await userEvent.setup().click(screen.getByTestId('focus-start'));
    const card = screen.getByTestId('focus-card');
    expect(within(card).getByTestId('focus-ask')).toHaveTextContent('Review and Autopilot');
    expect(await within(card).findByText(/Adds drift checks/)).toBeInTheDocument();
    expect(within(card).queryByTestId('focus-does')).toBeNull();
    expect(tldr).toHaveBeenCalledWith('acme/app#1');
    expect(within(card).queryByRole('button', { name: 'Approve' })).toBeNull();
  });
});
