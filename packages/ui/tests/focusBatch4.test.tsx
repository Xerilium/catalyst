import { screen, within, act, waitFor } from '@testing-library/react';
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
    // @req FR:reactor/focus/layout.ref.pane
    expect(open).toHaveBeenCalledWith('https://github.com/acme/app/pull/1');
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
    expect(pill).toHaveTextContent('🐛 Bug');
    expect(pill.getAttribute('style')).toMatch(/#d73a4a/i);
  });
  // @req FR:reactor/board-page/row.labels
  it('shows the labels in the row details, from the shared component', async () => {
    const user = userEvent.setup();
    await show(rig([appr(1, { ...labeled, why: 'Needs a look.', context: 'Some context.' })], { open: { approval: true } } as never));
    // The row shows no labels; its details do.
    expect(screen.queryAllByTestId('label')).toHaveLength(0);
    await user.click(screen.getByText('Subject 1'));
    expect(screen.getAllByTestId('label').length).toBeGreaterThan(1);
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

describe('the questions before Focus', () => {
  const size = { files: 2, added: 30, deleted: 10 };
  const ms = (n: number, name: string | undefined, over = {}, d = {}) => mk(n, 'approval', { size, ...(name ? { milestone: { name } } : {}), ...d } as never, { action: 'approve', minutes: 1, ...over });
  const start = async (rows: ReturnType<typeof ms>[], state = {}) => {
    const user = userEvent.setup();
    await show(rig(rows, { open: { approval: true }, ...state } as never));
    await user.keyboard('f');
    return user;
  };
  // @req FR:reactor/focus/pre.skip
  it('starts at once when the view offers no choice', async () => {
    await start([ms(1, undefined), ms(2, undefined)]);
    expect(screen.queryByTestId('pre-focus')).toBeNull();
    expect(screen.getByTestId('focus-progress')).toBeInTheDocument();
  });
  // @req FR:reactor/focus/pre.milestone
  // @req FR:reactor/focus/pre.nomilestone
  // @req FR:reactor/focus/pre.start
  // @req FR:reactor/focus/pre.kpis
  it('offers each milestone in the view, on, and the no-milestone box, off, with a live count', async () => {
    const user = await start([ms(1, 'v1'), ms(2, 'v1'), ms(3, undefined)], { milestones: ['v1'] });
    const dlg = await screen.findByTestId('pre-focus');
    expect(within(dlg).getByRole('checkbox', { name: 'Include v1' })).toBeChecked();
    expect(within(dlg).getByRole('checkbox', { name: 'Include PRs with no milestone' })).not.toBeChecked();
    expect(within(dlg).getByTestId('pre-start')).toHaveTextContent('Start focus (2)');
    expect(within(dlg).getByTestId('pre-kpis')).toHaveTextContent('2 PRs · 4 files · 80 lines changed');
    await user.click(within(dlg).getByRole('checkbox', { name: 'Include PRs with no milestone' }));
    expect(within(dlg).getByTestId('pre-start')).toHaveTextContent('Start focus (3)');
    await user.click(within(dlg).getByTestId('pre-start'));
    expect(screen.getByTestId('focus-progress')).toHaveTextContent('1 of 3 questions');
  });
  // @req FR:reactor/focus/pre
  it('closes on Esc, and f does not start Focus under an open dialog', async () => {
    const user = await start([ms(1, 'v1'), ms(2, 'v1'), ms(3, undefined)], { milestones: ['v1'] });
    await screen.findByTestId('pre-focus');
    await user.keyboard('f');
    expect(screen.queryByTestId('focus-progress')).toBeNull();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('pre-focus')).toBeNull());
    expect(screen.queryByTestId('focus-progress')).toBeNull();
  });
  // @req FR:reactor/focus/pre.pinned
  it('offers Include pinned, off, only when the view holds pinned PRs', async () => {
    await start([ms(1, 'v1'), ms(2, 'v1', {}, { pinned: true, pinnedFrom: 'approval' })], { milestones: ['v1'] });
    const dlg = await screen.findByTestId('pre-focus');
    expect(within(dlg).getByRole('checkbox', { name: 'Include pinned' })).not.toBeChecked();
    expect(within(dlg).getByTestId('pre-start')).toHaveTextContent('Start focus (1)');
  });
  // @req FR:reactor/focus/pre.all
  // @req FR:reactor/focus/pre.other
  it('offers other milestones and all repo PRs when a filter limits the view', async () => {
    const lib = { repo: 'acme/lib', url: 'https://github.com/acme/lib/pull/9' };
    const user = await start([ms(1, 'v1'), ms(2, 'v2'), ms(9, 'v3', lib)], { milestones: ['v1'], repos: ['acme/app'] });
    const dlg = await screen.findByTestId('pre-focus');
    expect(within(dlg).getByRole('checkbox', { name: 'Include other v2 PRs' })).not.toBeChecked();
    expect(within(dlg).getByTestId('pre-start')).toHaveTextContent('Start focus (1)');
    await user.click(within(dlg).getByRole('checkbox', { name: 'Include all repo PRs' }));
    expect(within(dlg).getByTestId('pre-start')).toHaveTextContent('Start focus (3)');
  });
  // @req FR:reactor/focus/pre.widen
  it('derives the boxes from the whole board when one repo is selected', async () => {
    const lib = { repo: 'acme/lib', url: 'https://github.com/acme/lib/pull/9' };
    const user = await start([ms(1, 'v1'), ms(2, undefined), ms(9, 'v2', lib), ms(10, undefined, lib)], { repos: ['acme/app'] });
    const dlg = await screen.findByTestId('pre-focus');
    expect(within(dlg).getByRole('checkbox', { name: 'Include v1' })).toBeChecked();
    expect(within(dlg).getByRole('checkbox', { name: 'Include PRs with no milestone' })).toBeChecked();
    expect(within(dlg).getByRole('checkbox', { name: 'Include other v2 PRs' })).not.toBeChecked();
    expect(within(dlg).getByRole('checkbox', { name: 'Include all repo PRs' })).not.toBeChecked();
    expect(within(dlg).getByTestId('pre-start')).toHaveTextContent('Start focus (2)');
    await user.click(within(dlg).getByRole('checkbox', { name: 'Include other v2 PRs' }));
    expect(within(dlg).getByTestId('pre-start')).toHaveTextContent('Start focus (3)');
  });
});

