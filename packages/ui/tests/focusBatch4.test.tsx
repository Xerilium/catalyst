import { screen, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mk, rig, show } from './rig';

const appr = (n: number, d = {}, top = {}) => mk(n, 'approval', d, { action: 'approve', minutes: 1, ...top });
const go = async (rows: ReturnType<typeof appr>[], host: object = {}) => {
  const user = userEvent.setup();
  await show(rig(rows, { open: { approval: true, decision: true } } as never, {}, { setAction: vi.fn(async () => undefined), confirm: vi.fn(async () => true), ...host } as never));
  await user.keyboard('f');
  return user;
};
afterEach(() => { vi.useRealTimers(); });

describe('the header and the commands', () => {
  // @req FR:reactor/focus/view.header.one
  it('says 1 question when one card remains, never 1 of 1', async () => {
    await go([appr(1)]);
    expect(screen.getByTestId('focus-progress')).toHaveTextContent('1 question');
    expect(screen.getByTestId('focus-progress')).not.toHaveTextContent('1 of 1');
  });
  // @req FR:reactor/focus/enter.button.leave.plain
  it('shows Leave focus as one plain command, not a split button', async () => {
    await go([appr(1), appr(2)]);
    const leave = screen.getByTestId('focus-leave');
    expect(leave.closest('[data-testid=focus-split]')).toBeNull();
    expect(leave.querySelector('svg')).not.toBeNull();
  });
  // @req FR:reactor/focus/view.commands.why
  it('gives a disabled command a tooltip that says why', async () => {
    await go([appr(1)]);
    const sel = screen.getByTestId('focus-scope') as HTMLSelectElement;
    expect(sel.disabled).toBe(true);
    expect(sel.getAttribute('title')).toMatch(/\S/);
  });
});

describe('the card ref and title', () => {
  // @req FR:reactor/focus/layout.ref
  it('links the repo and number to the PR, with no hash', async () => {
    const open = vi.fn();
    const user = await go([appr(1)], { open });
    const ref = screen.getByTestId('focus-ref');
    expect(ref.tagName).toBe('A');
    expect(ref).toHaveTextContent('app 1');
    expect(ref.textContent).not.toContain('#');
    await user.click(ref);
    expect(open).toHaveBeenCalledWith('https://github.com/acme/app/pull/1', expect.anything());
  });
  // @req FR:reactor/focus/layout.ref.gap
  it('keeps equal space above and below the title', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync(`${process.cwd()}/src/focus/focus.css`, 'utf8');
    const above = /\.rx-fo-refline \{[^}]*margin-block-end: (\d+)px/.exec(css)?.[1];
    const below = /\.rx-fo-title \{ margin: 0 0 (\d+)px/.exec(css)?.[1];
    expect(above).toBeDefined();
    expect(above).toBe(below);
  });
  // @req FR:reactor/focus/review.autopilot
  it('says Add Autopilot to this PR, with Autopilot as the only primary', async () => {
    await go([mk(1, 'autopilot', {}, { action: 'autopilot' })]);
    expect(screen.getByTestId('focus-ask')).toHaveTextContent('Add Autopilot to this PR');
    expect(screen.getByTestId('focus-primary')).toHaveTextContent(/^Autopilot/);
  });
});

describe('a review that never comes', () => {
  // @req FR:reactor/focus/review.preparing.timeout
  it('shows no Open the PR button, and falls back to a manual review after 20 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await go([appr(1, { preparing: true, brief: undefined, verdict: undefined })]);
    expect(screen.getByTestId('focus-ask')).toHaveTextContent('Preparing review');
    expect(screen.queryByText('Open the PR')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(21_000); });
    expect(screen.getByTestId('focus-ask')).not.toHaveTextContent('Preparing review');
    expect(screen.getByTestId('focus-primary')).toBeInTheDocument();
    expect(within(screen.getByTestId('focus-card')).queryByRole('status')).toBeNull();
  });
});

describe('labels and command icons', () => {
  const labeled = { labels: [{ name: ':bug: Bug', color: 'd73a4a' }, { name: 'plain' }] };
  // @req FR:reactor/board-page/row.labels
  it('shows a label as a pill in its own GitHub color, with the emoji kept', async () => {
    await go([appr(1, labeled)]);
    const pill = within(screen.getByTestId('focus-card')).getAllByTestId('label')[0]!;
    expect(pill).toHaveTextContent(':bug: Bug');
    expect(pill.getAttribute('style')).toMatch(/#d73a4a/i);
  });
  // @req FR:reactor/board-page/row.labels
  it('shows the labels in the row and in its details, from one shared component', async () => {
    const user = userEvent.setup();
    await show(rig([appr(1, { ...labeled, why: 'Needs a look.', context: 'Some context.' })], { open: { approval: true } } as never));
    expect(screen.getAllByTestId('label').length).toBeGreaterThan(0);
    await user.click(screen.getByText('Subject 1'));
    expect(screen.getAllByTestId('label').length).toBeGreaterThan(2);
  });
  // @req FR:reactor/focus/view.commands.icon
  it('gives every command of the bar an icon, on the board and in Focus', async () => {
    const user = userEvent.setup();
    await show(rig([appr(1), appr(2)], { open: { approval: true } } as never));
    const bad = () => [...screen.getByRole('toolbar').querySelectorAll('button')].filter((b) => !b.querySelector('svg') && !b.closest('[hidden]')).map((b) => b.textContent || b.getAttribute('aria-label'));
    expect(bad()).toEqual([]);
    await user.keyboard('f');
    expect(bad()).toEqual([]);
  });
});
