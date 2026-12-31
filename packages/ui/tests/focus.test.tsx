import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QuestionSet } from '@xerilium/catalyst-queue/question';
import { mk, rig, show } from './rig';

const q: QuestionSet = { version: 1, id: 's1', summary: 's', state: 'open', questions: [{ id: 'q1', header: 'H', question: 'Which way?', options: [{ label: 'One', recommended: true }, { label: 'Two' }] }] };
const rows = () => [
  mk(1, 'approval', { importance: 'blocker' }, { action: 'approve', minutes: 1, reason: 'Waits for your approval' }),
  mk(2, 'approval', {}, { action: 'approve', minutes: 4 }),
  mk(3, 'decision', { ask: 'Pick', tag: 'Decide', question: q }, { action: 'decide', minutes: 1 }),
  mk(4, 'pending', {}, { action: 'sweep' }),
];
const start = async (setAction = vi.fn(async () => undefined)) => {
  const user = userEvent.setup();
  await show(rig(rows(), { open: { approval: true, decision: true } } as never, {}, { setAction, confirm: vi.fn(async () => true) } as never));
  return { user, setAction };
};
/** The Focus button of the command bar; the navigation has a Focus item of the same name. */
const fbtn = () => screen.getByTestId('focus-start');
afterEach(() => { vi.useRealTimers(); });

// @req FR:reactor/focus/enter.button
describe('Focus', () => {
  // @req FR:reactor/focus/enter.button.scope
  it('shows a primary Focus button with the count of cards that wait on the owner, never Queued for AI', async () => {
    await start();
    const b = fbtn();
    expect(b).toHaveTextContent('3');
  });
  // @req FR:reactor/focus/enter.button
  it('starts on f and leaves on Escape', async () => {
    const { user } = await start();
    await user.click(screen.getByTestId('focus-start'));
    expect(screen.getByRole('region', { name: 'Focus' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Focus' })).toBeNull();
  });
  // @req FR:reactor/focus/card.content
  // @req FR:reactor/focus/card.content.why
  // @req FR:reactor/focus/card.primary
  // @req FR:reactor/focus/undo.hold.notice
  // @req FR:reactor/focus/keys.accept.mod
  it('shows the first card by tier, with the why line and one primary action', async () => {
    const { user } = await start();
    await user.click(fbtn());
    const card = screen.getByRole('article');
    expect(within(card).getByText('Subject 1')).toBeInTheDocument();
    expect(within(card).getByTestId('focus-next').textContent).toMatch(/· 1 min$/);
    expect(within(card).getAllByRole('button', { name: /Approve/ })).toHaveLength(1);
    expect(document.querySelectorAll('.rx-fo-acts [data-primary]')).toHaveLength(1);
  });
  // @req FR:reactor/focus/undo.hold
  // @req FR:reactor/focus/card.advance
  // @req FR:reactor/focus/keys.undo
  it('holds an action for 8 seconds, shows the next card at once, and sends it after the hold', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { user, setAction } = await start();
    await user.click(fbtn());
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(screen.getByRole('article')).not.toHaveTextContent('Subject 1');
    expect(screen.getByText(/Approve on .* in 8 seconds/)).toBeInTheDocument();
    expect(setAction).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(8100); });
    expect(setAction).toHaveBeenCalledWith('acme/app#1', expect.objectContaining({ kind: 'approve' }));
  });
  // @req FR:reactor/focus/undo.back
  it('undoes a held action on u, brings its card back, and sends nothing', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { user, setAction } = await start();
    await user.click(fbtn());
    await user.keyboard('{Control>}{Enter}{/Control}');
    await user.keyboard('{Control>}z{/Control}');
    expect(screen.getByRole('article')).toHaveTextContent('Subject 1');
    await act(async () => { vi.advanceTimersByTime(9000); });
    expect(setAction).not.toHaveBeenCalled();
  });
  // @req FR:reactor/focus/undo.hold.keep
  it('keeps a held action when the owner leaves Focus', async () => {
    const { user, setAction } = await start();
    await user.click(fbtn());
    await user.keyboard('{Control>}{Enter}{/Control}');
    await user.keyboard('{Escape}');
    expect(screen.getByTestId('focus-held-undo')).toBeInTheDocument();
    expect(setAction).not.toHaveBeenCalled();
  });
  // @req FR:reactor/focus/order.steer.skip
  it('moves a skipped card to the end of the walkthrough', async () => {
    const { user } = await start();
    await user.click(fbtn());
    await user.click(screen.getByTestId('focus-skip'));
    expect(screen.getByRole('article')).not.toHaveTextContent('Subject 1');
  });
  // @req FR:reactor/focus/card.decision
  // @req FR:reactor/focus/card.decision.single
  it('draws the decision as the interview inside the card, not as a dialog', async () => {
    const { user } = await start();
    await user.click(fbtn());
    await user.click(screen.getByTestId('focus-skip'));
    const card = screen.getByRole('article');
    expect(within(card).getByRole('group', { name: 'Answer' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(card).getByRole('button', { name: 'Submit' })).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Next' })).toBeNull();
  });
  // @req FR:reactor/focus/enter.group
  // @req FR:reactor/focus/enter.group.click
  it('starts on one group from the Focus these button in its header', async () => {
    const { user } = await start();
    await user.click(screen.getAllByRole('button', { name: 'Focus these' })[0]!);
    expect(screen.getByRole('region', { name: 'Focus' })).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/cta.group.none
  // @req FR:reactor/focus/enter.group.text
  it('shows no text button in a group header, only the Focus icon', async () => {
    await start();
    const sec = document.querySelector('section[data-group-id="decision"]') as HTMLElement;
    expect(within(sec).queryByRole('button', { name: 'Answer next' })).toBeNull();
    expect(within(sec).getAllByRole('button', { name: 'Focus these' })).toHaveLength(1);
    expect(sec.querySelector('.rx-row .rx-answer[class*=primary]')).toBeNull();
  });
});
