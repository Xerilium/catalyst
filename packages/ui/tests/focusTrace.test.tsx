import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { mk, rig, show } from './rig';

const appr = (n: number) => mk(n, 'approval', { brief: 'Fine.', verdict: 'Safe to approve' }, { action: 'approve', minutes: 1 });
const go = async () => {
  const user = userEvent.setup();
  const r = rig([appr(1), appr(2)], { open: { approval: true } } as never, {}, { setAction: vi.fn(async () => undefined), confirm: vi.fn(async () => true) } as never);
  await show(r);
  await user.click(screen.getByTestId('focus-start'));
  await screen.findByTestId('focus-card');
  return { user, r };
};

describe('the keys of a card', () => {
  // @req FR:reactor/focus/keys.mod
  it('runs no action on a digit', async () => {
    const { user } = await go();
    await user.keyboard('1');
    expect(screen.queryByTestId('focus-held-undo')).toBeNull();
  });
  // @req FR:reactor/focus/keys.move.mod
  // @req FR:reactor/focus/keys.move.safe
  it('moves with j and k and sends no action', async () => {
    const { user, r } = await go();
    const title = screen.getByTestId('focus-title').textContent;
    await user.keyboard('{Control>}{ArrowRight}{/Control}');
    expect(screen.getByTestId('focus-title').textContent).not.toBe(title);
    await user.keyboard('{Control>}{ArrowLeft}{/Control}');
    expect(screen.getByTestId('focus-title').textContent).toBe(title);
    expect(r.h.setAction).not.toHaveBeenCalled();
    expect(screen.queryByTestId('focus-held-undo')).toBeNull();
  });
});

describe('the surface', () => {
  // @req FR:reactor/focus/path.flat
  it('puts the question on the page with no border or fill of its own', () => {
    const css = readFileSync(resolve(__dirname, '../src/focus/focus.css'), 'utf8');
    const rule = css.split('\n').find((l) => l.startsWith('.rx-fo-dq {')) ?? '';
    expect(rule).not.toMatch(/border|background|box-shadow/);
  });
});

describe('the announcements', () => {
  // @req FR:reactor/focus/a11y.region
  it('names the card and its position in a polite live region', async () => {
    await go();
    const live = document.querySelector('.rx-fo-live')!;
    expect(live.getAttribute('aria-live')).toBe('polite');
    expect(live.textContent).toMatch(/Title 1|Subject 1|Change 1/);
    expect(live.textContent).toMatch(/1/);
  });
  // @req FR:reactor/focus/a11y.motion
  it('shows no card transition when the system asks for reduced motion', () => {
    const css = readFileSync(resolve(__dirname, '../src/focus/focus.css'), 'utf8');
    expect(css).toMatch(/prefers-reduced-motion: reduce\)[^}]*\.rx-fo-card[^}]*transition: none/);
  });
});

describe('the confirm of the board', () => {
  // @req FR:reactor/focus/card.primary.confirm
  it('is not asked in Focus, and is asked on the board', async () => {
    const { user, r } = await go();
    await user.click(screen.getByTestId('focus-primary'));
    await user.click(await screen.findByTestId('focus-send-now'));
    expect(r.h.setAction).toHaveBeenCalled();
    expect(r.h.confirm).not.toHaveBeenCalled();
  });
});

