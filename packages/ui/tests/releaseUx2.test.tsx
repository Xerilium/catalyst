import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QueueHost, SetupItem, SetupView } from '../src';
import { ChatPanel } from '../src/ChatPanel';
import { SetupDialog, closeSetup } from '../src/SetupDialog';
import type { ActivityEvent, ChatView } from '../src/chat';
import { mk, rig, show } from './rig';

vi.mock('@xterm/xterm', () => ({ Terminal: class { cols = 80; rows = 24; open() {} write() {} onData() {} dispose() {} focus() {} resize() {} attachCustomKeyEventHandler() {} } }));
vi.mock('@xterm/xterm/css/xterm.css', () => ({}));

afterEach(() => { cleanup(); closeSetup(); vi.useRealTimers(); });

describe('a held action', () => {
  const rows = () => [mk(1, 'approval', { importance: 'blocker' }, { action: 'approve', minutes: 1 }), mk(2, 'decision', { ask: 'Pick', question: { version: 1, id: 's1', summary: 's', state: 'open', questions: [{ id: 'q1', header: 'H', question: 'Which way?', options: [{ label: 'One' }, { label: 'Two' }] }] } }, { action: 'decide', minutes: 4 })];
  const start = async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup();
    const setAction = vi.fn(async () => undefined);
    const r = rig(rows(), { open: { approval: true, decision: true } } as never, {}, { setAction } as never);
    await show(r);
    await user.click(screen.getByTestId('focus-start'));
    await user.click(screen.getByTestId('focus-primary'));
    await user.keyboard('{Escape}');
    return { user, setAction };
  };
  const row = (n: number) => document.querySelector(`li.rx-row[data-key="acme/app#${n}"]`) as HTMLElement;

  // @req FR:reactor/focus/undo.hold.keep.row
  it('marks its row and turns its actions off until it is sent', async () => {
    const { setAction } = await start();
    expect(row(1)).toHaveTextContent('Sending in a moment');
    expect(within(row(1)).getByRole('button', { name: 'Action' })).toBeDisabled();
    expect(row(2)).not.toHaveTextContent('Sending in a moment');
    await act(async () => { vi.advanceTimersByTime(8100); });
    expect(setAction).toHaveBeenCalledTimes(1);
    expect(row(1)).not.toHaveTextContent('Sending in a moment');
  });
  // @req FR:reactor/focus/undo.hold.keep.key
  it.each(['{Control>}z{/Control}', '{Meta>}z{/Meta}'])('is undone on the board with %s', async (keys) => {
    const { user, setAction } = await start();
    expect(screen.getByTestId('focus-held-undo')).toHaveAttribute('aria-keyshortcuts', 'Meta+Z Control+Z');
    await user.keyboard(keys);
    expect(screen.queryByTestId('focus-held-undo')).toBeNull();
    expect(row(1)).not.toHaveTextContent('Sending in a moment');
    await act(async () => { vi.advanceTimersByTime(9000); });
    expect(setAction).not.toHaveBeenCalled();
  });
  // @req FR:reactor/focus/undo.hold.keep.key
  it('keeps the key of a text field', async () => {
    const { user } = await start();
    await user.click(screen.getByRole('searchbox'));
    await user.keyboard('{Control>}z{/Control}');
    expect(screen.getByTestId('focus-held-undo')).toBeInTheDocument();
  });
  // @req FR:reactor/focus/undo.hold.keep.scope
  it('undone from another walk, keeps the card on screen and says so', async () => {
    const { user, setAction } = await start();
    await user.click(within(document.querySelector('section[data-group-id="decision"]') as HTMLElement).getAllByRole('button', { name: 'Focus these' })[0]!);
    expect(screen.getByRole('article')).toHaveTextContent('Subject 2');
    await user.click(screen.getByTestId('focus-held-undo'));
    expect(screen.getByRole('article')).toHaveTextContent('Subject 2');
    expect(screen.getByText('Approve was cancelled and not sent.')).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(9000); });
    expect(setAction).not.toHaveBeenCalled();
  });
});

