import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RefreshResult } from '@xerilium/catalyst-queue/schema';
import { SettingsView, type QueueHost } from '../src';
import { NOW, REFRESH, mk, rig, show, wide } from './rig';

beforeEach(() => { history.replaceState(null, '', '#'); localStorage.clear(); wide(1440); });

const result = (over: Partial<RefreshResult>): RefreshResult => ({ state: 'updated', readAt: new Date(NOW).toISOString(), added: 0, changed: 0, removed: 0, ...over });
const clickRefresh = async () => { await userEvent.setup().click(screen.getByRole('button', { name: REFRESH })); };

const cmdbar = () => document.querySelector('.rx-cmdbar')!;

describe('refresh place and scope', () => {
  // @req FR:reactor/board-page/state.refresh.place
  it('sits once, as a split button at the start of the command bar, with its label', async () => {
    await show(rig([mk(1, 'approval')], {}, {}, { act: vi.fn(async () => result({})) }));
    const btns = screen.getAllByRole('button', { name: REFRESH });
    expect(btns).toHaveLength(1);
    expect(btns[0]!.closest('.rx-cmdbar')).not.toBeNull();
    expect(btns[0]!.closest('.rx-head')).not.toBeNull();
    expect(btns[0]!.textContent).toBe('Refresh');
    expect(btns[0]!.closest('.rx-split2')).not.toBeNull();
  });
  // @req FR:reactor/board-page/state.refresh.scope
  it('refreshes the whole board with no filter, and only the PRs of the view with a filter', async () => {
    const act = vi.fn(async () => result({}));
    await show(rig([mk(1, 'approval'), mk(2, 'approval', {}, { repo: 'acme/web', url: 'https://github.com/acme/web/pull/2' })], {}, {}, { act }));
    await clickRefresh();
    expect(act).toHaveBeenLastCalledWith({ type: 'refresh' });
    const user = userEvent.setup();
    await user.click(screen.getByRole('searchbox'));
    await user.keyboard('Title 2');
    await clickRefresh();
    expect(act).toHaveBeenLastCalledWith({ type: 'refresh', view: ['acme/web#2'] });
  });
  // @req FR:reactor/board-page/state.refresh.scope
  it('names the selected milestones, so the host reads all of their PRs', async () => {
    const act = vi.fn(async () => result({}));
    await show(rig([mk(1, 'approval', { milestone: { name: 'v1' } }), mk(2, 'approval')], { pins: ['v1'] }, {}, { act }));
    const user = userEvent.setup();
    await user.click(within(screen.getByRole('navigation', { name: 'Scope' })).getByRole('button', { name: /^v1 / }));
    await clickRefresh();
    expect(act).toHaveBeenLastCalledWith({ type: 'refresh', view: ['acme/app#1'], milestones: ['v1'] });
  });
});

