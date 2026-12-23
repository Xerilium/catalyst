import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatPanel, type ChatTarget } from '../src/ChatPanel';
import { ChatFail, type ChatEvent, type ChatHost, type ChatView } from '../src/chat';
import './setup';

afterEach(cleanup);
const base = (o: Partial<ChatView> = {}): ChatView => ({ chatId: 'c1', kind: 'pr', title: 'acme/app#7', prNumber: 7, repo: 'acme/app', state: 'idle', messages: [], pending: [], queued: [], plan: false, commands: ['review', 'sweep'], spawned: [], canDesktop: true, ...o });

function rig(first: ChatView | Error, target?: ChatTarget) {
  let push: (e: ChatEvent) => void = () => undefined;
  const host: ChatHost = {
    open: vi.fn(async () => { if (first instanceof Error) throw first; return first; }),
    openReactor: vi.fn(async () => base({ kind: 'reactor', title: 'Reactor', chatId: 'rx' })),
    attach: vi.fn(async (id: string) => base({ chatId: id, kind: 'repo', title: 'acme/other' })),
    desktop: vi.fn(async () => undefined),
    send: vi.fn(async () => undefined), interrupt: vi.fn(async () => undefined), answer: vi.fn(async () => undefined),
    settings: vi.fn(async (_id, p) => base({ ...p })), close: vi.fn(async () => undefined), signIn: vi.fn(async () => undefined),
    stream: vi.fn((_id, fn) => { push = fn; return () => undefined; }),
  };
  const onClose = vi.fn();
  const onMonitoring = vi.fn();
  render(<ChatPanel host={host} target={target ?? { kind: 'pr', repo: 'acme/app', prNumber: 7 }} title="App 7" open={() => undefined} onClose={onClose} onMonitoring={onMonitoring} />);
  return { host, onClose, onMonitoring, push: (e: ChatEvent) => act(() => push(e)) };
}

