import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { activeDelta, backText, nextMonday, spentText, summaryCase } from '../src/focus/summary';
import { mk, NOW, rig, show } from './rig';

const rows = () => [mk(1, 'approval', {}, { action: 'approve', minutes: 1 }), mk(2, 'approval', {}, { action: 'approve', minutes: 1 }), mk(3, 'approval', {}, { action: 'approve', minutes: 1 })];
const go = async (r: ReturnType<typeof rows>) => {
  const user = userEvent.setup();
  await show(rig(r, { open: { approval: true } } as never, {}, { setAction: vi.fn(async () => undefined), confirm: vi.fn(async () => true) } as never));
  await user.click(screen.getByTestId('focus-start'));
  return user;
};
const box = () => screen.getByTestId('focus-summary');

describe('the summary helpers', () => {
  // @req FR:reactor/focus/progress.summary.time
  it('counts a tick only while the view shows and the owner acted in the last 2 minutes', () => {
    expect(activeDelta(1000, 100_000, 90_000, true)).toBe(1000);
    expect(activeDelta(1000, 300_000, 90_000, true)).toBe(0);
    expect(activeDelta(1000, 100_000, 90_000, false)).toBe(0);
  });
  it('words the time', () => {
    expect(spentText(30_000)).toBe('under a minute in Focus');
    expect(spentText(18 * 60_000)).toBe('18 min in Focus');
  });
  // @req FR:reactor/focus/progress.summary.later
  it('words the return time', () => {
    const mon = nextMonday(NOW);
    expect(new Date(mon).getDay()).toBe(1);
    expect(backText(mon, mon - 3 * 86_400_000)).toBe('Back Mon 09:00');
    expect(backText(NOW + 3 * 3_600_000, NOW)).toBe('Back in 3 h');
  });
  it('picks the case', () => {
    expect(summaryCase(0, 2)).toBe('nothing');
    expect(summaryCase(2, 0)).toBe('clear');
    expect(summaryCase(2, 1)).toBe('some');
  });
});

describe('the walkthrough report', () => {
  // @req FR:reactor/focus/progress.summary.title
  // @req FR:reactor/focus/progress.summary.moved
  // @req FR:reactor/focus/progress.summary.later
  // @req FR:reactor/focus/progress.summary.line
  it('names each PR in its section, with the action, the return time, and the reason', async () => {
    const user = await go(rows());
    await user.keyboard('{Control>}{Enter}{/Control}');
    await user.click(screen.getByTestId('focus-skip'));
    await user.click(screen.getByTestId('focus-overflow')); await user.click(await screen.findByTestId('focus-snooze'));
    expect(screen.getByRole('heading', { level: 1, name: 'Done for now' })).toBeInTheDocument();
    const moved = within(box()).getByRole('region', { name: /Moved forward/ });
    expect(moved).toHaveTextContent('Subject 1');
    expect(moved).toHaveTextContent('Approved');
    const later = within(box()).getByRole('region', { name: /For later/ });
    expect(later).toHaveTextContent('Subject 3');
    expect(later).toHaveTextContent(/Back (Mon|Tue|Wed|Thu|Fri|Sat|Sun) 09:00|Back tomorrow/);
    expect(later).toHaveTextContent('Subject 2');
    expect(later).toHaveTextContent('First in Go again');
    expect(screen.getByTestId('focus-sum-line')).toHaveTextContent(/1 moved forward · 2 for later · (2 not sent yet · )?(under a minute|\d+ min) in Focus/);
  });
  // @req FR:reactor/focus/progress.summary.plain
  it('shows no time saved, no count list, and no emoji', async () => {
    const user = await go(rows());
    await user.keyboard('{Control>}{Enter}{/Control}'); await user.click(screen.getByTestId('focus-skip')); await user.click(screen.getByTestId('focus-skip'));
    expect(box()).not.toHaveTextContent(/saved|spent|Walkthrough done|PRs? done/);
    expect(box().getAttribute('role')).toBeNull();
    expect(/\p{Extended_Pictographic}/u.test(box().textContent ?? '')).toBe(false);
  });
  // @req FR:reactor/focus/progress.summary.primary
  // @req FR:reactor/focus/progress.summary.again
  it('says Nothing moved this time, and offers Go again as the main button', async () => {
    const user = await go(rows());
    for (let i = 0; i < 3; i++) await user.click(screen.getByTestId('focus-skip'));
    expect(screen.getByRole('heading', { level: 1, name: 'Nothing moved this time' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /Moved forward/ })).toBeNull();
    expect(within(box()).getAllByRole('button')[0]).toHaveTextContent('Go again');
  });
  // @req FR:reactor/focus/progress.summary.empty
  // @req FR:reactor/focus/states.empty.back
  it('says Your queue is clear when all is done, with Back to the list as the main button', async () => {
    const user = await go(rows());
    for (let i = 0; i < 3; i++) await user.keyboard('{Control>}{Enter}{/Control}');
    expect(screen.getByRole('heading', { level: 1, name: 'Your queue is clear' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /For later/ })).toBeNull();
    expect(screen.queryByRole('region', { name: /Still waiting/ })).toBeNull();
    expect(within(box()).getAllByRole('button')[0]).toHaveTextContent('Back to the list');
  });
  // @req FR:reactor/focus/progress.summary.waiting
  it('lists what still waits, and opens the next PR from the main button', async () => {
    const r = [mk(1, 'approval', {}, { action: 'approve', minutes: 1 }), mk(2, 'approval', {}, { action: 'approve', minutes: 4 }), mk(3, 'approval', {}, { action: 'approve', minutes: 4 })];
    const user = await go(r);
    await user.selectOptions(screen.getByTestId('focus-scope'), 'box5');
    await user.keyboard('{Control>}{Enter}{/Control}');
    await user.keyboard('{Control>}{Enter}{/Control}');
    const waiting = within(box()).getByRole('region', { name: /Still waiting on you/ });
    expect(within(waiting).getAllByRole('listitem').length).toBeGreaterThan(0);
    expect(within(box()).getByTestId('focus-open-next')).toHaveTextContent(/^Open \w+ \d/);
  });
  // @req FR:reactor/focus/a11y.focus.title
  it('moves the keyboard focus to the heading', async () => {
    const user = await go(rows());
    for (let i = 0; i < 3; i++) await user.click(screen.getByTestId('focus-skip'));
    expect(screen.getByRole('heading', { level: 1, name: 'Nothing moved this time' })).toHaveFocus();
  });
});
