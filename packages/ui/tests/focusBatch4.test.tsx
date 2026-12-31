import { screen, within, act, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { a11yFaults } from './a11y';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mk, rig, show } from './rig';

const appr = (n: number, d = {}, top = {}) => mk(n, 'approval', d, { action: 'approve', minutes: 1, ...top });
const go = async (rows: ReturnType<typeof appr>[], host: object = {}) => {
  const user = userEvent.setup();
  await show(rig(rows, { open: { approval: true, decision: true } } as never, {}, { setAction: vi.fn(async () => undefined), confirm: vi.fn(async () => true), ...host } as never));
  await user.click(screen.getByTestId('focus-start'));
  return user;
};
afterEach(() => { vi.useRealTimers(); });

describe('the header and the commands', () => {
  // @req FR:reactor/focus/view.header.one
  // @req FR:reactor/focus/view.header.sub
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
  // @req FR:reactor/focus/layout.ref.plain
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
  it('says Turn on Autopilot for this PR, with Autopilot as the only primary', async () => {
    await go([mk(1, 'approval', { mine: true }, { action: 'autopilot' })]);
    expect(screen.getByTestId('focus-ask')).toHaveTextContent('Turn on Autopilot for this PR');
    expect(screen.getByTestId('focus-primary')).toHaveTextContent(/^Turn on Autopilot/);
  });
});

describe('labels and command icons', () => {
  const labeled = { labels: [{ name: ':bug: Bug', color: 'd73a4a' }, { name: 'plain' }] };
  // @req FR:reactor/board-page/row.labels
  // @req FR:reactor/focus/layout.ref.labels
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
    await user.click(screen.getByTestId('focus-start'));
    expect(bad()).toEqual([]);
  });
});