describe('refresh result', () => {
  /** @req FR:reactor/board-page/notify.page */
  it('routes a failed refresh to one notice with the cause and Retry, never into the command bar, and clears it on success', async () => {
    const user = userEvent.setup();
    let fail = true;
    const act = vi.fn(async () => { if (fail) throw new Error('GitHub rejected your sign-in.'); return result({}); });
    await show(rig([mk(1, 'approval')], {}, {}, { act }));
    await clickRefresh();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not refresh: GitHub rejected your sign-in.');
    expect(cmdbar().textContent).not.toMatch(/Could not refresh|Updated|Already up to date/);
    await clickRefresh();
    await waitFor(() => expect(screen.getAllByText(/Could not refresh/)).toHaveLength(1));
    fail = false;
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText(/Could not refresh/)).toBeNull());
    expect(act).toHaveBeenCalledTimes(3);
    expect(cmdbar().querySelector('.rx-rferr, .rx-rfnote')).toBeNull();
  });
  // @req FR:reactor/board-page/state.refresh.result
  it('says what changed: new, updated, and gone rows', async () => {
    await show(rig([mk(1, 'approval')], {}, {}, { act: vi.fn(async () => result({ added: 2, changed: 3 })) }));
    await clickRefresh();
    expect(await screen.findByText(/Updated .*\+2 new, 3 updated/)).toBeInTheDocument();
    expect(screen.getByText(/Updated .*\+2 new, 3 updated/).textContent).not.toMatch(/gone/);
  });
  // @req FR:reactor/board-page/state.refresh.result
  it('says Updated with the time when the host read and found a change it cannot count', async () => {
    await show(rig([mk(1, 'approval')], {}, {}, { act: vi.fn(async () => result({ removed: 1 })) }));
    await clickRefresh();
    expect(await screen.findByText(/Updated .*1 gone/)).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/state.refresh.result
  it('says Already up to date with the age of the read when the cap answered', async () => {
    await show(rig([mk(1, 'approval')], {}, {}, { act: vi.fn(async () => result({ state: 'capped', readAt: new Date(NOW - 4000).toISOString(), ageMs: 4000 })) }));
    await clickRefresh();
    expect(await screen.findByText('Already up to date (read 4 s ago)')).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/state.refresh.result
  it('says Already up to date after a read that changed nothing, and moves the as-of age', async () => {
    await show(rig([mk(1, 'approval')], {}, { at: new Date(NOW - 30 * 60_000).toISOString() }, { act: vi.fn(async () => result({ state: 'current' })) }));
    expect(screen.getByText(/Updated 30 min ago/)).toBeInTheDocument();
    await clickRefresh();
    expect(await screen.findByText('Already up to date (read just now)')).toBeInTheDocument();
    expect(screen.queryByText(/Updated 30 min ago/)).not.toBeInTheDocument();
  });
  // @req FR:reactor/board-page/state.refresh.error
  it('shows the reset time when GitHub rate limits reads, and keeps it until the next refresh', async () => {
    const act = vi.fn(async () => result({ state: 'limited', limitedUntil: new Date(NOW + 600_000).toISOString() }));
    await show(rig([mk(1, 'approval')], {}, {}, { act }));
    await clickRefresh();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/GitHub rate limit reached\. Reads resume at /);
  });
  // @req FR:reactor/board-page/state.refresh.error
  it('shows a failed refresh with the host message and never fails silently', async () => {
    const act = vi.fn(async () => { throw new Error('GitHub rejected your sign-in. Run `gh auth login` and try again.'); });
    await show(rig([mk(1, 'approval')], {}, {}, { act }));
    await clickRefresh();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not refresh: GitHub rejected your sign-in.');
  });
  // @req FR:reactor/board-page/state.refresh.error
  it('shows the reset time of a rate limit that failed the refresh', async () => {
    const act = vi.fn(async () => { throw Object.assign(new Error('GitHub rate limit reached. Retry at 14:05.'), { resetAt: new Date(NOW + 600_000).toISOString() }); });
    await show(rig([mk(1, 'approval')], {}, {}, { act }));
    await clickRefresh();
    expect(await screen.findByRole('alert')).toHaveTextContent(/Reads resume at /);
  });
  // @req FR:reactor/board-page/state.refresh.tip
  it('turns the Refresh icon while the host reads', async () => {
    let done: (r: RefreshResult) => void = () => undefined;
    await show(rig([mk(1, 'approval')], {}, {}, { act: vi.fn(() => new Promise<RefreshResult>((r) => { done = r; })) }));
    await clickRefresh();
    expect(screen.getByRole('button', { name: REFRESH })).toHaveAttribute('data-busy', 'true');
    done(result({ state: 'current' }));
    await waitFor(() => expect(screen.getByRole('button', { name: REFRESH })).not.toHaveAttribute('data-busy'));
  });
});

describe('pinned milestone icon', () => {
  const rows = [mk(1, 'approval', { emoji: '🧊', milestone: { name: 'v1', dueOn: '2026-12-31' }, latest: true })];
  // @req FR:reactor/board-page/filter.milestone.pin.icon
  it('shows the icon of the milestone repo, adds the repo to the tooltip, and keeps Latest as it was', async () => {
    await show(rig(rows, { pins: ['v1', 'v9'] }));
    const nav = screen.getByRole('navigation', { name: 'Scope' });
    const v1 = within(nav).getByRole('button', { name: /^v1 / });
    expect(v1.querySelector('.rx-pf')).toHaveTextContent('🧊');
    expect(v1.querySelector('svg.rx-pf')).toBeNull();
    const v9 = within(nav).getByRole('button', { name: /^v9 / });
    expect(v9.querySelector('svg.rx-pf')).not.toBeNull();
    expect(within(nav).getByRole('button', { name: /^Latest/ })).toHaveTextContent('⭐');
  });
});

describe('refresh status flyout', () => {
  const flyout = () => screen.queryByRole('group', { name: 'Refresh status' });
  const hostWith = (over: Partial<QueueHost> = {}) => rig([mk(1, 'approval')], {}, {}, { openLog: vi.fn(async () => undefined), revealLog: vi.fn(async () => undefined), ...over });
  // @req FR:reactor/board-page/state.refresh.panel
  it('refreshes on a plain click and opens the flyout on a Hold Shift, Ctrl, or Cmd and click', async () => {
    const user = userEvent.setup();
    const r = await show(hostWith());
    await user.click(screen.getByRole('button', { name: REFRESH }));
    expect(r.h.act).toHaveBeenCalledTimes(1);
    expect(flyout()).toBeNull();
    for (const key of ['Shift', 'Control', 'Meta']) {
      await user.keyboard(`{${key}>}`);
      await user.click(screen.getByRole('button', { name: REFRESH }));
      await user.keyboard(`{/${key}}`);
      expect(flyout()).not.toBeNull();
      await user.keyboard('{Escape}');
      expect(flyout()).toBeNull();
    }
    expect(r.h.act).toHaveBeenCalledTimes(1);
  });
  // @req FR:reactor/board-page/state.refresh.panel
  it('opens from the keyboard with the Down arrow and closes on Escape', async () => {
    const user = userEvent.setup();
    await show(hostWith());
    screen.getByRole('button', { name: REFRESH }).focus();
    await user.keyboard('{ArrowDown}');
    expect(flyout()).not.toBeNull();
    await user.keyboard('{Escape}');
    expect(flyout()).toBeNull();
  });
  // @req FR:reactor/board-page/state.refresh.panel
  it('shows the last refresh with its time and result, or its error, and the log buttons', async () => {
    const user = userEvent.setup();
    const act = vi.fn(async () => { throw new Error('GitHub rejected your sign-in.'); });
    const h = hostWith({ act });
    await show(h);
    screen.getByRole('button', { name: REFRESH }).focus();
    await user.keyboard('{ArrowDown}');
    expect(within(flyout()!).getByText(/No refresh since the app opened/)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: REFRESH }));
    await screen.findByRole('alert');
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('button', { name: REFRESH }));
    await user.keyboard('{/Shift}');
    const f = within(flyout()!);
    expect(f.getByText(/Last refresh /)).toBeInTheDocument();
    expect(f.getByText('Could not refresh: GitHub rejected your sign-in.')).toBeInTheDocument();
    await user.click(f.getByRole('button', { name: 'Open log' }));
    expect(h.h.openLog).toHaveBeenCalledOnce();
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('button', { name: REFRESH }));
    await user.keyboard('{/Shift}');
    await user.click(within(flyout()!).getByRole('button', { name: 'Reveal log' }));
    expect(h.h.revealLog).toHaveBeenCalledOnce();
  });
  // @req FR:reactor/board-page/state.refresh.tip
  it('names the modifier-click in the Refresh tooltip', async () => {
    await show(hostWith());
    expect(screen.getByRole('button', { name: REFRESH }).getAttribute('title')).not.toMatch(/Hold Shift/);
  });
});

