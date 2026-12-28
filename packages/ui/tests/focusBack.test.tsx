import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { mk, rig, show } from './rig';

/**
 * Back returns to the card shown before, so a stray press never loses the PR under review.
 * @req FR:reactor/focus/back.show
 */
const step = (n: number) => mk(n, 'approval', {}, { action: 'approve', minutes: 1 });
const go = async () => {
  const user = userEvent.setup();
  const r = rig([step(1), step(2), step(3)], { open: { approval: true } } as never, {}, { setAction: vi.fn(async () => undefined), confirm: vi.fn(async () => true) } as never);
  await show(r);
  await user.click(screen.getByTestId('focus-start'));
  await screen.findByTestId('focus-card');
  return { user, r };
};
const pr = () => screen.getByTestId('focus-card').getAttribute('data-pr');
const back = () => screen.queryByTestId('focus-back-card');

describe('Back in Focus', () => {
  it('shows no Back on the first card', async () => {
    await go();
    expect(back()).toBeNull();
  });
  // @req FR:reactor/focus/back.history
  // @req FR:reactor/focus/back.unskip
  it('returns through skipped cards, one for each press, and takes the skip off', async () => {
    const { user } = await go();
    const first = pr();
    await user.click(screen.getByTestId('focus-skip'));
    const second = pr();
    await user.click(screen.getByTestId('focus-skip'));
    expect(pr()).not.toBe(second);
    await user.click(back()!);
    expect(pr()).toBe(second);
    await user.click(back()!);
    expect(pr()).toBe(first);
    expect(back()).toBeNull();
    // The skips are gone: the walk reaches both cards again.
    await user.click(screen.getByTestId('focus-skip'));
    expect(pr()).toBe(second);
  });
  // @req FR:reactor/focus/back.history
  it('returns after a move with the arrows', async () => {
    const { user } = await go();
    const first = pr();
    await user.keyboard('{Control>}{ArrowRight}{/Control}');
    await user.click(back()!);
    expect(pr()).toBe(first);
  });
  // @req FR:reactor/focus/back.held
  it('cancels a held action on the card it returns to, and says so', async () => {
    const { user } = await go();
    const first = pr();
    await user.click(screen.getByTestId('focus-primary'));
    expect(screen.getByTestId('focus-held-undo')).toBeInTheDocument();
    await user.click(back()!);
    expect(pr()).toBe(first);
    expect(screen.queryByTestId('focus-held-undo')).toBeNull();
    expect(screen.getByTestId('focus-back-note').textContent).toMatch(/was cancelled and not sent/);
  });
  // @req FR:reactor/focus/back.sent
  it('opens the PR and says why when the action was already sent, and goes further on the next press', async () => {
    const { user, r } = await go();
    await user.click(screen.getByTestId('focus-skip'));
    const second = pr();
    await user.click(screen.getByTestId('focus-primary'));
    await user.click(screen.getByTestId('focus-send-now'));
    const third = pr();
    await user.click(back()!);
    expect(pr()).toBe(third);
    expect(screen.getByTestId('focus-back-note').textContent).toMatch(/already sent/);
    expect(String((r.h.open as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0])).toContain(`/${second!.split('#')[1]}`);
    await user.click(back()!);
    await waitFor(() => expect(pr()).not.toBe(third));
  });
  // @req FR:reactor/focus/back.show
  it('is on the end summary, and returns to the last card', async () => {
    const { user } = await go();
    await user.click(screen.getByTestId('focus-skip'));
    await user.click(screen.getByTestId('focus-skip'));
    const last = pr();
    await user.click(screen.getByTestId('focus-skip'));
    expect(screen.getByTestId('focus-summary')).toBeInTheDocument();
    await user.click(back()!);
    expect(pr()).toBe(last);
  });
});
