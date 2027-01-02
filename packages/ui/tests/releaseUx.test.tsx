import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueuePage, type QueueHost, type SetupItem, type SetupView } from '../src';
import { SetupDialog, closeSetup } from '../src/SetupDialog';
import { list, mk, NOW, rig, show } from './rig';

vi.mock('@xterm/xterm', () => ({ Terminal: class { cols = 80; rows = 24; open() {} write() {} onData() {} dispose() {} focus() {} resize() {} attachCustomKeyEventHandler() {} } }));
vi.mock('@xterm/xterm/css/xterm.css', () => ({}));

afterEach(() => { cleanup(); closeSetup(); vi.useRealTimers(); });
const css = (f: string) => readFileSync(resolve(process.cwd(), 'src', f), 'utf8');

describe('Answer on a row', () => {
  // @req FR:reactor/board-page/cta.answer
  it('never hides the Answer button', () => {
    expect(css('page.css')).not.toMatch(/\.rx-answer[^{]*\{[^}]*opacity: 0/);
  });
});

describe('a later read that fails', () => {
  const flaky = () => {
    let fail = false;
    let changed = () => {};
    const rows = [mk(1, 'approval', {}, { action: 'approve' })];
    const r = rig(rows, { open: { approval: true } } as never, {}, {
      queue: vi.fn(async () => { if (fail) throw new Error('GitHub is down'); return list(rows); }),
      subscribe: vi.fn((fn: () => void) => { changed = fn; return () => undefined; }),
    });
    return { r, read: async (bad: boolean) => { fail = bad; await act(async () => changed()); } };
  };
  // @req FR:reactor/board-page/state.error.keep
  // @req FR:reactor/board-page/state.error.keep.clear
  it('keeps the board, raises a notice with Retry, and clears it on the next good read', async () => {
    const user = userEvent.setup();
    const { r, read } = flaky();
    await show(r);
    await read(true);
    expect(screen.queryByText('Could not read the board')).toBeNull();
    expect(screen.getByText('Subject 1')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Notifications/ }));
    expect((await screen.findAllByText(/Could not refresh: GitHub is down/)).length).toBeGreaterThan(0);
    const reads = vi.mocked(r.h.queue).mock.calls.length;
    await read(false);
    await waitFor(() => expect(screen.queryByText(/Could not refresh/)).toBeNull());
    expect(vi.mocked(r.h.queue).mock.calls.length).toBeGreaterThan(reads);
  });
});

describe('a row with no details', () => {
  // @req FR:reactor/board-page/details.toggle.none.open
  it('opens the PR on a row click', async () => {
    const user = userEvent.setup();
    const r = rig([mk(1, 'approval', { brief: undefined }, { action: 'approve' })], { open: { approval: true } } as never);
    await show(r);
    const row = document.querySelector('li.rx-row') as HTMLElement;
    expect(row).not.toHaveAttribute('data-more');
    await user.click(within(row).getByText('Subject 1'));
    expect(r.h.open).toHaveBeenCalledWith('https://github.com/acme/app/pull/1');
  });
});

describe('first run', () => {
  // @req FR:reactor/board-page/open.empty.first
  // @req FR:reactor/board-page/state.loading.own.screens
  it('shows the title and one Add repos button, with no own-repos note', async () => {
    const r = rig([], {}, {}, { status: async () => ({ ownOnly: true }), policy: vi.fn(async () => ({ values: {} })) as never });
    await show(r);
    const hero = (await screen.findByText('Choose what Reactor reads')).closest('.rx-hero') as HTMLElement;
    expect(within(hero).getAllByRole('button')).toHaveLength(1);
    expect(within(hero).getByRole('button', { name: 'Add repos' })).toBeInTheDocument();
    expect(hero.querySelector('p')).toBeNull();
    expect(screen.queryByText(/Only your own repos/)).toBeNull();
  });
});

