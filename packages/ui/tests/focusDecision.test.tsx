import { screen, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mk, rig, show } from './rig';

const decide = (n: number, d: Record<string, unknown> = {}) => mk(n, 'decision', {
  ask: 'Which base should Autopilot rebase onto?', problem: 'Two branches carry the same fix, so a rebase can drop one.', proposal: 'Rebase onto main keeps the history.',
  decision: { title: 'Which base should Autopilot rebase onto?', questions: [{ question: 'Which base should Autopilot rebase onto?', context: 'Two branches carry the same fix, so a rebase can drop one.', options: [{ label: 'Rebase onto main', action: 'reply' }, { label: 'Rebase onto release', action: 'reply' }], allowText: false }] },
  author: 'octo', ci: 'passing', files: 3, added: 4, deleted: 1, updatedAt: '2026-12-13T09:00:00Z', ...d,
}, { action: 'decide', minutes: 2 });
const go = async (rows: ReturnType<typeof decide>[], host: object = {}) => {
  const user = userEvent.setup();
  await show(rig(rows, { open: { decision: true } } as never, {}, { setAction: vi.fn(async () => undefined), confirm: vi.fn(async () => true), ...host } as never));
  await user.click(screen.getByTestId('focus-start'));
  return user;
};
afterEach(() => { vi.useRealTimers(); });

describe('the Focus card of a decision', () => {
  // @req FR:reactor/focus/card.decision
  it('heads the card with the question and explains it in the text under it, never Answer the question', async () => {
    await go([decide(1)]);
    expect(screen.getByTestId('focus-ask')).toHaveTextContent('Which base should Autopilot rebase onto?');
    expect(screen.getByTestId('focus-ask')).not.toHaveTextContent('Answer the question');
    expect(screen.getByTestId('focus-context-text')).toHaveTextContent('Two branches carry the same fix');
  });
  // @req FR:reactor/focus/card.decision.answers
  // @req FR:reactor/focus/path.options
  // @req FR:reactor/focus/path.options.confirm
  it('makes each option a radio, and a confirm button answers and resolves the decision', async () => {
    const user = await go([decide(1)]);
    const card = screen.getByTestId('focus-card');
    expect(within(card).getByRole('radio', { name: 'Rebase onto main' })).toBeInTheDocument();
    await user.click(within(card).getByRole('radio', { name: 'Rebase onto release' }));
    await user.click(within(card).getByTestId('focus-primary'));
    expect(await screen.findByTestId('focus-held-undo')).toBeInTheDocument();
  });
  // @req FR:reactor/focus/card.decision.answers
  // @req FR:reactor/decisions/card.shape
  it('shows no question card for a decision with no options', async () => {
    await go([decide(1, { decision: { title: 'Which base?', questions: [{ question: 'Which base should Autopilot rebase onto?', context: 'Two branches.', options: [], allowText: true }] } })]);
    expect(screen.queryByTestId('focus-dq')).toBeNull();
  });
  // @req FR:reactor/focus/card.decision.answers
  // @req FR:reactor/focus/card.decision.complete
  it('holds any number of questions and sends the answers together with one button', async () => {
    const user = await go([decide(1, { decision: { title: 'Which base?', questions: [
      { question: 'Which base?', context: 'Two branches.', options: [{ label: 'Main', action: 'reply' }, { label: 'Release', action: 'reply' }], allowText: false },
      { question: 'Squash the commits?', context: 'There are nine.', options: [{ label: 'Squash', action: 'reply' }, { label: 'Keep', action: 'reply' }], allowText: false },
      { question: 'Which label?', context: 'It may carry one.', options: [{ label: 'Bug', action: 'reply' }, { label: 'Chore', action: 'reply' }], allowText: false },
    ] } })]);
    const card = screen.getByTestId('focus-card');
    // The shared question card shows one question at a time, with progress.
    expect(within(card).getAllByRole('heading', { level: 3 })).toHaveLength(1);
    expect(within(card).getByText('Question 1 of 3')).toBeInTheDocument();
    await user.click(within(card).getByRole('radio', { name: 'Main' }));
    await user.click(within(card).getByRole('button', { name: 'Next' }));
    await user.click(within(card).getByRole('radio', { name: 'Keep' }));
    await user.click(within(card).getByRole('button', { name: 'Next' }));
    await user.click(within(card).getByRole('radio', { name: 'Chore' }));
    await user.click(card.querySelector<HTMLElement>('[data-primary]')!);
    expect(await screen.findByTestId('focus-held-undo')).toBeInTheDocument();
  });
  // @req FR:reactor/focus/review.facts
  // @req FR:reactor/focus/card.decision.details
  // @req FR:reactor/focus/path.details
  it('shows no Why you row, and keeps Size, Checks, Review, and Last activity collapsed after the answers', async () => {
    const user = await go([decide(1)]);
    const card = screen.getByTestId('focus-card');
    expect(card).not.toHaveTextContent('Why you');
    const det = within(card).getByRole('button', { name: 'Details' });
    expect(det).toHaveAttribute('aria-expanded', 'false');
    const answer = within(card).getByRole('radio', { name: 'Rebase onto main' });
    expect(answer.compareDocumentPosition(det) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(det);
    for (const f of ['size', 'checks', 'review', 'activity']) expect(card.querySelector(`[data-fact=${f}]`)).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Skip' })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Open the PR' })).toBeInTheDocument();
    void act;
  });
  // @req FR:reactor/focus/card.decision.answers
  // @req FR:reactor/focus/undo.hold.answer
  it('sends the chosen answer to the host after the hold, and not before', async () => {
    const setComment = vi.fn(async () => undefined);
    const user = await go([decide(1)], { setComment });
    await user.click(within(screen.getByTestId('focus-card')).getByRole('radio', { name: 'Rebase onto release' }));
    await user.click(screen.getByTestId('focus-card').querySelector<HTMLElement>('[data-primary]')!);
    expect(await screen.findByTestId('focus-held-undo')).toBeInTheDocument();
    expect(setComment).not.toHaveBeenCalled();
    await user.click(screen.getByTestId('focus-send-now'));
    expect(setComment).toHaveBeenCalledWith(expect.stringContaining('#1'), 'Which base should Autopilot rebase onto? Rebase onto release');
  });
  // @req FR:reactor/focus/undo.hold.answer
  it('posts no answer when the owner undoes the hold', async () => {
    const setComment = vi.fn(async () => undefined);
    const user = await go([decide(1)], { setComment });
    await user.click(within(screen.getByTestId('focus-card')).getByRole('radio', { name: 'Rebase onto main' }));
    await user.click(screen.getByTestId('focus-card').querySelector<HTMLElement>('[data-primary]')!);
    await user.click(await screen.findByTestId('focus-held-undo'));
    expect(setComment).not.toHaveBeenCalled();
  });
});
