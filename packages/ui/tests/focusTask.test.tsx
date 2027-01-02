import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Followup } from '@xerilium/catalyst-queue/followups';
import { mk, rig, show } from './rig';

const task: Followup = { id: 'aaaaaaaaaaaa', repo: 'xerilium/catalyst', kind: 'pr', title: 'Read the labels once', brief: 'The sweep reads the labels twice for each PR.\nChange src/resources/skills/pr-sweep to read them once.', sources: [{ pr: 'acme/api#7', origin: 'report' }], state: 'waiting', at: '2026-12-13T12:00:00Z' };
const go = async () => {
  const user = userEvent.setup();
  const followupAct = vi.fn(async () => undefined);
  await show(rig([mk(1, 'approval', {}, { repo: 'acme/api' })], {}, {}, { followups: vi.fn(async () => [task]), followupAct, onRuns: () => () => undefined, chat: {} } as never));
  await screen.findByText('Needs decision');
  await user.click(screen.getByTestId('focus-start'));
  const dlg = screen.queryByTestId('pre-focus');
  if (dlg) await user.click(within(dlg).getByTestId('pre-start'));
  return { user, followupAct, card: await screen.findByTestId('focus-card') };
};

// @req FR:reactor/focus/card.task
describe('a suggested task in Focus', () => {
  it('names the target repo, its kind once, and its title once, with no PR number and no agent', async () => {
    const { card } = await go();
    expect(within(card).getByTestId('focus-ref')).toHaveTextContent(/^catalyst$/);
    expect(card.textContent!.match(/Suggested task/g)).toHaveLength(1);
    expect(card.textContent!.match(/Read the labels once/g)).toHaveLength(1);
    expect(card.textContent).not.toMatch(/\b0\b|Needs decision|Offline/);
    expect(within(card).queryByTestId('focus-agent')).toBeNull();
    expect(within(card).getByTestId('focus-summary')).toHaveTextContent('The sweep reads the labels twice');
    expect(within(card).getByRole('button', { name: 'Details' })).toBeInTheDocument();
  });
  it('starts in one click', async () => {
    const { user, followupAct, card } = await go();
    await user.click(within(card).getByRole('button', { name: 'Start' }));
    await vi.waitFor(() => expect(followupAct).toHaveBeenCalledWith(task.id, 'start', undefined), { timeout: 15000 });
  }, 20000);
});