describe('Esc with a menu open', () => {
  // @req FR:reactor/focus/keys.exit
  it('closes the overflow menu and stays in Focus', async () => {
    const user = await go([appr(1), appr(2)]);
    await user.click(screen.getByTestId('focus-overflow'));
    await screen.findByTestId('focus-snooze');
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('focus-snooze')).toBeNull();
    expect(screen.getByTestId('focus-progress')).toBeInTheDocument();
  });
});

describe('a draft PR', () => {
  // @req FR:reactor/focus/card.primary.draft
  it('takes Autopilot as the primary button, with Take out of draft in the overflow menu', async () => {
    const user = await go([mk(1, 'autopilot', { draft: true, brief: 'Fine.', verdict: 'discuss' }, { action: 'autopilot', minutes: 1, labelActions: ['autopilot', 'ready'] as never })]);
    expect(screen.getByTestId('focus-primary')).toHaveTextContent('Autopilot');
    await user.click(screen.getByTestId('focus-overflow'));
    expect(await screen.findByTestId('focus-alt-ready')).toHaveTextContent('Take out of draft');
  });
});

describe('label pills in the dark theme', () => {
  // @req FR:reactor/board-page/row.labels.dark
  it('mark a colored pill for the dark theme, and tint it in the stylesheet', async () => {
    const { render } = await import('@testing-library/react');
    const { Label } = await import('../src/Label');
    localStorage.setItem('reactor.theme', 'dark');
    const { getByTestId, unmount } = render(<Label label={{ name: 'Bug', color: 'd73a4a' }} />);
    expect(getByTestId('label')).toHaveAttribute('data-dark');
    unmount();
    localStorage.setItem('reactor.theme', 'light');
    expect(render(<Label label={{ name: 'Bug', color: 'd73a4a' }} />).getByTestId('label')).not.toHaveAttribute('data-dark');
    localStorage.removeItem('reactor.theme');
    const { readFileSync } = await import('node:fs');
    expect(readFileSync(`${process.cwd()}/src/label.css`, 'utf8')).toMatch(/\[data-dark\][^}]*color-mix/);
  });
});

describe('the facts of a PR with no review', () => {
  // @req FR:reactor/focus/review.facts
  it('shows the facts the board knows, with no wait for the AI', async () => {
    await go([appr(1, { brief: undefined, verdict: undefined, preparing: true, author: 'octo', ci: 'failing', files: 3, added: 40, deleted: 12, xeLines: 25, size: undefined, updatedAt: '2026-12-13T09:00:00Z' } as never)]);
    const facts = screen.getByTestId('focus-facts');
    expect(within(facts).getByText('octo')).toBeInTheDocument();
    expect(facts).toHaveTextContent('3 files, +40 -12, 25 spec lines');
    expect(facts).toHaveTextContent('Failing');
    expect(facts).toHaveTextContent('Not approved yet');
    expect(facts).toHaveTextContent('3h ago');
  });
});