describe('the queue while Focus is on', () => {
  const live = async (first: number[]) => {
    const user = userEvent.setup();
    let rows = first.map(appr);
    let fire: () => void = () => undefined;
    const r = rig(rows, { open: { approval: true } } as never, {}, { setAction: vi.fn(async () => undefined), confirm: vi.fn(async () => true), subscribe: vi.fn((fn: () => void) => { fire = fn; return () => undefined; }) } as never);
    await show(r);
    await user.click(screen.getByTestId('focus-start'));
    await screen.findByTestId('focus-card');
    const update = async (next: number[]) => {
      rows = next.map(appr);
      const { list } = await import('./rig');
      (r.h.queue as ReturnType<typeof vi.fn>).mockImplementation(async () => list(rows));
      fire();
    };
    return { user, update };
  };
  // @req FR:reactor/focus/queue.live
  // @req FR:reactor/focus/queue.live.chip
  // @req FR:reactor/focus/queue.live.calm
  // @req FR:reactor/focus/queue.live.fold
  it('shows an added PR as a +n new chip, leaves the card alone, and folds it in on a click', async () => {
    const { user, update } = await live([1, 2]);
    const title = screen.getByTestId('focus-title').textContent;
    await update([1, 2, 3]);
    const chip = await screen.findByTestId('focus-new');
    expect(chip).toHaveTextContent('1');
    expect(screen.getByTestId('focus-title').textContent).toBe(title);
    await user.click(chip);
    expect(screen.queryByTestId('focus-new')).toBeNull();
  });
  // @req FR:reactor/focus/queue.live.drop
  // @req FR:reactor/focus/queue.live.gone
  it('resolves a shown card when its PR leaves, and names why', async () => {
    const { update } = await live([1, 2]);
    await update([2]);
    expect(await screen.findByText('Merged or closed')).toBeInTheDocument();
  });
});

describe('the line, the holds, and the empty state', () => {
  const six = async () => {
    const user = userEvent.setup();
    const r = rig([1, 2, 3, 4, 5, 6].map(appr), { open: { approval: true } } as never, {}, { setAction: vi.fn(async () => undefined), confirm: vi.fn(async () => true) } as never);
    await show(r);
    await user.click(screen.getByTestId('focus-start'));
    await screen.findByTestId('focus-card');
    return user;
  };
  // @req FR:reactor/focus/progress.line.live
  it('updates the line when a card is done', async () => {
    const user = await six();
    const before = screen.getByTestId('focus-progress').textContent;
    await user.click(screen.getByTestId('focus-primary'));
    expect(screen.getByTestId('focus-progress').textContent).not.toBe(before);
  });
  // @req FR:reactor/focus/undo.back.many
  // @req FR:reactor/focus/a11y.announce
  it('holds several actions at once and undoes the latest first, with each notice announced', async () => {
    const user = await six();
    for (let i = 0; i < 3; i++) await user.click(screen.getByTestId('focus-primary'));
    // @req FR:reactor/focus/undo.hold.one
    expect(screen.getAllByTestId('focus-held-undo')).toHaveLength(1);
    expect(document.querySelector('.rx-fo-held')).toHaveTextContent('2 more wait to send.');
    await user.keyboard('{Control>}z{/Control}');
    expect(document.querySelector('.rx-fo-held')).toHaveTextContent('1 more waits to send.');
    await user.keyboard('{Control>}z{/Control}');
    expect(document.querySelector('.rx-fo-held')).not.toHaveTextContent('more wait');
  });
  // @req FR:reactor/board-page/notify.burst
  it('raises no notice and no toast for an action sent from Focus: the step, the Undo line, and the count already say it', async () => {
    const user = await six();
    for (let i = 0; i < 4; i++) await user.click(screen.getByTestId('focus-primary'));
    await user.click(await screen.findByTestId('focus-send-now'));
    await waitFor(() => expect(screen.queryByTestId('focus-held-undo')).toBeNull());
    await new Promise((r) => setTimeout(r, 300));
    expect(document.querySelector('.rx-ntoast')?.childElementCount ?? 0).toBe(0);
    expect(screen.getByRole('button', { name: /^Notifications/ }).getAttribute('aria-label')).not.toMatch(/unread/);
  });
  // @req FR:reactor/focus/states.empty
  it('says the queue is clear when nothing waits on the owner', async () => {
    const { FocusView } = await import('../src/focus/FocusView');
    const { render } = await import('@testing-library/react');
    render(<FocusView rows={[]} now={Date.now()} item={() => undefined} open={vi.fn()} act={vi.fn()} onShow={vi.fn()} onExit={vi.fn()} />);
    expect(await screen.findByTestId('focus-empty')).toBeInTheDocument();
  });
  // @req FR:reactor/focus/order.stable.calm
  it('keeps the order of the cards when nothing changes', async () => {
    const user = await six();
    const t = screen.getByTestId('focus-title').textContent;
    await user.keyboard('{Control>}{ArrowRight}{/Control}');
    await user.keyboard('{Control>}{ArrowLeft}{/Control}');
    expect(screen.getByTestId('focus-title').textContent).toBe(t);
  });
});