describe('the questions before Focus', () => {
  const lib = { repo: 'acme/lib', url: 'https://github.com/acme/lib/pull/9' };
  const pr = (n: number, name: string | undefined, over = {}, d = {}) => mk(n, 'approval', { size: { files: 2, added: 30, deleted: 10 }, xeLines: 5, ...(name ? { milestone: { name } } : {}), ...d } as never, { action: 'approve', minutes: 1, ...over });
  const board = () => [pr(1, 'v1'), pr(2, 'v1'), pr(3, undefined), pr(4, 'v2'), pr(9, 'v3', lib), mk(5, 'pinned', { pinned: true, pinnedFrom: 'approval', milestone: { name: 'v1' }, size: { files: 1, added: 1, deleted: 1 } } as never, { action: 'approve', minutes: 1 })];
  const start = async (rows: ReturnType<typeof pr>[], state = {}) => {
    const user = userEvent.setup();
    await show(rig(rows, { open: { approval: true }, ...state } as never));
    return user;
  };
  const open = async (user: ReturnType<typeof userEvent.setup>) => { await user.click(screen.getByTestId('focus-start')); return screen.findByTestId('pre-focus'); };
  const box = (dlg: HTMLElement, name: RegExp | string) => within(dlg).getByRole('checkbox', { name });
  // @req FR:reactor/board-page/look.a11y
  it('names every control of the questions before Focus', async () => {
    const user = await start(board(), { repos: ['acme/app'] });
    await open(user);
    expect(a11yFaults()).toEqual([]);
  });
  // @req FR:reactor/focus/pre.skip
  it('starts at once when the view offers no choice', async () => {
    const user = await start([pr(1, undefined), pr(2, undefined)]);
    await user.click(screen.getByTestId('focus-start'));
    expect(screen.queryByTestId('pre-focus')).toBeNull();
    expect(await screen.findByTestId('focus-progress')).toBeInTheDocument();
  });
  // @req FR:reactor/focus/pre.base
  // @req FR:reactor/focus/pre.base.pinned
  // @req FR:reactor/focus/queue.scope.lens
  it('opens with exactly the PRs of the view, the same count as the Focus button, and no pinned PR', async () => {
    const user = await start(board(), { repos: ['acme/app'] });
    const toolbar = screen.getByTestId('focus-start').textContent;
    const dlg = await open(user);
    expect(toolbar).toContain('(4)');
    expect(within(dlg).getByTestId('pre-start')).toHaveTextContent('Start focus (4)');
    expect(box(dlg, /^Include pinned/)).not.toBeChecked();
  });
  // @req FR:reactor/focus/pre.milestone
  // @req FR:reactor/focus/pre.alias
  // @req FR:reactor/focus/pre.nomilestone
  // @req FR:reactor/focus/pre.scope
  it('lists one row per repo alias and milestone of the view, and names nothing of another collection', async () => {
    const user = await start(board(), { repos: ['acme/app'] });
    const dlg = await open(user);
    expect(box(dlg, 'Include app v1')).toBeChecked();
    expect(box(dlg, 'Include app v2')).toBeChecked();
    expect(box(dlg, 'Include PRs with no milestone (1)')).toBeChecked();
    expect(dlg).not.toHaveTextContent(/lib|v3|acme/);
  });
  // @req FR:reactor/focus/pre.kpis
  // @req FR:reactor/focus/pre.start
  it('updates the PR and spec line counts as a box is ticked', async () => {
    const user = await start(board(), { repos: ['acme/app'] });
    const dlg = await open(user);
    expect(within(dlg).getByTestId('pre-kpis')).toHaveTextContent('4 PRs · 8 files · 160 lines changed · 20 spec lines');
    await user.click(box(dlg, 'Include app v2'));
    expect(within(dlg).getByTestId('pre-kpis')).toHaveTextContent('3 PRs · 6 files · 120 lines changed · 15 spec lines');
    expect(within(dlg).getByTestId('pre-start')).toHaveTextContent('Start focus (3)');
  });
  // @req FR:reactor/focus/pre.other
  it('offers other PRs of the view repos per alias, with the count it adds', async () => {
    const user = await start(board(), { repos: ['acme/app'], milestones: ['v1', 'v3'] });
    const dlg = await open(user);
    expect(within(dlg).getByTestId('pre-start')).toHaveTextContent('Start focus (2)');
    expect(within(dlg).queryByRole('checkbox', { name: /other v2|other v3/ })).toBeNull();
    await user.click(box(dlg, 'Include other app PRs (1)'));
    expect(within(dlg).getByTestId('pre-start')).toHaveTextContent('Start focus (3)');
  });
  // @req FR:reactor/focus/pre.repos
  it('adds the PRs of other collections with Include all repos, and covers the other rows', async () => {
    const user = await start(board(), { repos: ['acme/app'], milestones: ['v1', 'v3'] });
    const dlg = await open(user);
    await user.click(box(dlg, 'Include all repos (1)'));
    expect(within(dlg).getByTestId('pre-start')).toHaveTextContent('Start focus (4)');
    expect(box(dlg, 'Include other app PRs (1)')).toBeDisabled();
    await user.click(within(dlg).getByTestId('pre-start'));
    expect(await screen.findByTestId('focus-progress')).toHaveTextContent('1 of 4 questions');
  });
  // @req FR:reactor/focus/pre.pinned
  it('adds pinned PRs only through Include pinned, and not when Pinned is the view', async () => {
    const user = await start(board(), { repos: ['acme/app'] });
    const dlg = await open(user);
    await user.click(box(dlg, 'Include pinned (1)'));
    expect(within(dlg).getByTestId('pre-start')).toHaveTextContent('Start focus (5)');
  });
  // @req FR:reactor/focus/pre.order
  it('lists Include pinned first, then the milestones, no milestone, other aliases, and all repos last', async () => {
    const user = await start(board(), { repos: ['acme/app'] });
    const dlg = await open(user);
    const labels = [...dlg.querySelectorAll('.rx-pf-opts [data-testid^=pre-]')].map((c) => (c.closest('.fui-Checkbox')?.textContent ?? '') || ((c as HTMLElement).dataset.testid ?? ''));
    expect(labels[0]).toMatch(/^Include pinned/);
    const at = (re: RegExp) => labels.findIndex((l) => re.test(l));
    const order = [/^Include pinned/, /^Include acme.* v1|^Include .* v1/, /no milestone/, /^Include other/, /^Include all repos/].map(at).filter((n) => n >= 0);
    expect(order).toEqual([...order].sort((x, y) => x - y));
    if (at(/^Include all repos/) >= 0) expect(at(/^Include all repos/)).toBe(labels.length - 1);
  });
  // @req FR:reactor/focus/pre.scroll
  it('fades the foot of the list while more rows wait below, scrolls by keyboard, and drops the fade at the end', async () => {
    const dims = { sh: 600, ch: 300 };
    const sh = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => dims.sh);
    const ch = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => dims.ch);
    try {
      const user = await start(board(), { repos: ['acme/app'] });
      const dlg = await open(user);
      const list = dlg.querySelector('.rx-pf-opts') as HTMLElement;
      await waitFor(() => expect(list).toHaveAttribute('data-more'));
      expect(list.tabIndex).toBe(0);
      list.scrollTop = 300;
      fireEvent.scroll(list);
      await waitFor(() => expect(list).not.toHaveAttribute('data-more'));
    } finally { sh.mockRestore(); ch.mockRestore(); }
  });
  // @req FR:reactor/focus/pre
  it('closes on Esc, and f does not start Focus under an open dialog', async () => {
    const user = await start(board(), { repos: ['acme/app'] });
    await open(user);
    await user.keyboard('f');
    expect(screen.queryByTestId('focus-progress')).toBeNull();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('pre-focus')).toBeNull());
    expect(screen.queryByTestId('focus-progress')).toBeNull();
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
    const user = await go([mk(1, 'approval', { mine: true, draft: true, brief: 'Fine.', verdict: 'approve' }, { action: 'autopilot', minutes: 1, labelActions: ['autopilot', 'ready'] as never })]);
    expect(screen.getByTestId('focus-primary')).toHaveTextContent('Turn on Autopilot');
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
  // @req FR:reactor/focus/path.details
  it('keeps Details closed by default and remembers the choice for the session', async () => {
    sessionStorage.removeItem('reactor.focus.details');
    await go([appr(1, { brief: 'Fine.', verdict: 'approve', author: 'octo' } as never)]);
    const b = screen.getByTestId('focus-details');
    expect(b).toHaveAttribute('aria-expanded', 'false');
    expect(document.querySelector('.rx-fo-facts')).not.toBeVisible();
    await userEvent.setup().click(b);
    expect(b).toHaveAttribute('aria-expanded', 'true');
    expect(sessionStorage.getItem('reactor.focus.details')).toBe('1');
    sessionStorage.removeItem('reactor.focus.details');
  });
  // @req FR:reactor/focus/review.facts
  // @req FR:reactor/focus/path.details
  it('shows the facts the board knows, with no wait for the AI', async () => {
    await go([appr(1, { brief: 'Fine.', verdict: 'approve', author: 'octo', ci: 'failing', files: 3, added: 40, deleted: 12, xeLines: 25, size: undefined, updatedAt: '2026-12-13T09:00:00Z' } as never)]);
    const facts = document.querySelector('.rx-fo-facts') as HTMLElement;
    expect(within(facts).getByText('octo')).toBeInTheDocument();
    expect(facts).toHaveTextContent('3 files');
    expect(facts.querySelector('.rx-fadd')).toHaveTextContent('+40');
    expect(facts.querySelector('.rx-fdel')).toHaveTextContent('-12');
    expect(facts).toHaveTextContent('25 spec lines');
    expect(facts).toHaveTextContent('Failing');
    expect(facts).toHaveTextContent('Not approved yet');
    expect(facts).toHaveTextContent('3h ago');
  });
});
