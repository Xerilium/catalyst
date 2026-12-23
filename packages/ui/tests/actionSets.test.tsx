import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { actionSet, replySet } from '@xerilium/catalyst-queue/question';
import { mk, rig, show } from './rig';

const assist = (key: string) => actionSet(key, { action: 'assist', ask: 'Fix the Catalyst build in FH', context: 'The build fails.', doLabel: 'Fix the build', doConsequence: 'An AI session fixes the build.' });
const q = (d: object) => ({ ask: 'x', tag: 'Fix', ...d });

// @req FR:reactor/decisions/structured.actions
describe('decisions with an action go through the interview', () => {
  // @req FR:reactor/decisions/structured.actions.assist
  it('runs Assist on the PR when the first option is confirmed', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => undefined);
    await show(rig([mk(1, 'decision', q({ question: assist('acme/app#1') }))], { open: { decision: true } } as never, {}, { setAction } as never));
    await user.click(screen.getByRole('button', { name: 'Answer' }));
    const dlg = screen.getByRole('dialog', { name: 'Answer' });
    expect(within(dlg).getByText(/An AI session fixes the build/)).toBeInTheDocument();
    await user.click(within(dlg).getByRole('button', { name: 'Next' }));
    await user.click(within(dlg).getByRole('button', { name: 'Submit' }));
    await vi.waitFor(() => expect(setAction).toHaveBeenCalledWith('acme/app#1', expect.objectContaining({ kind: 'assist' })));
  });
  it('does nothing when the owner picks Leave it as it is', async () => {
    const user = userEvent.setup();
    const setAction = vi.fn(async () => undefined);
    await show(rig([mk(1, 'decision', q({ question: assist('acme/app#1') }))], { open: { decision: true } } as never, {}, { setAction } as never));
    await user.click(screen.getByRole('button', { name: 'Answer' }));
    await user.click(screen.getByRole('radio', { name: /Leave it as it is/ }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: 'Answer' })).toBeNull());
    expect(setAction).not.toHaveBeenCalled();
  });
  // @req FR:reactor/decisions/structured.actions.reply
  it('saves the reply of the owner as the comment of the PR', async () => {
    const user = userEvent.setup();
    const setComment = vi.fn(async () => undefined);
    await show(rig([mk(1, 'decision', q({ question: replySet('acme/app#1', 'Should it try a different way?') }))], { open: { decision: true } } as never, {}, { setComment } as never));
    await user.click(screen.getByRole('button', { name: 'Answer' }));
    await user.click(screen.getByRole('radio', { name: /Reply to the AI/ }));
    await user.type(screen.getByRole('textbox', { name: /Other/ }), 'Use a rebase');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    await vi.waitFor(() => expect(setComment).toHaveBeenCalledWith('acme/app#1', expect.stringContaining('Use a rebase')));
  });
});