describe('closing Setup during a sign-in', () => {
  const view = (session: boolean): SetupView => {
    const items = (['git', 'node', 'gh', 'claude', 'github-auth', 'claude-auth'] as const).map((id): SetupItem => ({ id, state: 'ready', actual: 'ready', needs: [], purpose: 'board', reason: '', skipped: false, ...(id === 'claude-auth' ? { state: 'needs-signin', actual: 'needs-signin', ...(session ? { session: { kind: 'signin', terminal: 'panel', command: 'claude' } } : {}) } : {}) }));
    return { platform: 'darwin', offline: false, items, ready: 5, done: false };
  };
  const host = () => {
    const h = { open: vi.fn(), setup: vi.fn(async () => view(true)), setupStop: vi.fn(async () => undefined), onSetupOut: vi.fn(() => () => undefined), setupInput: vi.fn(), setupResize: vi.fn() };
    return h;
  };
  // @req FR:reactor/setup/signin.cancel
  it('offers a way back to the running session from the tray', async () => {
    const user = userEvent.setup();
    const h = host();
    const r = rig([mk(1, 'approval')], {}, {}, h as never);
    await show(r);
    const d = await screen.findByRole('dialog', { name: 'Set up Reactor' });
    await user.click(within(d).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click((await screen.findAllByRole('button', { name: 'Show setup' }))[0]!);
    expect(await screen.findByRole('dialog', { name: 'Set up Reactor' })).toBeInTheDocument();
  });
  // @req FR:reactor/setup/signin.cancel
  it('stays on a backdrop click, hides on Esc, and keeps the session', async () => {
    const user = userEvent.setup();
    const h = host();
    render(<SetupDialog host={h as unknown as QueueHost} />);
    const d = await screen.findByRole('dialog', { name: 'Set up Reactor' });
    await user.click(document.querySelector('.fui-DialogSurface__backdrop') as HTMLElement);
    expect(screen.getByRole('dialog', { name: 'Set up Reactor' })).toBe(d);
    d.focus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(h.setupStop).not.toHaveBeenCalled();
  });
});

describe('leaving Focus with a held action', () => {
  const rows = () => [mk(1, 'approval', { importance: 'blocker' }, { action: 'approve', minutes: 1 }), mk(2, 'approval', {}, { action: 'approve', minutes: 4 })];
  const start = async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup();
    const setAction = vi.fn(async () => undefined);
    const r = rig(rows(), { open: { approval: true } } as never, {}, { setAction } as never);
    await show(r);
    await user.click(screen.getByTestId('focus-start'));
    await user.click(screen.getByTestId('focus-primary'));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Focus' })).toBeNull();
    return { user, setAction };
  };
  // @req FR:reactor/focus/undo.hold.keep
  // @req FR:reactor/focus/undo.hold.keep.notice
  it('keeps the timer running and shows Undo on the board', async () => {
    const { setAction } = await start();
    expect(screen.getByTestId('focus-held-undo')).toBeInTheDocument();
    expect(setAction).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(8100); });
    expect(setAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('focus-held-undo')).toBeNull();
  });
  // @req FR:reactor/focus/undo.hold.keep.undo
  it('cancels from the board and returns to the same card', async () => {
    const { user, setAction } = await start();
    await user.click(screen.getByTestId('focus-held-undo'));
    await act(async () => { vi.advanceTimersByTime(9000); });
    expect(setAction).not.toHaveBeenCalled();
    await user.click(screen.getByTestId('focus-start'));
    expect(screen.getByRole('article')).toHaveTextContent('Subject 1');
  });
  // @req FR:reactor/focus/undo.hold.keep
  it('still offers Undo after a return to Focus', async () => {
    const { user, setAction } = await start();
    await user.click(screen.getByTestId('focus-start'));
    expect(screen.getByRole('article')).toHaveTextContent('Subject 2');
    await user.click(screen.getByTestId('focus-held-undo'));
    expect(screen.getByRole('article')).toHaveTextContent('Subject 1');
    await act(async () => { vi.advanceTimersByTime(9000); });
    expect(setAction).not.toHaveBeenCalled();
  });
  // @req FR:reactor/focus/undo.hold.now
  it('sends at once on Send now and when the window closes', async () => {
    const { user, setAction } = await start();
    await user.click(screen.getByTestId('focus-send-now'));
    await waitFor(() => expect(setAction).toHaveBeenCalledTimes(1));
    cleanup();
    const again = await start();
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    await waitFor(() => expect(again.setAction).toHaveBeenCalledTimes(1));
  });
});

describe('the Undo notice', () => {
  const start = async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup();
    const r = rig([mk(1, 'approval', {}, { action: 'approve' }), mk(2, 'approval', {}, { action: 'approve' })], { open: { approval: true } } as never, {}, { setAction: vi.fn(async () => undefined) } as never);
    await show(r);
    await user.click(screen.getByTestId('focus-start'));
    await user.click(screen.getByTestId('focus-primary'));
  };
  // @req FR:reactor/focus/undo.hold.notice.overlay
  it('sits over the bottom of the view, after the card', async () => {
    await start();
    const notice = document.querySelector('.rx-fo-held') as HTMLElement;
    expect(screen.getByRole('article').compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(css('focus/focus.css')).toMatch(/\.rx-fo-held \{[^}]*position: sticky;[^}]*(bottom|inset-block-end):/);
  });
  // @req FR:reactor/focus/undo.hold.notice.count
  it('counts down the seconds and announces only once', async () => {
    await start();
    const notice = () => document.querySelector('.rx-fo-held') as HTMLElement;
    expect(notice()).toHaveTextContent('in 8 seconds');
    const said = () => screen.getByTestId('focus-held-said').textContent;
    const first = said();
    expect(first).toMatch(/Approve/);
    await act(async () => { vi.advanceTimersByTime(3000); });
    expect(notice()).toHaveTextContent('in 5 seconds');
    expect(said()).toBe(first);
    expect(notice().closest('[role=status], [aria-live]')).toBeNull();
    expect(notice().getAttribute('role')).not.toBe('status');
  });
});

describe('a failed action in Focus', () => {
  // @req FR:reactor/focus/states.action.retry
  // @req FR:reactor/focus/states.action.dismiss
  it('offers Try again, which sends it again, and a dismiss button', async () => {
    const user = userEvent.setup();
    let fail = true;
    const setAction = vi.fn(async () => { if (fail) throw new Error('GitHub said no'); });
    const r = rig([mk(1, 'approval', {}, { action: 'approve' }), mk(2, 'approval', {}, { action: 'approve' })], { open: { approval: true } } as never, {}, { setAction } as never);
    await show(r);
    await user.click(screen.getByTestId('focus-start'));
    const view = () => within(screen.getByTestId('focus-view'));
    const failOnce = async () => { await user.click(screen.getByTestId('focus-primary')); await user.click(screen.getByTestId('focus-send-now')); await view().findByText('GitHub said no'); };
    await failOnce();
    await user.click(view().getByRole('button', { name: 'Dismiss' }));
    expect(view().queryByText('GitHub said no')).toBeNull();
    await failOnce();
    fail = false;
    const calls = setAction.mock.calls.length;
    await user.click(within(view().getByText('GitHub said no').closest('[role=alert]') as HTMLElement).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(setAction.mock.calls.length).toBe(calls + 1));
    expect(view().queryByText('GitHub said no')).toBeNull();
  });
});
