import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { mk, rig, show } from './rig';

const appr = (n: number) => mk(n, 'approval', { brief: 'Fine.', verdict: 'Safe to approve' }, { action: 'approve', minutes: 1 });
const go = async () => {
  const user = userEvent.setup();
  const r = rig([appr(1), appr(2)], { open: { approval: true } } as never, {}, { setAction: vi.fn(async () => undefined), confirm: vi.fn(async () => true) } as never);
  await show(r);
  await user.keyboard('f');
  await screen.findByTestId('focus-card');
  return { user, r };
};

describe('the keys of a card', () => {
  // @req FR:reactor/focus/keys.digits
  it('runs the action in the place of the digit', async () => {
    const { user } = await go();
    await user.keyboard('1');
    expect(await screen.findByTestId('focus-held-undo')).toBeInTheDocument();
  });
  // @req FR:reactor/focus/keys.move
  // @req FR:reactor/focus/keys.move.safe
  it('moves with j and k and sends no action', async () => {
    const { user, r } = await go();
    const title = screen.getByTestId('focus-title').textContent;
    await user.keyboard('j');
    expect(screen.getByTestId('focus-title').textContent).not.toBe(title);
    await user.keyboard('k');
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