describe('chat panel', () => {
  // @req FR:reactor/chat/parity.history
  // @req FR:reactor/chat/parity.stream
  it('shows the earlier messages oldest first, tool steps folded with their result, and streams new text', async () => {
    const r = rig(base({ messages: [{ id: 'a', role: 'owner', text: 'Why red?' }, { id: 'b', role: 'tool', text: 'Read ci.log', tool: { name: 'Read' }, result: 'boom' }, { id: 'c', role: 'agent', text: 'A flaky test.' }] }));
    const log = await screen.findByRole('log');
    expect(within(log).getAllByText(/Why red\?|Read ci.log|A flaky test\./).map((x) => x.textContent)).toEqual(['Why red?', 'Read ci.log', 'A flaky test.']);
    r.push({ type: 'delta', id: 'c', text: ' More.' });
    expect(await within(log).findByText('A flaky test. More.')).toBeInTheDocument();
    r.push({ type: 'delta', id: 'new', text: 'Hel' });
    r.push({ type: 'delta', id: 'new', text: 'lo' });
    expect(await within(log).findByText('Hello')).toBeInTheDocument();
  });
  // @req FR:reactor/chat/parity.send
  it('sends the message on Enter and keeps a line break on Shift+Enter', async () => {
    const user = userEvent.setup();
    const r = rig(base());
    const box = await screen.findByRole('textbox', { name: 'Message' });
    await waitFor(() => expect(box).toBeEnabled());
    await user.type(box, 'Fix it{Shift>}{Enter}{/Shift}now{Enter}');
    await waitFor(() => expect(r.host.send).toHaveBeenCalledWith('c1', { text: 'Fix it\nnow' }));
    expect(box).toHaveValue('');
  });
  // @req FR:reactor/chat/parity.send
  it('shows a queued message and a Stop button while the agent works, and Stop interrupts', async () => {
    const user = userEvent.setup();
    const r = rig(base({ state: 'turn', queued: ['and then this'] }));
    expect(await screen.findByText('and then this')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect(r.host.interrupt).toHaveBeenCalledWith('c1');
  });
  // @req FR:reactor/chat/parity.permission
  // @req FR:reactor/chat/parity.permission.always
  it('shows a permission prompt inline with Allow, Allow always for this session, and Deny', async () => {
    const user = userEvent.setup();
    const r = rig(base({ state: 'turn', pending: [{ id: 'p1', tool: 'Bash', target: 'pnpm test' }] }));
    const prompt = await screen.findByRole('group', { name: /Permission for Bash/ });
    expect(prompt).toHaveTextContent('Allow Bash: pnpm test?');
    // The prompt is the decision panel: pick an option, then submit. @req FR:reactor/decisions/structured.actions.chat
    for (const name of [/^Allow always/, /^Allow(?! always)/, /Deny/]) {
      await user.click(within(prompt).getByRole('radio', { name }));
      await user.click(within(prompt).getByRole('button', { name: 'Submit answer' }));
    }
    expect(vi.mocked(r.host.answer).mock.calls.map((c) => c[2])).toEqual(['always', 'allow', 'deny']);
  });
  // @req FR:reactor/chat/parity.commands
  it('suggests the slash commands the host lists', async () => {
    const user = userEvent.setup();
    rig(base());
    const box = await screen.findByRole('textbox', { name: 'Message' });
    await waitFor(() => expect(box).toBeEnabled());
    await user.type(box, '/re');
    expect(await screen.findByRole('button', { name: '/review' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '/sweep' })).toBeNull();
  });
  // @req FR:reactor/chat/parity.settings
  it('sets the model, the effort, and plan mode', async () => {
    const user = userEvent.setup();
    const r = rig(base());
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Model' }), 'opus');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Effort' }), 'high');
    await user.click(screen.getByRole('switch', { name: 'Plan mode' }));
    expect(vi.mocked(r.host.settings).mock.calls.map((c) => c[1])).toEqual([{ model: 'opus' }, { effort: 'high' }, { plan: true }]);
  });
  // @req FR:reactor/chat/own.busy
  // @req FR:reactor/chat/own.busy.send
  it('says Agent is running while a run uses the session, and offers to stop the run and send', async () => {
    const user = userEvent.setup();
    const r = rig(base({ state: 'busy', busyBy: { runId: 'r9', action: 'Review' }, messages: [{ id: 'a', role: 'owner', text: 'hi' }] }));
    expect(await screen.findByText(/Agent is running \(Review\)/)).toBeInTheDocument();
    expect(screen.getByText('hi')).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'now');
    await user.click(screen.getByRole('button', { name: 'Stop the run and send' }));
    expect(r.host.send).toHaveBeenCalledWith('c1', { text: 'now', interruptRun: true });
  });
  // @req FR:reactor/chat/errors.plain
  // @req FR:reactor/chat/errors.next
  it('shows one sentence with one next action, and the action signs in', async () => {
    const user = userEvent.setup();
    const r = rig(base({ state: 'error', error: { text: 'Claude Code is not signed in.', next: 'Sign in to Claude Code' } }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Claude Code is not signed in.');
    await user.click(screen.getByRole('button', { name: 'Sign in to Claude Code' }));
    expect(r.host.signIn).toHaveBeenCalled();
  });
  // @req FR:reactor/chat/open.entry.none
  // @req FR:reactor/chat/open.cloud
  it('says in one sentence why a PR has no chat, and offers the next action', async () => {
    const user = userEvent.setup();
    const r = rig(new ChatFail('A cloud run has no chat in Reactor. Open its session on the web.', 'Open monitoring'));
    expect(await screen.findByRole('alert')).toHaveTextContent('A cloud run has no chat in Reactor.');
    await user.click(screen.getByRole('button', { name: 'Open monitoring' }));
    expect(r.onMonitoring).toHaveBeenCalled();
  });
  // @req FR:reactor/chat/parity.close
  it('closes the chat on the host when the panel closes, which keeps the session', async () => {
    const r = rig(base());
    await screen.findByRole('log');
    cleanup();
    expect(r.host.close).toHaveBeenCalledWith('c1');
  });
  // @req FR:reactor/chat/parity.attach
  it('attaches an image and sends it with the message', async () => {
    const user = userEvent.setup();
    const r = rig(base());
    const box = await screen.findByRole('textbox', { name: 'Message' });
    await waitFor(() => expect(box).toBeEnabled());
    await user.upload(screen.getByLabelText('Attach image'), new File(['x'], 'shot.png', { type: 'image/png' }));
    await user.type(box, 'see{Enter}');
    await waitFor(() => expect(r.host.send).toHaveBeenCalled());
    expect(vi.mocked(r.host.send).mock.calls[0]![1]).toMatchObject({ text: 'see', attachments: [{ mediaType: 'image/png' }] });
  });

  // @req FR:reactor/chat/open.@http.desktop
  // @req FR:reactor/chat/open.replace
  it('opens Claude Desktop only from the chat menu, as an explicit choice', async () => {
    const user = userEvent.setup();
    const r = rig(base());
    await screen.findByRole('log');
    expect(r.host.desktop).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Chat menu' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Open in Claude Desktop' }));
    expect(r.host.desktop).toHaveBeenCalledWith('c1');
  });
  // @req FR:reactor/chat/kinds.reactor
  it('opens the Reactor chat with no PR', async () => {
    const r = rig(base(), { kind: 'reactor' });
    await screen.findByRole('log');
    expect(r.host.openReactor).toHaveBeenCalled();
    expect(r.host.open).not.toHaveBeenCalled();
  });
  // @req FR:reactor/chat/kinds.spawn.link
  it('links a session the chat started, opens it on top, and goes back', async () => {
    const user = userEvent.setup();
    const r = rig(base({ spawned: [{ chatId: 'c9', repo: 'acme/other' }] }));
    await user.click(await screen.findByRole('button', { name: 'Open chat: acme/other' }));
    await waitFor(() => expect(r.host.attach).toHaveBeenCalledWith('c9'));
    await user.click(await screen.findByRole('button', { name: 'Back' }));
    await waitFor(() => expect(r.host.open).toHaveBeenCalledTimes(2));
    cleanup();
    expect(vi.mocked(r.host.close).mock.calls.map((c) => c[0]).sort()).toEqual(['c1', 'c9']);
  });
});