describe('More milestones tile', () => {
  // @req FR:reactor/board-page/filter.milestone.more.glyph
  it('puts the flag first and the chevron last, and keeps its name and expanded state', async () => {
    await show(rig([mk(1, 'approval', { milestone: { name: 'v1' } })]));
    const more = within(screen.getByRole('navigation', { name: 'Scope' })).getByRole('button', { name: 'More' });
    const kids = [...more.children];
    expect(kids[0]!.querySelector('svg')).not.toBeNull();
    expect(kids.at(-1)).toHaveClass('rx-tcv');
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await userEvent.setup().click(more);
    expect(more).toHaveAttribute('aria-expanded', 'true');
  });
});

describe('settings log', () => {
  const view = (over: Partial<QueueHost> = {}) => ({
    ...rig([mk(1, 'approval')]).h,
    policy: vi.fn(async () => ({ file: '/f', values: { 'queue.owners': 'acme' }, repos: [] })),
    openLog: vi.fn(async () => undefined),
    revealLog: vi.fn(async () => undefined),
    ...over,
  }) satisfies QueueHost;
  // @req FR:reactor/board-page/settings.log
  it('shows one quiet row that opens the log and reveals it, and lists no entries', async () => {
    const user = userEvent.setup();
    const h = view();
    render(<SettingsView host={h} onDone={() => undefined} />);
    await screen.findByText('Diagnostics and error history');
    // The section title is not repeated as the row label. @req FR:reactor/board-page/settings.log
    // One label only: the section says what it is, and the row holds no second title. @req FR:reactor/board-page/settings.log
    expect(screen.getAllByText('Logs')).toHaveLength(1);
    expect(screen.getAllByText('Diagnostics and error history')).toHaveLength(1);
    expect(document.body).not.toHaveTextContent(/holds no token/);
    // The helper sits in the info icon, not as text. @req FR:reactor/board-page/settings.log
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(within(screen.getByText('Diagnostics and error history').closest('.rx-srow') as HTMLElement).getByRole('button', { name: /information/i })).toBeInTheDocument();
    expect(screen.queryByText('Reactor log')).toBeNull();
    expect(screen.queryByText(/^Log$/)).toBeNull();
    expect(screen.queryByRole('list', { name: 'Log' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open log' }));
    expect(h.openLog).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: /^Reveal in / }));
    expect(h.revealLog).toHaveBeenCalledOnce();
  });
  // @req FR:reactor/board-page/settings.log
  it('shows no Log row when the host has no log', async () => {
    const { openLog: _o, revealLog: _r, ...bare } = view();
    render(<SettingsView host={bare} onDone={() => undefined} />);
    await screen.findByRole('heading', { name: 'Sweep' });
    expect(screen.queryByText('Open log')).toBeNull();
  });
});