describe('the fix button of a chat note', () => {
  const view = (activity: ActivityEvent[]): ChatView => ({ chatId: 'c1', kind: 'pr', title: 'acme/app#7', prNumber: 7, repo: 'acme/app', state: 'idle', presence: 'offline', messages: [], queued: [], plan: false, commands: [], spawned: [], canDesktop: false, activity } as unknown as ChatView);
  const at = '2026-03-01T10:00:00Z';
  const note = (text: string): ActivityEvent => ({ id: `hist:${text}`, ts: at, updated: at, kind: 'merge', text, summary: text, state: 'info', actor: 'reactor', key: 'acme/app#7' });
  const label = note('acme/app has no “Status: WIP” label to warn other agents off a PR. Reactor works without it.');
  const loop = note('Not merged yet: It needs a clean PR loop on the latest commit.');
  const mount = (ev: ActivityEvent, over: { send?: () => Promise<unknown>; post?: (p: string) => Promise<unknown>; askLoop?: () => Promise<boolean>; open?: () => Promise<ChatView> } = {}) => {
    const send = vi.fn(over.send ?? (async () => undefined));
    const post = vi.fn(over.post ?? (async () => ({})));
    const askLoop = vi.fn(over.askLoop ?? (async () => true));
    const host = { open: vi.fn(async () => view([ev])), openReactor: vi.fn(), attach: vi.fn(), desktop: vi.fn(), send, interrupt: vi.fn(), reset: vi.fn(), settings: vi.fn(), close: vi.fn(), signIn: vi.fn(), stream: vi.fn(() => () => undefined) } as never;
    render(<ChatPanel host={host} target={{ kind: 'pr', repo: 'acme/app', prNumber: 7 }} title="App 7" open={() => undefined} onClose={() => undefined} activity={{ retry: vi.fn(), startAnyway: vi.fn(), post, askLoop, pending: [ev] }} />);
    return { send, post, askLoop };
  };
  const button = (name: string) => screen.findByRole('button', { name });

  // @req FR:reactor/chat/read.activity.fix
  it('posts through the host client, and stays off as Added', async () => {
    const user = userEvent.setup();
    const { post } = mount(label);
    await user.click(await button('Add label'));
    expect(post).toHaveBeenCalledWith('/api/driver/wip-label/acme/app');
    expect(await button('Added')).toBeDisabled();
  });
  // @req FR:reactor/chat/read.activity.fix
  it('shows the reason of the host and comes back on a failure', async () => {
    const user = userEvent.setup();
    mount(label, { post: async () => { throw new Error('No permission to make labels.'); } });
    await user.click(await button('Add label'));
    expect(await screen.findByText(/No permission to make labels\./)).toBeInTheDocument();
    expect(await button('Add label')).toBeEnabled();
  });
  // @req FR:reactor/chat/read.activity.fix
  it('sends a prompt once, and shows it in the title', async () => {
    const user = userEvent.setup();
    let done: () => void = () => undefined;
    const { send, askLoop } = mount(loop, { send: () => new Promise<void>((ok) => { done = ok; }) });
    const b = await button('Loop');
    await waitFor(() => expect(b).toBeEnabled());
    expect(b).toHaveAttribute('title', '/catalyst:pr-loop 7');
    await user.click(b);
    expect(askLoop).toHaveBeenCalledTimes(1);
    expect(b).toBeDisabled();
    await act(async () => done());
    expect(await button('Sent')).toBeDisabled();
    expect(send).toHaveBeenCalledTimes(1);
  });
  // @req FR:reactor/actions/loop.cost
  it('sends nothing when the owner declines the cost of a Loop', async () => {
    const user = userEvent.setup();
    const { send } = mount(loop, { askLoop: async () => false });
    const b = await button('Loop');
    await waitFor(() => expect(b).toBeEnabled());
    await user.click(b);
    expect(send).not.toHaveBeenCalled();
    expect(await button('Loop')).toBeEnabled();
  });
});

describe('a hidden setup session that fails', () => {
  // @req FR:reactor/setup/signin.cancel
  it('raises an error notice with a way back', async () => {
    const user = userEvent.setup();
    let failed = false;
    const view = (): SetupView => ({ platform: 'darwin', offline: false, ready: 5, done: false, items: (['git', 'node', 'gh', 'claude', 'github-auth', 'claude-auth'] as const).map((id): SetupItem => ({ id, state: 'ready', actual: 'ready', needs: [], purpose: 'board', reason: '', skipped: false, ...(id === 'claude-auth' ? { state: 'needs-signin', actual: 'needs-signin', session: { kind: 'signin', terminal: 'panel', command: 'claude', ...(failed ? { failed: 'It stopped.' } : {}) } } : {}) })) });
    const h = { setup: vi.fn(async () => view()), setupStop: vi.fn(async () => undefined), onSetupOut: vi.fn(() => () => undefined), setupInput: vi.fn(), setupResize: vi.fn() };
    const r = rig([mk(1, 'approval')], {}, {}, h as unknown as Partial<QueueHost>);
    await show(r);
    const d = await screen.findByRole('dialog', { name: 'Set up Reactor' });
    await user.click(within(d).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Set up Reactor' })).toBeNull());
    failed = true;
    expect((await screen.findAllByText(/setup did not finish/, undefined, { timeout: 4000 })).length).toBeGreaterThan(0);
    await user.click(screen.getAllByRole('button', { name: 'Show setup' })[0]!);
    expect(await screen.findByRole('dialog', { name: 'Set up Reactor' })).toBeInTheDocument();
  });
});
