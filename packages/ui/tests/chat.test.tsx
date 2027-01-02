import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { a11yFaults, MODEL_PILL } from './a11y';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatPanel, type ChatTarget } from '../src/ChatPanel';
import type { AgentInfo } from '../src/agents';
import { ChatWithAgent } from '../src/agentsUi';
import { ChatFail, type ChatEvent, type ChatHost, type ChatView } from '../src/chat';
import './setup';

afterEach(() => { cleanup(); vi.useRealTimers(); });
const base = (o: Partial<ChatView> = {}): ChatView => ({ chatId: 'c1', kind: 'pr', title: 'acme/app#7', prNumber: 7, repo: 'acme/app', state: 'idle', presence: 'available', messages: [{ id: 'z', role: 'agent', text: 'Ready.' }], queued: [], plan: false, commands: ['review', 'sweep'], spawned: [], canDesktop: true, ...o });
const TORI = { kind: 'reactor' } as ChatTarget;
const toriView = () => base({ kind: 'reactor', title: 'Tori', chatId: 'rx' });
const css = readFileSync('src/chat.css', 'utf8');
/** Gives each message 100px and the feed 300px, so the last three messages are in the bottom view and the rest are history. */
const sized = () => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(100);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300);
};
afterEach(() => vi.restoreAllMocks());

function rig(first: ChatView | Error, target?: ChatTarget, sessions?: NonNullable<Parameters<typeof ChatPanel>[0]['sessions']>, extra: Partial<ChatHost> = {}) {
  let push: (e: ChatEvent) => void = () => undefined;
  const host: ChatHost = {
    open: vi.fn(async () => { if (first instanceof Error) throw first; return first; }),
    openReactor: vi.fn(async () => (!(first instanceof Error) && first.kind === 'reactor' ? first : base({ kind: 'reactor', title: 'Tori', chatId: 'rx' }))),
    attach: vi.fn(async (id: string) => base({ chatId: id, kind: 'repo', title: 'acme/other' })),
    desktop: vi.fn(async () => undefined),
    send: vi.fn(async () => undefined), interrupt: vi.fn(async () => undefined), reset: vi.fn(async () => undefined),
    settings: vi.fn(async (_id, p) => base({ ...p })), close: vi.fn(async () => undefined), signIn: vi.fn(async () => undefined),
    stream: vi.fn((_id, fn) => { push = fn; return () => undefined; }),
    ...extra,
  };
  const onClose = vi.fn();
  const onMonitoring = vi.fn();
  render(<ChatPanel host={host} target={target ?? { kind: 'pr', repo: 'acme/app', prNumber: 7 }} title="App 7" open={() => undefined} onClose={onClose} onMonitoring={onMonitoring} {...(sessions ? { sessions } : {})} />);
  return { host, onClose, onMonitoring, push: (e: ChatEvent) => act(() => push(e)) };
}
const feedOf = () => screen.findByRole('feed');
const boxOf = async () => { const b = await screen.findByRole('textbox', { name: 'Message' }); await waitFor(() => expect(b).toBeEnabled()); return b; };

describe('chat panel', () => {
  // @req FR:reactor/board-page/look.a11y
  it('names every control of a chat and of Tori', async () => {
    rig(base());
    await feedOf();
    expect(a11yFaults()).toEqual([]);
  });
  // @req FR:reactor/chat/parity.history
  // @req FR:reactor/chat/parity.stream
  it('shows the earlier messages oldest first, a step as one row with its result folded, and streams new text', async () => {
    const user = userEvent.setup();
    const r = rig(base({ messages: [{ id: 'a', role: 'owner', text: 'Why red?' }, { id: 'b', role: 'tool', text: 'Read ci.log', tool: { name: 'Read', target: 'ci.log' }, result: 'boom' }, { id: 'c', role: 'agent', text: 'A flaky test.' }] }));
    const log = await feedOf();
    expect(within(log).getAllByRole('article').map((x) => x.getAttribute('data-look'))).toEqual(['me', 'agent', 'agent']);
    expect(within(log).getByText('Why red?')).toBeInTheDocument();
    expect(screen.queryByText('boom')).toBeNull();
    await user.click(within(log).getByRole('button', { name: 'Read 1 file' }));
    await user.click(within(log).getByRole('button', { name: /Read ci.log/ }));
    expect(await screen.findByText('boom')).toBeInTheDocument();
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
    const box = await boxOf();
    await user.type(box, 'Fix it{Shift>}{Enter}{/Shift}now{Enter}');
    await waitFor(() => expect(r.host.send).toHaveBeenCalledWith('c1', { text: 'Fix it\nnow' }));
    expect(box).toHaveValue('');
  });
  // @req FR:reactor/chat/parity.send
  // @req FR:reactor/chat/composer.stop
  it('queues a message with a note and turns Send into Stop while the agent works with an empty box; text keeps it Send', async () => {
    const user = userEvent.setup();
    const r = rig(base({ state: 'turn', queued: ['and then this'] }));
    expect(await screen.findByText('and then this')).toBeInTheDocument();
    expect(screen.getByText('Queued')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    await user.type(await boxOf(), 'more');
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    await user.clear(screen.getByRole('textbox', { name: 'Message' }));
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect(r.host.interrupt).toHaveBeenCalledWith('c1');
  });
  // @req FR:reactor/chat/own.busy.send
  it('shows a message sent during a run as queued, with no alert and no error banner', async () => {
    const user = userEvent.setup();
    const busy = base({ state: 'busy', busyBy: { runId: 'r9', action: 'Review' } });
    const r = rig(busy);
    await user.type(await boxOf(), 'after the run{Enter}');
    expect(r.host.send).toHaveBeenCalledWith('c1', { text: 'after the run' });
    await r.push({ type: 'view', view: { ...busy, queued: ['after the run'] } });
    expect(await screen.findByText('after the run')).toBeInTheDocument();
    expect(screen.getByText('Queued')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/Wait for the run/)).toBeNull();
  });
  // @req NFR:reactor/chat/no-prompt
  it('never shows a permission prompt: no group, no Allow, no Deny', async () => {
    rig(base({ state: 'turn', messages: [{ id: 'a', role: 'tool', text: 'Bash gh pr checks 32', tool: { name: 'Bash', target: 'gh pr checks 32' } }] }));
    await feedOf();
    expect(screen.queryByRole('group', { name: /Permission/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Allow|Deny/ })).toBeNull();
  });
  // @req FR:reactor/chat/parity.commands
  // @req FR:reactor/chat/composer.slash
  it('lists the slash commands above the composer, and the arrows and Enter pick one', async () => {
    const user = userEvent.setup();
    rig(base());
    const box = await boxOf();
    await user.type(box, '/s');
    const list = await screen.findByRole('listbox', { name: 'Commands' });
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual([expect.stringContaining('/status'), '/sweep']);
    await user.keyboard('{ArrowDown}');
    expect(within(list).getByRole('option', { selected: true })).toHaveTextContent('/sweep');
    expect(box).toHaveAttribute('aria-activedescendant', 'rx-slash-1');
    await user.keyboard('{Enter}');
    expect(box).toHaveValue('/sweep ');
    expect(screen.queryByRole('listbox')).toBeNull();
    await user.clear(box);
    await user.type(box, '/re');
    expect(within(screen.getByRole('listbox')).queryByRole('option', { name: '/sweep' })).toBeNull();
    expect(within(screen.getByRole('listbox')).getByRole('option', { name: '/review' })).toBeInTheDocument();
  });
  // @req FR:reactor/chat/parity.settings
  // @req FR:reactor/chat/composer.model
  // @req FR:reactor/chat/composer.menu.no-plugin
  it('sets the model and the effort in one menu, sorted small to capable and low to high, and plan mode in the Plus menu with a Plan chip', async () => {
    const user = userEvent.setup();
    const r = rig(base({ defaultModel: 'opus', defaultEffort: 'high' }));
    const pill = await screen.findByRole('button', MODEL_PILL);
    expect(pill).toHaveTextContent('Opus · High');
    await user.click(pill);
    const models = (await screen.findAllByRole('menuitemradio')).map((x) => x.textContent);
    expect(models.slice(0, 5).map((x) => x?.replace(/(Uses|Opus|Sonnet).*$/, '$1'))).toHaveLength(5);
    const names = models.map((x) => x ?? '');
    expect(names.findIndex((x) => /^Haiku/.test(x))).toBeLessThan(names.findIndex((x) => /^Sonnet/.test(x)));
    expect(names.findIndex((x) => /^Sonnet/.test(x))).toBeLessThan(names.findIndex((x) => /^Opus/.test(x)));
    expect(names.findIndex((x) => /^Low/.test(x))).toBeLessThan(names.findIndex((x) => /^High/.test(x)));
    await user.click(screen.getByRole('menuitemradio', { name: /^Sonnet/ }));
    await user.click(screen.getByRole('button', MODEL_PILL));
    await user.click(await screen.findByRole('menuitemradio', { name: /^Extra high/ }));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    for (const n of ['Add files or photos', 'Slash commands']) expect(await screen.findByRole('menuitem', { name: n })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Plugins' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Add folder' })).toBeNull();
    await user.click(await screen.findByRole('menuitemradio', { name: 'Permission mode: Plan' }));
    expect(vi.mocked(r.host.settings).mock.calls.map((c) => c[1])).toEqual([{ model: 'sonnet' }, { effort: 'xhigh' }, { plan: true }]);
  });
  // @req FR:reactor/chat/composer.default
  it('names Default plainly when the host gives no default value', async () => {
    rig(base());
    expect(await screen.findByRole('button', MODEL_PILL)).toHaveTextContent('Default');
  });
  // @req FR:reactor/chat/composer.box
  it('has one round Send button with no text, disabled until there is text', async () => {
    const user = userEvent.setup();
    const r = rig(base());
    const send = await screen.findByRole('button', { name: 'Send' });
    expect(send).toBeDisabled();
    expect(send.textContent).toBe('');
    await user.type(await boxOf(), 'go');
    expect(send).toBeEnabled();
    await user.click(send);
    await waitFor(() => expect(r.host.send).toHaveBeenCalledWith('c1', { text: 'go' }));
    expect(screen.queryByLabelText('Attach image')).toBeNull();
  });
  // @req FR:reactor/chat/own.busy
  // @req FR:reactor/chat/own.busy.send
  // @req FR:reactor/chat/composer.strip
  it('shows a strip on the composer while a run uses the session, and sends into it without stopping it', async () => {
    const user = userEvent.setup();
    const r = rig(base({ state: 'busy', busyBy: { runId: 'r9', action: 'Review' }, messages: [{ id: 'a', role: 'owner', text: 'hi' }] }));
    const strip = await screen.findByText('The AI is running · Review');
    expect(strip.closest('.rx-composer')).not.toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('hi')).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'now');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(r.host.send).toHaveBeenCalledWith('c1', { text: 'now' });
  });
  // @req FR:reactor/chat/states.signedout
  it('replaces the feed with a Sign in action when Claude Code is signed out, and disables the composer', async () => {
    const user = userEvent.setup();
    const r = rig(base({ state: 'error', messages: [], error: { text: 'Claude Code is not signed in.', next: 'Sign in to Claude Code' } }));
    expect(await screen.findByText('Sign in to Claude Code to chat')).toBeInTheDocument();
    expect(screen.queryByRole('feed')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Sign in to Claude Code' }));
    expect(r.host.signIn).toHaveBeenCalled();
  });
  // @req FR:reactor/chat/errors.plain
  // @req FR:reactor/chat/errors.next
  // @req FR:reactor/chat/states.errors
  it('shows an error as a row in the feed with one action, and keeps the text that failed to send', async () => {
    const user = userEvent.setup();
    const r = rig(base());
    vi.mocked(r.host.send).mockRejectedValueOnce(new ChatFail('The agent stopped before it finished.', 'Try again'));
    const box = await boxOf();
    await user.type(box, 'hello{Enter}');
    const row = await screen.findByRole('alert');
    expect(row).toHaveTextContent('The agent stopped before it finished.');
    expect(within(await feedOf()).getByRole('alert')).toBe(row);
    expect(within(row).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(box).toHaveValue('hello');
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
  // @req FR:reactor/chat/read.retry
  it('offers Try again when a chat fails to open, and opens it on a second try', async () => {
    const user = userEvent.setup();
    const r = rig(new Error('The host did not answer.'));
    expect(await screen.findByRole('alert')).toHaveTextContent('The host did not answer.');
    vi.mocked(r.host.open).mockResolvedValueOnce(base());
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await feedOf();
    expect(r.host.open).toHaveBeenCalledTimes(2);
  });
  // @req FR:reactor/chat/parity.close
  it('keeps the chat on the host when the panel unmounts, and shows the history, the sent message and the queued one again on return', async () => {
    const view = base({ state: 'turn', messages: [{ id: 'h', role: 'agent', text: 'Earlier reply' }, { id: 'o', role: 'owner', text: 'My sent message' }], queued: ['My queued one'] });
    const r = rig(view);
    await feedOf();
    cleanup();
    expect(r.host.close).not.toHaveBeenCalled();
    rig(view);
    const log = await feedOf();
    expect(await within(log).findByText('Earlier reply')).toBeInTheDocument();
    expect(within(log).getByText('My sent message')).toBeInTheDocument();
    expect(within(log).getByText('My queued one')).toBeInTheDocument();
  });
  // @req FR:reactor/chat/parity.attach
  it('attaches an image and sends it with the message', async () => {
    const user = userEvent.setup();
    const r = rig(base());
    const box = await boxOf();
    await user.upload(screen.getByLabelText('Add files or photos'), new File(['x'], 'shot.png', { type: 'image/png' }));
    await user.type(box, 'see{Enter}');
    await waitFor(() => expect(r.host.send).toHaveBeenCalled());
    expect(vi.mocked(r.host.send).mock.calls[0]![1]).toMatchObject({ text: 'see', attachments: [{ mediaType: 'image/png' }] });
  });
  // @req FR:reactor/chat/open.@http.desktop
  // @req FR:reactor/chat/open.replace
  it('opens Claude Desktop only from the header icon button, as an explicit choice', async () => {
    const user = userEvent.setup();
    const r = rig(base());
    await feedOf();
    expect(r.host.desktop).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Open in Claude Desktop' }));
    expect(r.host.desktop).toHaveBeenCalledWith('c1');
  });
  // @req FR:reactor/chat/tab.header.desktop
  it('disables Open in Claude Desktop with a tip and shows no error when the host does not offer it', async () => {
    rig(base({ canDesktop: false }));
    await feedOf();
    const b = screen.getByRole('button', { name: 'Open in Claude Desktop' });
    expect(b).toBeDisabled();
    expect(b.closest('.rx-desktopw')).toHaveAttribute('title', expect.stringContaining('launch is turned on'));
  });
  // @req FR:reactor/chat/tab.header
  // @req FR:reactor/chat/tab.header.click
  it('has a Close button in the header that closes the chat, and every control of the chat takes clicks in the drag region', async () => {
    const user = userEvent.setup();
    const r = rig(base());
    await user.click(await screen.findByRole('button', { name: 'Close chat' }));
    expect(r.onClose).toHaveBeenCalled();
    const rule = (sel: string) => css.split('}').find((b) => b.includes(sel) && b.includes('-webkit-app-region'));
    expect(rule('.rx-chathead button')).toMatch(/no-drag/);
    expect(rule('.rx-chat button')).toMatch(/no-drag/);
    expect(rule('.rx-chat {')).toMatch(/no-drag/);
  });
  // @req FR:reactor/chat/head.presence
  // @req FR:reactor/chat/tab.header
  it('titles the header with the presence icon and the agent, with a tooltip on every icon, and no second presence', async () => {
    rig(base({ presence: 'working', state: 'turn', messages: [{ id: 'a', role: 'tool', text: 'Read FocusView.tsx', tool: { name: 'Read', target: 'src/FocusView.tsx' } }] }));
    const title = await screen.findByRole('heading', { level: 2 });
    expect(title).toHaveTextContent('app 7 AI');
    const head = title.closest('.rx-chathead') as HTMLElement;
    expect(within(head).getByTestId('presence-icon')).toHaveAttribute('aria-label', 'AI: Working · Reading FocusView.tsx');
    expect(head.querySelector('[role=status]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ask Tori about this chat' })).toBeNull();
    for (const b of within(head).getAllByRole('button')) { expect(b.getAttribute('aria-label')).toBeTruthy(); expect((b.closest('.rx-desktopw') ?? b).getAttribute('title')).toBe(b.getAttribute('aria-label')); }
  });
  // @req FR:reactor/chat/tab.pr.top
  it('puts the header in the host element it is given, and nowhere else', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const r = rig(base());
    cleanup();
    render(<ChatPanel host={r.host} target={{ kind: 'pr', repo: 'acme/app', prNumber: 7 }} title="App 7" open={() => undefined} onClose={() => undefined} headerHost={host} />);
    await feedOf();
    expect(within(host).getByRole('heading', { level: 2 })).toHaveTextContent('app 7 AI');
    expect(document.querySelectorAll('.rx-chathead')).toHaveLength(1);
    host.remove();
  });
  // @req FR:reactor/chat/reset
  // @req FR:reactor/chat/tab.header.menu
  it('resets the chat from the Chat menu after a confirm', async () => {
    const user = userEvent.setup();
    const r = rig(base());
    await user.click(await screen.findByRole('button', { name: 'Chat menu' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Reset chat' }));
    expect(r.host.reset).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: 'Reset' }));
    expect(r.host.reset).toHaveBeenCalledWith('c1');
  });
  // @req FR:reactor/board-page/ui.confirm
  it('hangs a confirm from a menu off the menu button, not the item that closes', async () => {
    const user = userEvent.setup();
    rig(base());
    const menu = await screen.findByRole('button', { name: 'Chat menu' });
    await user.click(menu);
    await user.click(await screen.findByRole('menuitem', { name: 'Reset chat' }));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.activeElement).toBe(menu));
  });
  // @req FR:reactor/chat/read.retry.once
  it.each([
    ['The AI stopped, and Reactor does not know why. Try again.', 'The AI stopped, and Reactor does not know why.'],
    ['Claude Code is not installed. Install it, then try again.', 'Claude Code is not installed. Install it.'],
  ])('says "try again" only on the button: %s', async (text, shown) => {
    rig(base({ error: { text, next: 'Try again' } }));
    const row = (await screen.findByRole('button', { name: 'Try again' })).closest('.rx-sysrow')!;
    expect(row).toHaveTextContent(`${shown}Try again`, { normalizeWhitespace: true });
    expect(row.textContent).toBe(`${shown}Try again`);
  });
  // @req FR:reactor/chat/read.markdown
  // @req FR:reactor/chat/read.code
  it('renders headings, tables, and code blocks with the language, a Copy button that says Copied, and a fold for a long block', async () => {
    const user = userEvent.setup();
    const write = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: write } });
    const long = Array.from({ length: 24 }, (_, i) => `line${i}`).join('\n');
    rig(base({ messages: [{ id: 'a', role: 'agent', text: '# Title\n\n| Name | Count |\n| --- | --- |\n| a | 1 |\n\n```ts\nconst x = 1;\n```\n\n```\n' + long + '\n```' }] }));
    expect(await screen.findByRole('heading', { name: 'Title' })).toBeInTheDocument();
    const table = screen.getByRole('table');
    expect(within(table).getByRole('columnheader', { name: 'Count' })).toBeInTheDocument();
    expect(within(table).getByRole('cell', { name: '1' })).toBeInTheDocument();
    expect(screen.getByText('ts')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Copy' })[0]!);
    expect(write).toHaveBeenCalledWith('const x = 1;');
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(screen.queryByText(/line20/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show all 24 lines' }));
    expect(screen.getByText(/line20/)).toBeInTheDocument();
  });
  // @req FR:reactor/chat/read.collapse
  // @req FR:reactor/chat/read.collapse.recent
  it('shows what the bottom view holds in full, folds a long message only once it is history above that view, and folds an automation prompt to 2 lines', async () => {
    const user = userEvent.setup();
    const long = (tag: string, n: number) => Array.from({ length: n }, (_, i) => `${tag} ${i + 1}`).join('\n\n');
    const later = Array.from({ length: 6 }, (_, i) => ({ id: `l${i}`, role: 'agent' as const, text: `later ${i}` }));
    sized();
    rig(base({ messages: [
      { id: 'a', role: 'agent', text: long('old', 30) },
      { id: 'b', role: 'owner', from: 'catalyst', text: '<command-name>/catalyst:fix-pr</command-name>\nUpdate the PR\nstep one\nstep two\nstep three' },
      ...later,
      { id: 'n', role: 'agent', text: long('new', 40) },
    ] }));
    await feedOf();
    expect(screen.getByText('new 40')).toBeInTheDocument();
    expect(screen.queryByText('old 30')).toBeNull();
    expect(screen.queryByText(/step two/)).toBeNull();
    expect(document.querySelector('.rx-cardname')).toHaveTextContent('Catalyst');
    expect(screen.getByText(/\/catalyst:fix-pr/, { selector: '.rx-cardcmd' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('old 30')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show less' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show prompt' }));
    expect(await screen.findByText(/step two/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide prompt' })).toBeInTheDocument();
  });
  // @req FR:reactor/chat/read.steps
  // @req FR:reactor/chat/read.steps.fold
  it('collapses tool steps by default into one row that names the count, and expands it', async () => {
    const user = userEvent.setup();
    const step = (i: number) => ({ id: `s${i}`, role: 'tool' as const, text: `Read f${i}`, tool: { name: 'Read', target: `f${i}.ts` }, result: 'ok' });
    rig(base({ messages: [step(1), step(2), step(3), { id: 'x', role: 'agent', text: 'Done.' }] }));
    const log = await feedOf();
    const group = within(log).getByRole('button', { name: /Read 3 files/ });
    expect(within(log).getAllByRole('article')).toHaveLength(2);
    expect(group).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('f1.ts')).toBeNull();
    await user.click(group);
    expect(await screen.findByText('f1.ts')).toBeInTheDocument();
  });
  // @req FR:reactor/chat/who.owner
  // @req FR:reactor/chat/who.automation
  // @req FR:reactor/chat/who.agents
  it('shows no name for the owner, a card with the mark and name for Reactor and Catalyst, and Sent by for any other AI', async () => {
    rig(base({ messages: [
      { id: 'a', role: 'owner', from: 'owner', text: 'mine' },
      { id: 'b', role: 'owner', from: 'reactor', text: 'sweep it' },
      { id: 'c', role: 'owner', from: 'catalyst', text: 'skill prompt' },
      { id: 'd', role: 'owner', from: 'gemini', text: 'from gemini' },
      { id: 'e', role: 'owner', from: 'agent', text: 'from some agent' },
      { id: 'f', role: 'owner', text: 'no marker' },
    ] }));
    const feed = await feedOf();
    const art = (text: string) => within(within(feed).getByText(text).closest('article') as HTMLElement);
    expect(within(feed).getByText('mine').closest('article')).toHaveAttribute('data-look', 'me');
    expect(within(feed).getByText('no marker').closest('article')).toHaveAttribute('data-look', 'me');
    expect(art('mine').queryByText('You')).toBeNull();
    for (const [text, name] of [['sweep it', 'Reactor'], ['skill prompt', 'Catalyst'], ['from gemini', 'Sent by Gemini'], ['from some agent', 'Sent by an AI']] as const) {
      expect(within(feed).getByText(text).closest('article')).toHaveAttribute('data-look', 'automation');
      expect(art(text).getByText(name)).toBeInTheDocument();
    }
  });
  // @req FR:reactor/chat/read.layout
  it('shows Jump to latest when the owner scrolled up, and goes to the latest message', async () => {
    const user = userEvent.setup();
    rig(base({ messages: [{ id: 'a', role: 'agent', text: 'one' }, { id: 'b', role: 'agent', text: 'two' }] }));
    const feed = await feedOf();
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
    Object.defineProperty(feed, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(feed, 'clientHeight', { configurable: true, value: 200 });
    feed.scrollTop = 0;
    act(() => { feed.dispatchEvent(new Event('scroll')); });
    await user.click(await screen.findByRole('button', { name: 'Jump to latest' }));
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
  });
  // @req FR:reactor/chat/tab.keys
  // @req FR:reactor/chat/tab.keys.feed
  // @req FR:reactor/chat/tab.keys.move
  // @req FR:reactor/chat/tab.keys.enter
  it('makes the feed one tab stop with roving focus, arrows, Home and End, Enter to expand, and Esc to the composer', async () => {
    const user = userEvent.setup();
    const msgs = Array.from({ length: 30 }, (_, i) => ({ id: `m${i}`, role: 'agent' as const, text: `message ${i}` }));
    msgs.unshift({ id: 'long', role: 'agent', text: Array.from({ length: 30 }, (_, i) => `row ${i}`).join('\n\n') });
    sized();
    rig(base({ messages: msgs }));
    const feed = await feedOf();
    const arts = within(feed).getAllByRole('article');
    expect(arts).toHaveLength(31);
    expect(arts[0]).toHaveAttribute('aria-posinset', '1');
    expect(arts[0]).toHaveAttribute('aria-setsize', '31');
    expect(arts.filter((a) => a.tabIndex === 0)).toEqual([arts[30]]);
    screen.getByRole('button', { name: 'Close chat' }).focus();
    const box = screen.getByRole('textbox', { name: 'Message' });
    let stops = 0;
    while (document.activeElement !== box && stops < 6) { await user.tab(); stops += 1; }
    expect(document.activeElement).toBe(box);
    expect(stops).toBeLessThanOrEqual(3);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(arts[30]);
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(arts[29]);
    expect(arts[29]!.tabIndex).toBe(0);
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(arts[28]);
    // A letter moves nothing. @req FR:reactor/board-page/keys.mod
    await user.keyboard('j');
    expect(document.activeElement).toBe(arts[28]);
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(arts[29]);
    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(arts[0]);
    await user.keyboard('{End}');
    expect(document.activeElement).toBe(arts[30]);
    await user.keyboard('{Home}');
    expect(arts[0]).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard('{Enter}');
    expect(arts[0]).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard(' ');
    expect(arts[0]).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard('{End}');
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(box);
    await user.keyboard('{Control>}{ArrowUp}{/Control}');
    expect(document.activeElement).toBe(arts[30]);
  });
  // @req FR:reactor/chat/tab.keys.enter
  it('reaches the controls of a message with Right Arrow, and Esc returns to the message', async () => {
    const user = userEvent.setup();
    rig(base({ messages: [{ id: 'a', role: 'agent', text: '```\ncode\n```' }] }));
    const art = within(await feedOf()).getByRole('article');
    expect(within(art).getByRole('button', { name: 'Copy' }).tabIndex).toBe(-1);
    art.focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(within(art).getByRole('button', { name: 'Copy' }));
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(art);
  });
  // @req FR:reactor/chat/tab.keys.live
  // @req FR:reactor/chat/think.status
  it('announces in one polite status region outside the feed, and the feed is not a live region', async () => {
    const r = rig(base({ messages: [{ id: 'a', role: 'owner', text: 'go' }] }));
    const feed = await feedOf();
    expect(feed).not.toHaveAttribute('aria-live');
    const region = document.querySelector('.rx-chatsr') as HTMLElement;
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(feed.contains(region)).toBe(false);
    r.push({ type: 'view', view: base({ state: 'turn', messages: [{ id: 'a', role: 'owner', text: 'go' }] }) });
    await waitFor(() => expect(region).toHaveTextContent('Catalyst is thinking'));
    r.push({ type: 'view', view: base({ state: 'idle', messages: [{ id: 'a', role: 'owner', text: 'go' }, { id: 'b', role: 'agent', text: 'All fixed.' }] }) });
    await waitFor(() => expect(region).toHaveTextContent('Catalyst replied: All fixed.'));
  });
  // @req FR:reactor/chat/kinds.reactor
  it('opens the Reactor chat with no PR', async () => {
    const r = rig(base(), { kind: 'reactor' });
    await feedOf();
    expect(r.host.openReactor).toHaveBeenCalled();
    expect(r.host.open).not.toHaveBeenCalled();
  });
  // @req FR:reactor/chat/kinds.spawn.link
  it('shows each session the chat started as a row in the feed, opens it on top, and goes back', async () => {
    const user = userEvent.setup();
    const r = rig(base({ spawned: [{ chatId: 'c9', repo: 'acme/other' }] }));
    expect(await screen.findByText('Started a session in other')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Open chat: other' }));
    await waitFor(() => expect(r.host.attach).toHaveBeenCalledWith('c9'));
    await user.click(await screen.findByRole('button', { name: 'Back to App 7' }));
    await waitFor(() => expect(r.host.open).toHaveBeenCalledTimes(2));
    cleanup();
    expect(r.host.close).not.toHaveBeenCalled();
  });
  // @req FR:reactor/chat/tori.agent
  // @req FR:reactor/chat/tori.look
  it('names the Reactor chat Chat with Tori, with the Reactor logo as the avatar on the brand gradient, and no Ask Tori button', async () => {
    rig(base({ kind: 'reactor', chatId: 'rx', title: 'Tori', prNumber: undefined, messages: [{ id: 'a', role: 'agent', text: 'Two PRs are stuck.' }] }), { kind: 'reactor' });
    expect(await screen.findByRole('region', { name: 'Tori' })).toBeInTheDocument();
    const art = within(await feedOf()).getByRole('article');
    expect(within(art).getByText('Tori')).toBeInTheDocument();
    expect(within(art).getByTestId('sender-icon')).toHaveAttribute('data-sender', 'reactor');
    expect(screen.queryByRole('button', { name: 'Ask Tori about this chat' })).toBeNull();
    // A clean white mark on a dark gradient tile.
    expect(css).toMatch(/--rx-avbg: linear-gradient\(135deg, rgb\(0 102 112\), rgb\(92 50 166\)\)/);
  });
  // @req FR:reactor/chat/read.look
  it('puts the owner at the end in a bubble, the automation as a card, and the agent in flat text with one avatar for a run of messages', async () => {
    rig(base({ messages: [{ id: 'a', role: 'owner', from: 'owner', text: 'mine' }, { id: 'b', role: 'owner', from: 'reactor', text: 'sweep' }, { id: 'c', role: 'agent', text: 'one' }, { id: 'd', role: 'agent', text: 'two' }] }));
    const arts = within(await feedOf()).getAllByRole('article');
    expect(arts.map((x) => x.getAttribute('data-look'))).toEqual(['me', 'automation', 'agent', 'agent']);
    expect(within(arts[2]!).getByTestId('sender-icon')).toHaveAttribute('data-sender', 'catalyst');
    expect(within(arts[3]!).queryByTestId('sender-icon')).toBeNull();
    expect(within(arts[3]!).queryByText('Catalyst')).toBeNull();
    expect(css).toMatch(/\.rx-bubble \{[^}]*background: var\(--rx-agentbg\)/);
    expect(css).not.toMatch(/dashed|drop-shadow/);
    expect(/\.rx-bubble \{[^}]*\}/.exec(css)?.[0]).not.toMatch(/gradient/);
  });
  // @req FR:reactor/chat/think
  // @req FR:reactor/chat/think.still
  it('names the live step with a moving highlight before the first token, a caret after the streamed text, and no dots; still under reduced motion', async () => {
    const r = rig(base({ state: 'turn', messages: [{ id: 'a', role: 'tool', text: 'Read x', tool: { name: 'Read', target: 'src/x.ts' } }] }));
    const think = await screen.findByTestId('thinking');
    expect(within(think).getByText('Reading x.ts')).toHaveClass('rx-thinklabel');
    expect(think.querySelector('.rx-thinkspark')).not.toBeNull();
    r.push({ type: 'delta', id: 'n', text: 'Hi' });
    await waitFor(() => expect(screen.queryByTestId('thinking')).toBeNull());
    expect(screen.getByText('Hi').closest('article')).toHaveAttribute('data-streaming');
    expect(css).toMatch(/@keyframes rx-sweep/);
    expect(css).toMatch(/\.rx-chatmsg\[data-streaming\] \.rx-md > :last-child::after \{[^}]*width: 2px[^}]*brand-50/);
    // Every animation sits under no-preference, so reduced motion leaves the label, the spark, and the caret still.
    const loose: string[] = [];
    const stack: string[] = [];
    for (const m of css.matchAll(/([^{}]*)\{|\}|animation:\s*([^;}]*)/g)) {
      if (m[0] === '}') stack.pop();
      else if (m[0].endsWith('{')) stack.push(m[1]!);
      else if (m[2] !== 'none' && !stack.some((h) => h.includes('prefers-reduced-motion: no-preference'))) loose.push(m[2]!);
    }
    expect(loose).toEqual([]);
    expect(css).toMatch(/@media \(forced-colors: active\)/);
  });
  // @req FR:reactor/chat/states.loading
  it('shows a skeleton with the geometry of the feed while it opens, with no spinner', async () => {
    let done: (v: ChatView) => void = () => undefined;
    const host = { open: vi.fn(() => new Promise<ChatView>((ok) => { done = ok; })), stream: vi.fn(() => () => undefined), close: vi.fn(async () => undefined) } as unknown as ChatHost;
    render(<ChatPanel host={host} target={{ kind: 'pr', repo: 'acme/app', prNumber: 7 }} title="App 7" open={() => undefined} onClose={() => undefined} />);
    const sk = screen.getByTestId('chat-skeleton');
    expect(sk).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByText('Opening the chat')).toBeNull();
    expect(document.querySelector('.fui-Spinner')).toBeNull();
    await act(async () => { done(base()); });
    expect(screen.queryByTestId('chat-skeleton')).toBeNull();
  });
  // @req FR:reactor/chat/states.empty
  it('shows an empty state with suggestions that fill the box and do not send, and says no session exists for an offline agent', async () => {
    const user = userEvent.setup();
    const r = rig(base({ messages: [], presence: 'offline' }));
    expect(await screen.findByText('No session for app 7 yet')).toBeInTheDocument();
    expect(screen.getByText('Send a message to start one from the PR.')).toBeInTheDocument();
    expect(screen.getByText('No session yet. Your first message starts one from the PR.')).toBeInTheDocument();
    const box = await boxOf();
    expect(box).toHaveAttribute('placeholder', 'Message Catalyst to start a session');
    await user.click(screen.getByRole('button', { name: 'Why is CI failing?' }));
    expect(box).toHaveValue('Why is CI failing?');
    expect(r.host.send).not.toHaveBeenCalled();
  });
  it('says Catalyst is ready on the PR when the session exists with no messages, and Tori opens with her greeting', async () => {
    rig(base({ messages: [] }));
    expect(await screen.findByText('Catalyst is ready on app 7')).toBeInTheDocument();
    cleanup();
    rig(base({ kind: 'reactor', chatId: 'rx', messages: [] }), { kind: 'reactor' });
    // @req FR:reactor/chat/tori.intro
    const intro = await screen.findByTestId('tori-intro');
    expect(intro).toHaveTextContent("Hi, I'm Tori 👋");
    expect(intro).toHaveTextContent('help you get more done with Catalyst and Reactor');
    // Placeholder content: an icon, a heading, a muted line, and the chips, with no bubble and no name line.
    expect(within(intro).getByRole('heading', { name: /Hi, I'm Tori/ })).toBeInTheDocument();
    expect(intro.querySelector('.rx-bubble, .rx-agenthead, .rx-chatmsg')).toBeNull();
    expect(intro.querySelector('[data-testid=sender-icon]')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'What can you move forward?' })).toBeInTheDocument();
    // The agent tile is a dark gradient, so the white mark keeps its contrast.
    expect(css).toMatch(/--rx-avbg: linear-gradient\(135deg, rgb\(0 102 112\), rgb\(92 50 166\)\)/);
    expect(css).toMatch(/\.rx-av\[data-agent='catalyst'\][^{]*\{ background: var\(--rx-avbg\)/);
  });
  // @req FR:reactor/chat/read.tables
  it('keeps a table in its own labeled scroll area with headers on one line and numbers on the right, and never folds through it', async () => {
    const user = userEvent.setup();
    const rows = Array.from({ length: 30 }, (_, i) => `| file${i}.ts | ${i * 10} |`).join('\n');
    sized();
    rig(base({ messages: [{ id: 'a', role: 'agent', text: `Intro\n\n| A very long header name | Count |\n| --- | --- |\n${rows}\n\nAfter` }, ...Array.from({ length: 4 }, (_, i) => ({ id: `l${i}`, role: 'agent' as const, text: `later ${i}` }))] }));
    const region = await screen.findByRole('region', { name: /Table/ });
    expect(within(region).getAllByRole('row')).toHaveLength(31);
    expect(screen.queryByText('After')).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Show more' }));
    expect(region).toHaveAttribute('tabindex');
    expect(within(region).getByRole('columnheader', { name: 'Count' })).toHaveClass('rx-num');
    expect(css).toMatch(/\.rx-mdtable th, \.rx-mdtable td \{[^}]*white-space: nowrap/);
    expect(css).toMatch(/\.rx-mdtable \{[^}]*overflow-x: auto/);
    expect(screen.getByText('After')).toBeInTheDocument();
  });
  // @req FR:reactor/chat/read.space
  it('spaces paragraphs by 0.75em with a line height of 1.5', () => {
    expect(css).toMatch(/\.rx-chatmsg \.rx-md p[^{]*\{ margin: 0 0 0\.75em/);
    expect(css).toMatch(/line-height: 1\.5/);
  });
  // @req FR:reactor/chat/read.pin
  it('keeps the feed at its true bottom when the content changes size, stops when the owner scrolled up, and goes back on send', async () => {
    const user = userEvent.setup();
    const seen: ResizeObserverCallback[] = [];
    vi.stubGlobal('ResizeObserver', class { constructor(cb: ResizeObserverCallback) { seen.push(cb); } observe() {} unobserve() {} disconnect() {} });
    const r = rig(base({ messages: [{ id: 'a', role: 'agent', text: 'one' }] }));
    const feed = await feedOf();
    // The observer is registered in an effect, so wait for it before the first resize.
    await waitFor(() => expect(seen.length).toBeGreaterThan(0));
    let height = 500;
    Object.defineProperty(feed, 'scrollHeight', { configurable: true, get: () => height });
    Object.defineProperty(feed, 'clientHeight', { configurable: true, value: 200 });
    height = 900;
    act(() => { for (const cb of seen) cb([], {} as never); });
    expect(feed.scrollTop).toBe(900);
    feed.scrollTop = 100;
    act(() => { feed.dispatchEvent(new Event('scroll')); });
    height = 1200;
    act(() => { for (const cb of seen) cb([], {} as never); });
    expect(feed.scrollTop).toBe(100);
    expect(await screen.findByRole('button', { name: 'Jump to latest' })).toBeInTheDocument();
    await user.type(await boxOf(), 'go{Enter}');
    await waitFor(() => expect(r.host.send).toHaveBeenCalled());
    expect(feed.scrollTop).toBe(1200);
    vi.unstubAllGlobals();
  });
  // @req FR:reactor/chat/tori.offer
  // @req FR:reactor/chat/tori.activity
  // @req FR:reactor/chat/tori.autosweep
  // @req FR:reactor/chat/tori.cap
  it('shows the offer, the folded log, the Start Auto-sweep action, and the cap line from the watch of Tori', async () => {
    const user = userEvent.setup();
    const status = { fixing: false, copy: 'Uses AI. At most 4 checks per hour.', capped: 'hour' as const, offer: { text: 'Want me to watch for stuck PRs and fix them? Uses AI. At most 4 checks per hour.' }, offers: [{ id: 'start-auto', text: 'Auto-sweep is off with 3 actionable PRs' }], budget: { max: 4, used: 4, left: 0, day: { max: 24, used: 4 } } };
    const tori = { status: vi.fn(async () => status), activity: vi.fn(async () => [{ id: 'a3', at: 'x', kind: 'action', key: 'o/r#1', what: 'Requeued a PR', why: 'It stalled again', evidence: ['3h idle'], result: 'done' }, { id: 'a2', at: 'x', kind: 'action', key: 'o/r#1', what: 'Requeued a PR', why: 'It stalled', evidence: ['2h idle'], result: 'done' }, { id: 'a1', at: 'x', kind: 'finding', key: 'o/r#2', what: 'Found a stalled run', why: 'No output', evidence: [], result: 'not done' }]), fix: vi.fn(async () => status), offer: vi.fn(async () => undefined), startAuto: vi.fn(async () => undefined) };
    const r = rig(base({ kind: 'reactor', chatId: 'rx', messages: [] }), { kind: 'reactor' });
    cleanup();
    render(<ChatPanel host={{ ...r.host, tori }} target={{ kind: 'reactor' }} title="Tori" open={() => undefined} onClose={() => undefined} />);
    const live = await screen.findByTestId('tori-live');
    expect(within(live).getByText(/Want me to watch for stuck PRs/)).toBeInTheDocument();
    expect(within(live).getByRole('status')).toHaveTextContent('paused for this hour');
    // One collapsed row sums the log; the same action on the same PR shows once with a count.
    const sum = within(live).getByRole('button', { name: 'Tori checked 2 PRs, fixed 1' });
    expect(sum).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/Requeued a PR/)).toBeNull();
    await user.click(sum);
    expect(within(live).getAllByRole('listitem')).toHaveLength(2);
    // The same collapsed tool row as a command or a tool step of any chat, with its details in flow.
    expect(sum).toHaveClass('rx-step');
    const line = within(live).getByRole('button', { name: /Requeued a PR ×2/ });
    expect(line).toHaveClass('rx-step');
    expect(line).toHaveTextContent('r#1');
    expect(screen.queryByText(/It stalled again/)).toBeNull();
    await user.click(line);
    const out = within(live).getByText(/It stalled again/);
    expect(out).toHaveClass('rx-stepout');
    expect(out).toHaveTextContent('3h idle');
    await user.click(within(live).getByRole('button', { name: 'Turn on' }));
    expect(tori.offer).toHaveBeenCalledWith('on');
    await user.click(within(live).getByRole('button', { name: 'Not now' }));
    expect(tori.offer).toHaveBeenCalledWith('not-now');
    await user.click(within(live).getByRole('button', { name: 'Start Auto-sweep' }));
    expect(tori.startAuto).toHaveBeenCalled();
  });
  // @req FR:reactor/chat/tori.setting
  it('shows the switch Let Tori fix problems with the cost line, and saves it', async () => {
    const user = userEvent.setup();
    const { ToriFix } = await import('../src/toriLive');
    const status = { fixing: false, copy: 'Uses AI. At most 4 checks per hour.', offers: [], budget: { max: 4, used: 0, left: 4, day: { max: 24, used: 0 } } };
    let on = false;
    const tori = { status: vi.fn(async () => ({ ...status, fixing: on })), activity: vi.fn(async () => []), fix: vi.fn(async (v: boolean) => { on = v; return { ...status, fixing: false }; }), offer: vi.fn(), startAuto: vi.fn() };
    render(<ToriFix tori={tori} />);
    const sw = await screen.findByRole('switch', { name: 'Let Tori fix problems' });
    expect(sw).not.toBeChecked();
    // The cost line is in the info balloon of the label, never inline.
    expect(screen.queryByText('Uses AI. At most 4 checks per hour.')?.closest('.rx-srow') ?? null).toBeNull();
    const info = within(sw.closest('.rx-srow') as HTMLElement).getByRole('button', { name: 'Information' });
    await user.hover(info);
    expect(await screen.findByText('Uses AI. At most 4 checks per hour.')).toBeInTheDocument();
    await user.unhover(info);
    await user.click(sw);
    expect(tori.fix).toHaveBeenCalledWith(true);
    await waitFor(() => expect(sw).toBeChecked());
    expect(sw.closest('.rx-srow')).not.toBeNull();
  });
  // @req FR:reactor/chat/tori.setting.place
  it('puts the Tori switch in the Sweep card of Settings, in the row style of the other switches, when no driver is there', async () => {
    const { SettingsView } = await import('../src');
    const status = { fixing: false, copy: 'Uses AI.', offers: [], budget: { max: 4, used: 0, left: 4, day: { max: 24, used: 0 } } };
    const tori = { status: vi.fn(async () => status), activity: vi.fn(async () => []), fix: vi.fn(async () => status), offer: vi.fn(), startAuto: vi.fn() } as never;
    const h = { queue: vi.fn(async () => ({ v: 1, at: '2026-12-13T12:00:00Z', user: 'me', rows: [], repos: [] })), subscribe: vi.fn(() => () => undefined), act: vi.fn(), open: vi.fn(), policy: vi.fn(async () => ({ file: 'f', values: {}, repos: [] })), chat: { tori } };
    render(<SettingsView host={h as never} onDone={() => undefined} />);
    const card = await screen.findByRole('region', { name: 'Sweep' });
    expect((await within(card).findByRole('switch', { name: 'Let Tori fix problems' })).closest('.rx-srow')).not.toBeNull();
    expect(screen.queryAllByRole('switch', { name: 'Let Tori fix problems' })).toHaveLength(1);
  });
  // @req FR:reactor/chat/read.new
  it('marks the first message that came while the owner read above with a New divider, and clears it at the bottom', async () => {
    const r = rig(base({ messages: [{ id: 'a', role: 'agent', text: 'one' }, { id: 'b', role: 'agent', text: 'two' }] }));
    const feed = await feedOf();
    Object.defineProperty(feed, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(feed, 'clientHeight', { configurable: true, value: 200 });
    feed.scrollTop = 100;
    act(() => { feed.dispatchEvent(new Event('scroll')); });
    await r.push({ type: 'view', view: base({ messages: [{ id: 'a', role: 'agent', text: 'one' }, { id: 'b', role: 'agent', text: 'two' }, { id: 'c', role: 'agent', text: 'three' }] }) });
    const div = await screen.findByTestId('new-divider');
    expect(div).toHaveTextContent('New');
    await waitFor(() => expect(screen.getByTestId('new-divider').nextElementSibling).toHaveTextContent('three'));
    feed.scrollTop = 800;
    act(() => { feed.dispatchEvent(new Event('scroll')); });
    await waitFor(() => expect(screen.queryByTestId('new-divider')).toBeNull());
  });
  // @req FR:reactor/chat/reset
  it('resets a PR chat and Tori from the same menu', async () => {
    const user = userEvent.setup();
    rig(base({ kind: 'reactor', chatId: 'rx', messages: [] }), { kind: 'reactor' });
    await user.click(await screen.findByRole('button', { name: 'Chat menu' }));
    expect(await screen.findByRole('menuitem', { name: 'Reset chat' })).toBeInTheDocument();
  });
  // @req FR:reactor/chat/read.who
  // @req FR:reactor/chat/read.day
  it('puts the name and time above the bubble, and names the day above the first post of each day', async () => {
    const day = 86400000;
    // Local noon, so a run near midnight never moves a post to another day.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 5, 15, 12, 0, 0));
    const now = Date.now();
    rig(base({ messages: [{ id: 'a', role: 'agent', text: 'old', at: now - 2 * day }, { id: 'b', role: 'agent', text: 'yesterday', at: now - day }, { id: 'c', role: 'agent', text: 'today', at: now }, { id: 'd', role: 'agent', text: 'same day', at: now + 1000 }] }));
    const feed = await feedOf();
    const lines = within(feed).getAllByTestId('day-line').map((x) => x.textContent);
    expect(lines).toHaveLength(3);
    expect(lines.slice(1)).toEqual(['Yesterday', 'Today']);
    const first = within(feed).getAllByRole('article')[0]!;
    const head = first.querySelector('.rx-agenthead')!;
    const bubble = first.querySelector('.rx-bubble')!;
    expect(head).toHaveTextContent('Catalyst');
    expect(bubble).not.toContainElement(head as HTMLElement);
    expect(head.compareDocumentPosition(bubble) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(first.querySelector('.rx-avslot')).not.toBeNull();
    expect(within(feed).getAllByRole('article')[3]!.querySelector('.rx-agenthead')).toBeNull();
  });
  // @req FR:reactor/chat/head.presence
  // @req FR:reactor/chat/presence.states
  it('puts the agent icon with its presence badge left of the name in the header, and shows a chat with no session as available', async () => {
    rig(base({ kind: 'reactor', chatId: 'rx', messages: [], presence: 'available' }), { kind: 'reactor' });
    const title = await screen.findByRole('heading', { level: 2 });
    const head = title.closest('.rx-chathead') as HTMLElement;
    const icon = within(head).getByTestId('presence-icon');
    expect(icon).toHaveAttribute('data-presence', 'available');
    expect(icon.querySelector('[data-testid=avatar-badge]')).toHaveAttribute('data-presence', 'available');
    expect(icon.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(head.querySelector('.rx-presicon')).toBeNull();
    expect(screen.queryByText(/No session yet/)).toBeNull();
  });
  // @req FR:reactor/chat/composer.box
  // @req FR:reactor/chat/read.space
  it('spans the composer over the full width of the chat, and sets the line height to 1.58', () => {
    expect(css).not.toMatch(/\.rx-composer \{ margin-inline: auto; width: min\(720px/);
    expect(css).toMatch(/\.rx-composer \{ margin-inline: var\(--gen-space-m\); \}/);
    expect(css).toMatch(/line-height: 1\.58/);
  });
  // @req FR:reactor/chat/composer.menu.anchor
  it('anchors every menu of the chat to its trigger: above for the composer, below and at the end for the header', async () => {
    const src = readFileSync('src/ChatPanel.tsx', 'utf8') + readFileSync('src/chatBits.tsx', 'utf8');
    expect(src).toMatch(/<Menu positioning=\{\{ position: 'below', align: 'end' \}\}>/);
    expect(src).toMatch(/<Menu positioning=\{\{ position: 'above', align: 'start' \}\} checkedValues/);
    expect(src).toMatch(/<Menu positioning=\{\{ position: 'above', align: 'end' \}\} checkedValues/);
    expect((src.match(/<Menu[ >]/g) ?? []).length).toBe((src.match(/<Menu positioning=/g) ?? []).length);
  });
  // @req FR:reactor/chat/tori.dock
  it('stacks Tori above the page and below the nav, so a fly-out of the nav still shows over her', () => {
    const z = Number(/\.rx-tori \{[^}]*z-index: (\d+)/.exec(css)?.[1]);
    const railZ = Number(/\.rx-rail \{[^}]*z-index: (\d+)/.exec(readFileSync('src/page.css', 'utf8'))?.[1]);
    expect(z).toBeGreaterThanOrEqual(5);
    expect(z).toBeLessThan(railZ);
  });
  // @req FR:reactor/chat/switch.list
  // @req FR:reactor/chat/switch.open
  it('lists the PR agent sessions with working first, by keyboard, and opens the one picked', async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    rig(toriView(), TORI, { onPick, items: [
      { key: 'acme/app#7', repo: 'acme/app', number: 7, presence: 'available', status: 'This one' },
      { key: 'acme/web#3', repo: 'acme/web', number: 3, presence: 'available', status: 'Idle in web' },
      { key: 'acme/api#9', repo: 'acme/api', number: 9, presence: 'working', status: 'Fixing the build' },
    ] });
    await user.click(await screen.findByRole('button', { name: 'Switch session' }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((x) => x.textContent)).toEqual([expect.stringContaining('api 9'), expect.stringContaining('app 7'), expect.stringContaining('web 3')]);
    expect(items[0]).toHaveAttribute('title', expect.stringContaining('Working'));
    expect(items[0]).toHaveTextContent('Fixing the build');
    // @req FR:reactor/chat/a11y.switch
    expect(screen.getByRole('menu', { name: 'Switch session' })).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(onPick).toHaveBeenCalledWith('acme/api#9');
  });
  // @req FR:reactor/chat/switch.list
  it('shows no switcher in the chat of a PR, even when sessions exist', async () => {
    rig(base(), undefined, { onPick: vi.fn(), items: [{ key: 'acme/web#3', repo: 'acme/web', number: 3, presence: 'available', status: 'x' }] });
    await screen.findByRole('heading', { level: 2 });
    expect(screen.queryByRole('button', { name: 'Switch session' })).toBeNull();
  });
  // @req FR:reactor/chat/switch.list
  it('shows no switcher when the host lists no sessions', async () => {
    rig(base());
    await screen.findByRole('heading', { level: 2 });
    expect(screen.queryByRole('button', { name: 'Switch session' })).toBeNull();
  });
});

const agentView = (o: Partial<ChatView> = {}): ChatView => base({ chatId: 'ag1', kind: 'agent', title: 'Lead: v16', messages: [], agent: { id: 's1', role: 'lead', mode: 'Plan', status: 'Waiting on the API review' }, ...o });
const agentRig = (v: ChatView) => {
  const agents = { list: vi.fn(async () => []), open: vi.fn(async () => v), unread: vi.fn(async () => ({ count: 0, needsYou: 0 })), read: vi.fn(async () => undefined) };
  return { agents, ...rig(v, { kind: 'agent', id: 's1' }, undefined, { agents }) };
};

describe('agent chat', () => {
  // @req FR:reactor/releases/engage.open
  // @req FR:reactor/releases/engage.direct
  it('opens the chat of the agent itself, sends to it, and keeps Tori out of the way', async () => {
    const user = userEvent.setup();
    const r = agentRig(agentView());
    expect(await screen.findByRole('heading', { level: 2 })).toHaveTextContent('Lead: v16');
    expect(r.agents.open).toHaveBeenCalledWith('s1');
    expect(r.host.open).not.toHaveBeenCalled();
    expect(r.host.openReactor).not.toHaveBeenCalled();
    // The empty state speaks of the agent, not of a PR.
    expect(screen.getByText('Chat with Lead')).toBeInTheDocument();
    expect(screen.queryByText(/ready on/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Why is CI failing?' })).toBeNull();
    await user.type(await boxOf(), 'Status?{Enter}');
    expect(r.host.send).toHaveBeenCalledWith('ag1', expect.objectContaining({ text: 'Status?' }));
    expect(screen.queryByText('Chat with Tori')).toBeNull();
  });
  // @req FR:reactor/releases/engage.status
  // @req FR:reactor/releases/engage.mode
  // @req FR:reactor/releases/engage.mode.never
  it('shows the latest report, the presence, and the permission mode, and offers no way to change them', async () => {
    const user = userEvent.setup();
    agentRig(agentView({ presence: 'working' }));
    const bar = await screen.findByTestId('agent-bar');
    expect(within(bar).getByTestId('agent-mode')).toHaveTextContent('Permission: Plan');
    expect(bar).toHaveTextContent('Latest: Waiting on the API review');
    expect(screen.getByTestId('presence-icon')).toHaveAttribute('data-presence', 'working');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.queryByRole('menuitemradio')).toBeNull();
    expect(screen.queryByRole('button', MODEL_PILL)).toBeNull();
  });
  // @req FR:reactor/releases/engage.mode
  it('shows Unknown for a permission mode the tools do not report, with the reason in a tip', async () => {
    agentRig(agentView({ agent: { id: 's1', role: 'lead', mode: 'unknown' } }));
    const pill = await screen.findByTestId('agent-mode');
    expect(pill).toHaveTextContent('Permission: Unknown');
    expect(pill).toHaveAttribute('title', expect.stringContaining('only for sessions Reactor started'));
  });
  // @req FR:reactor/releases/engage.desktop
  it('offers Open in Claude Desktop in the header when the host can open the session, and disabled otherwise', async () => {
    const user = userEvent.setup();
    const r = agentRig(agentView({ canDesktop: true }));
    const btn = await screen.findByRole('button', { name: 'Open in Claude Desktop' });
    await waitFor(() => expect(btn).toBeEnabled());
    await user.click(btn);
    expect(r.host.desktop).toHaveBeenCalledWith('ag1');
    cleanup();
    agentRig(agentView({ canDesktop: false }));
    expect(await screen.findByRole('button', { name: 'Open in Claude Desktop' })).toBeDisabled();
  });
  // @req FR:reactor/releases/engage.busy
  it('queues a message while the agent works, and shows it queued', async () => {
    agentRig(agentView({ state: 'turn', presence: 'working', queued: ['Also check the docs'] }));
    const q = await screen.findByText('Also check the docs');
    expect(q.closest('article')).toHaveAttribute('data-queued');
  });
  // @req FR:reactor/releases/engage.held.say
  // @req FR:reactor/releases/engage.desktop
  it('says in the thread that the agent holds the message for approval, with Open in Claude Desktop', async () => {
    const user = userEvent.setup();
    const r = agentRig(agentView({ canDesktop: true, agent: { id: 's1', role: 'lead', held: { text: 'Status?' } } }));
    expect(await screen.findByText('Lead is waiting for approval to read your message')).toBeInTheDocument();
    await user.click(within(screen.getByText('Lead is waiting for approval to read your message').closest('.rx-sysrow') as HTMLElement).getByRole('button', { name: 'Open in Claude Desktop' }));
    expect(r.host.desktop).toHaveBeenCalledWith('ag1');
  });
  // @req FR:reactor/releases/attention.badge
  it('clears the unread messages of the agent once its chat shows', async () => {
    const r = agentRig(agentView());
    await screen.findByRole('heading', { level: 2 });
    await waitFor(() => expect(r.agents.read).toHaveBeenCalledWith('s1'));
  });
  // @req FR:reactor/releases/engage.open
  it('offers Chat with agent for the agents in a scope: one opens at once, several ask which one, a gone session is left out', async () => {
    const user = userEvent.setup();
    const a = (id: string, title: string, o: Partial<AgentInfo> = {}): AgentInfo => ({ id, title, folder: 'v16', role: 'lead', scopes: [{ kind: 'release', name: 'v16' }], lastAt: '2026-12-24T10:00:00Z', presence: 'available', unread: 0, ...o });
    const onOpen = vi.fn();
    const list = vi.fn(async () => [a('s1', 'Lead: v16'), a('s2', 'Release manager', { role: 'release-manager' }), a('s3', 'Old', { gone: true })]);
    const host = { agents: { list, open: vi.fn(), unread: vi.fn(), read: vi.fn() } } as unknown as ChatHost;
    const { unmount } = render(<ChatWithAgent host={host} scope="v16" onOpen={onOpen} />);
    await user.click(await screen.findByRole('button', { name: 'Chat with agent' }));
    expect(list).toHaveBeenCalledWith('v16');
    const items = await screen.findAllByRole('menuitem');
    expect(items).toHaveLength(2);
    expect(screen.getByText('Which agent?')).toBeInTheDocument();
    await user.click(items[1]!);
    expect(onOpen).toHaveBeenCalledWith('s2');
    unmount();
    onOpen.mockClear();
    const one = { agents: { ...host.agents!, list: vi.fn(async () => [a('s9', 'Only one')]) } } as unknown as ChatHost;
    render(<ChatWithAgent host={one} scope="v16" onOpen={onOpen} />);
    await user.click(await screen.findByRole('button', { name: 'Chat with agent' }));
    expect(onOpen).toHaveBeenCalledWith('s9');
  });
  // @req FR:reactor/releases/engage.open
  it('lists the agents in the sessions switcher after the PR sessions, and opens the one picked', async () => {
    const user = userEvent.setup();
    const onAgent = vi.fn();
    rig(toriView(), TORI, { onPick: vi.fn(), onAgent, items: [], agents: [{ id: 's1', title: 'Lead: v16', folder: 'v16', role: 'lead', scopes: [], lastAt: '', presence: 'working', unread: 2, level: 'needs-you' }] });
    await user.click(await screen.findByRole('button', { name: 'Switch session' }));
    const item = await screen.findByRole('menuitem', { name: /Lead: v16/ });
    expect(item).toHaveTextContent('2');
    await user.click(item);
    expect(onAgent).toHaveBeenCalledWith('s1');
  });
});

describe('the Tori icon', () => {
  // @req FR:reactor/chat/tori.icon
  it('is the same drawing as the mark of About, in one color, on the tile of the About gradient', async () => {
    const { render: r } = await import('@testing-library/react');
    const { ReactorMark } = await import('../src/mark');
    const { ToriIcon } = await import('../src/chatBits');
    const about = r(<ReactorMark />).container.querySelector('svg')!;
    const tori = r(<ToriIcon />).container.querySelector('svg[data-testid=tori-icon]')!;
    const shape = (s: Element) => [...s.querySelectorAll('path, ellipse, circle')].map((e) => e.getAttribute('d') ?? e.getAttribute('rx') ?? e.getAttribute('r')).join('|');
    expect(shape(tori)).toBe(shape(about));
    expect(tori.getAttribute('stroke')).toBe('currentColor');
    expect(tori.querySelector('linearGradient')).toBeNull();
    const css = require('node:fs').readFileSync(`${__dirname}/../src/chat.css`, 'utf8') as string;
    expect(css).toMatch(/--rx-avbg: linear-gradient\(135deg, rgb\(0 102 112\), rgb\(92 50 166\)\)/);
  });
});

describe('composer commands', () => {
  // @req FR:reactor/chat/composer.slash.list
  // @req FR:reactor/chat/composer.slash.keys
  it('opens a list of commands with their descriptions on a slash, filters as the owner types, picks with the keys, and closes on Esc', async () => {
    const user = userEvent.setup();
    rig(base({ commands: ['review', 'sweep'] }));
    const box = await boxOf();
    await user.type(box, '/');
    const list = await screen.findByRole('listbox', { name: 'Commands' });
    const names = within(list).getAllByRole('option').map((o) => o.textContent);
    expect(names.slice(0, 5)).toEqual([expect.stringContaining('/clear'), expect.stringContaining('/model'), expect.stringContaining('/mode'), expect.stringContaining('/status'), expect.stringContaining('/help')]);
    expect(names).toEqual(expect.arrayContaining([expect.stringContaining('/review')]));
    expect(within(list).getByRole('option', { name: /\/status/ })).toHaveTextContent('Show the state of this chat');
    await user.type(box, 'mo');
    expect(within(await screen.findByRole('listbox')).getAllByRole('option').map((o) => o.textContent)).toEqual([expect.stringContaining('/model'), expect.stringContaining('/mode')]);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(box).toHaveValue('/mode ');
    await user.clear(box);
    await user.type(box, '/s');
    expect(await screen.findByRole('listbox')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    await user.type(box, 't');
    expect(await screen.findByRole('listbox')).toBeInTheDocument();
    await user.keyboard('{Tab}');
    expect(box).toHaveValue('/status ');
  });
  // @req FR:reactor/chat/composer.slash.local
  it('runs /status, /help, /model and /mode itself and says what it did, and /clear asks to start a new session', async () => {
    const user = userEvent.setup();
    const r = rig(base());
    const box = await boxOf();
    await user.type(box, '/status{Enter}');
    expect(await screen.findByTestId('slash-says')).toHaveTextContent('Available. Model:');
    expect(r.host.send).not.toHaveBeenCalled();
    await user.type(box, '/help{Enter}');
    expect(screen.getByTestId('slash-says')).toHaveTextContent('/clear - Clear this chat');
    await user.type(box, '/model opus{Enter}');
    expect(r.host.settings).toHaveBeenCalledWith('c1', { model: 'opus' });
    await user.type(box, '/model nope{Enter}');
    expect(screen.getByTestId('slash-says')).toHaveTextContent('Choose one of');
    await user.type(box, '/mode plan{Enter}');
    expect(r.host.settings).toHaveBeenCalledWith('c1', { plan: true });
    await user.type(box, '/clear{Enter}');
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
    expect(r.host.send).not.toHaveBeenCalled();
  });
  // @req FR:reactor/chat/composer.slash.local
  it('offers no /clear, /model, or /mode in an agent chat, since another session owns them', async () => {
    const user = userEvent.setup();
    agentRig(agentView());
    await user.type(await boxOf(), '/');
    const list = await screen.findByRole('listbox');
    const got = within(list).getAllByRole('option').map((o) => o.textContent ?? '');
    expect(got.some((x) => x.startsWith('/status')) && got.some((x) => x.startsWith('/help'))).toBe(true);
    expect(got.some((x) => /^\/(clear|model|mode)/.test(x))).toBe(false);
  });
});

describe('read parts', () => {
  // @req FR:reactor/chat/read.jump
  it('shows Jump to latest only away from the bottom, from one shared component, solid and at the end of the line', async () => {
    const src = readFileSync('src/ChatPanel.tsx', 'utf8');
    expect(src).not.toMatch(/rx-chatjump/);
    expect(src).toMatch(/<JumpToLatest show=\{!!view && \(!atEnd/);
    expect(css).toMatch(/\.rx-chatjump\.fui-Button \{[^}]*inset-inline-end: 16px[^}]*background: var\(--gen-color-surface-1\)/);
    expect(css).not.toMatch(/\.rx-chatjump[^{]*\{[^}]*margin-inline: auto/);
    rig(base());
    await feedOf();
    expect(screen.queryByTestId('jump-latest')).toBeNull();
  });
  // @req FR:reactor/chat/read.empty
  it('wraps the empty state and the placeholder in balanced lines under a width cap', () => {
    expect(css).toMatch(/\.rx-emptytitle, \.rx-emptysub \{[^}]*text-wrap: balance[^}]*max-width: 34ch/);
    expect(css).toMatch(/\.rx-composerbox::placeholder \{[^}]*text-wrap: balance/);
  });
  // @req FR:reactor/chat/head.name
  it('names the agent of a PR by repo and number in the header', async () => {
    rig(base());
    expect(await screen.findByRole('heading', { level: 2 })).toHaveTextContent('app 7 AI');
  });
});

// @req FR:reactor/chat/ask.question
describe('a question of the agent', () => {
  const ask = { id: 'q1', questions: [
    { question: 'Escalate which thread?', header: 'Thread', multiSelect: false, options: [{ label: 'Thread 1', description: 'The lint one' }, { label: 'Thread 2' }] },
    { question: 'Which checks?', multiSelect: true, options: [{ label: 'Lint' }, { label: 'Types' }] },
  ] };
  const answer = vi.fn(async () => undefined);
  // @req FR:reactor/chat/ask.card
  it('shows one question at a time with progress, folds an answered one to a summary, and sends the real answers', async () => {
    const user = userEvent.setup();
    const r = rig(base({ state: 'turn', ask }), undefined, undefined, { answer });
    const card = await screen.findByRole('group', { name: /question/i });
    expect(within(card).getByText('Question 1 of 2')).toBeInTheDocument();
    expect(within(card).getByRole('heading', { name: 'Escalate which thread?' })).toBeInTheDocument();
    expect(within(card).queryByText('Which checks?')).toBeNull();
    expect(within(card).getByText('The lint one')).toBeInTheDocument();
    const next = within(card).getByRole('button', { name: 'Next' });
    expect(next).toBeDisabled();
    await user.click(within(card).getByRole('radio', { name: /Thread 2/ }));
    await user.click(next);
    expect(within(card).getByText('Question 2 of 2')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: /Escalate which thread\?.*Thread 2/ })).toBeInTheDocument();
    const submit = within(card).getByRole('button', { name: 'Send answers' });
    expect(submit).toBeDisabled();
    expect(within(card).getByRole('status')).toHaveTextContent('Still to answer: 2');
    await user.click(within(card).getByRole('checkbox', { name: 'Lint' }));
    await user.click(within(card).getByRole('checkbox', { name: 'Types' }));
    expect(submit).toBeEnabled();
    await user.click(submit);
    expect(answer).toHaveBeenCalledWith('c1', 'q1', { answers: { 'Escalate which thread?': 'Thread 2', 'Which checks?': 'Lint, Types' } });
    expect(r.host.answer).toBe(answer);
  });
  it('names the agent with its avatar in the header', async () => {
    rig(base({ state: 'turn', ask }), undefined, undefined, { answer });
    const card = await screen.findByRole('group', { name: /question/i });
    expect(card.querySelector('.rx-avslot [data-testid=sender-icon]')).not.toBeNull();
    expect(card.querySelector('.rx-agenthead .rx-agentname')).not.toBeNull();
  });
  it('takes a free-text answer through a collapsed Something else option', async () => {
    const user = userEvent.setup();
    answer.mockClear();
    rig(base({ state: 'turn', ask: { id: 'q2', questions: [ask.questions[0]!] } }), undefined, undefined, { answer });
    const card = await screen.findByRole('group', { name: /question/i });
    expect(within(card).queryByRole('textbox')).toBeNull();
    expect(within(card).queryByRole('button', { name: 'Skip' })).toBeNull();
    await user.click(within(card).getByRole('button', { name: 'Something else' }));
    await user.type(within(card).getByRole('textbox', { name: /Something else/ }), 'Neither, ask me later');
    await user.click(within(card).getByRole('button', { name: 'Send' }));
    expect(answer).toHaveBeenCalledWith('c1', 'q2', { answers: { 'Escalate which thread?': 'Neither, ask me later' } });
  });
  // @req FR:reactor/chat/ask.card.quick @req FR:reactor/chat/ask.card.sender
  it('asks as Reactor, renders markdown, and sends one answer on the click', async () => {
    const user = userEvent.setup();
    answer.mockClear();
    rig(base({ state: 'turn', ask: { id: 'q3', from: 'reactor', questions: [{ question: 'Allow this step?', context: 'Why.\n\n```\nsudo ls\n```', multiSelect: false, fixed: true, md: true, options: [{ label: 'Allow once' }, { label: 'Allow in this chat' }, { label: 'Cancel' }] }] } }), undefined, undefined, { answer });
    const card = await screen.findByRole('group', { name: 'Question from Reactor' });
    expect(card.textContent).not.toContain('```');
    expect(within(card).queryByRole('button', { name: /Something else|Send|Skip/ })).toBeNull();
    expect(within(card).queryByRole('radio')).toBeNull();
    await user.click(within(card).getByRole('button', { name: 'Allow once' }));
    expect(answer).toHaveBeenCalledWith('c1', 'q3', { answers: { 'Allow this step?': 'Allow once' } });
    // @req FR:reactor/chat/ask.card.buttons
    await user.click(within(card).getByRole('button', { name: 'More ways to allow' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Allow in this chat' }));
    expect(answer).toHaveBeenLastCalledWith('c1', 'q3', { answers: { 'Allow this step?': 'Allow in this chat' } });
  });
  // @req FR:reactor/chat/ask.decline
  it('skips with an explicit decline', async () => {
    const user = userEvent.setup();
    answer.mockClear();
    rig(base({ state: 'turn', ask }), undefined, undefined, { answer });
    await user.click(within(await screen.findByRole('group', { name: /question/i })).getByRole('button', { name: 'Skip' }));
    expect(answer).toHaveBeenCalledWith('c1', 'q1', { declined: true });
  });
  it('goes away when the host clears the question', async () => {
    const r = rig(base({ state: 'turn', ask }), undefined, undefined, { answer });
    await screen.findByRole('group', { name: /question/i });
    r.push({ type: 'view', view: base({ state: 'turn' }) });
    await waitFor(() => expect(screen.queryByRole('group', { name: /question/i })).toBeNull());
  });
  // @req FR:reactor/chat/ask.external
  it('says in the header bar that a session Reactor did not start cannot show its questions', async () => {
    rig(base({ kind: 'agent', agent: { id: 's1', role: 'release-manager', mode: 'unknown', noAsk: true } }));
    expect(await screen.findByTestId('agent-noask')).toHaveTextContent(/questions/i);
  });
});

// @req FR:reactor/chat/queue.cancel
describe('cancel a queued message', () => {
  const queued = () => base({ state: 'turn', queued: ['and then this', 'last one'] });
  it('gives each queued bubble a Cancel button that removes it and returns the text to an empty composer', async () => {
    const user = userEvent.setup();
    const cancel = vi.fn(async () => undefined);
    rig(queued(), undefined, undefined, { cancel });
    const bubbles = await screen.findAllByText('Queued');
    expect(bubbles).toHaveLength(2);
    const btns = await screen.findAllByRole('button', { name: 'Cancel message' });
    expect(btns).toHaveLength(2);
    await user.click(btns[0]!);
    expect(cancel).toHaveBeenCalledWith('c1', 0, 'and then this');
    expect(await boxOf()).toHaveValue('and then this');
  });
  it('keeps what the owner typed when the composer has text, and Delete on the focused bubble cancels nothing', async () => {
    const user = userEvent.setup();
    const cancel = vi.fn(async () => undefined);
    rig(queued(), undefined, undefined, { cancel });
    const box = await boxOf();
    await user.type(box, 'draft');
    const art = (await screen.findAllByRole('article')).find((a) => a.hasAttribute('data-queued') && /last one/.test(a.textContent ?? ''))!;
    art.focus();
    await user.keyboard('{Delete}');
    expect(cancel).not.toHaveBeenCalled();
    await user.click(within(art).getByRole('button', { name: 'Cancel message' }));
    expect(cancel).toHaveBeenCalledWith('c1', 1, 'last one');
    expect(box).toHaveValue('draft');
  });
  it('shows no Cancel on a sent message', async () => {
    rig(base({ messages: [{ id: 'a', role: 'owner', text: 'sent already' }] }), undefined, undefined, { cancel: vi.fn() });
    await screen.findByText('sent already');
    expect(screen.queryByRole('button', { name: 'Cancel message' })).toBeNull();
  });
});

// @req FR:reactor/chat/composer.dupe
describe('the composer does not send a message twice', () => {
  // @req FR:reactor/chat/composer.dupe.clear
  it('clears the box at once while the host is slow, so Enter again sends nothing, drops an ignored send silently, and restores the text on a failure', async () => {
    const user = userEvent.setup();
    let fail: (e: Error) => void = () => undefined;
    const send = vi.fn(() => new Promise<void>((_ok, no) => { fail = no; }));
    rig(base(), undefined, undefined, { send });
    const box = await boxOf();
    await user.type(box, 'tldr{Enter}');
    expect(box).toHaveValue('');
    await user.type(box, 'tldr{Enter}');
    expect(send).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('send-ignored')).toBeNull();
    expect(screen.queryByText('Already sent')).toBeNull();
    await act(async () => { fail(new Error('Host down')); });
    await waitFor(() => expect(box).toHaveValue('tldr'));
  });
  it('ignores the same text inside the window, sends it after, ignores a held Enter, and keeps the text', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
      const r = rig(base());
      const box = await boxOf();
      await user.type(box, 'tldr{Enter}');
      await waitFor(() => expect(r.host.send).toHaveBeenCalledTimes(1));
      await user.type(box, 'tldr{Enter}');
      expect(r.host.send).toHaveBeenCalledTimes(1);
      expect(box).toHaveValue('tldr');
      vi.advanceTimersByTime(2900);
      await user.keyboard('{Enter}');
      expect(r.host.send).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(200);
      await user.keyboard('{Enter}');
      await waitFor(() => expect(r.host.send).toHaveBeenCalledTimes(2));
      // a held key repeats
      await user.type(box, 'other');
      fireEvent.keyDown(box, { key: 'Enter', repeat: true });
      expect(r.host.send).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });
  it('does not queue a message equal to the last queued one', async () => {
    const user = userEvent.setup();
    const r = rig(base({ state: 'turn', queued: ['tldr'] }));
    await user.type(await boxOf(), 'tldr{Enter}');
    expect(r.host.send).not.toHaveBeenCalled();
  });
});

// @req FR:reactor/chat/head.alias
describe('the alias of a repo in the chat', () => {
  it('shows the alias of Reactor for the repo in the header, the switcher, the started-session row and the Tori activity', async () => {
    const { setRepoNames } = await import('../src/board');
    setRepoNames({ 'acme/app': 'API' });
    try {
      const user = userEvent.setup();
      rig(base({ spawned: [{ chatId: 'x1', repo: 'acme/app' }] }));
      expect(await screen.findByRole('heading', { name: 'API 7 AI' })).toBeInTheDocument();
      expect(await screen.findByText('Started a session in API')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Open chat: API' })).toBeInTheDocument();
      cleanup();
      rig(toriView(), TORI, { items: [{ key: 'acme/app#9', repo: 'acme/app', number: 9, presence: 'available', status: 'idle' }], onPick: () => undefined });
      await user.click(await screen.findByRole('button', { name: 'Switch session' }));
      expect(await screen.findByText('API 9')).toBeInTheDocument();
      expect(document.body.textContent).not.toContain('acme/app');
    } finally { setRepoNames({}); }
  });
});

// @req FR:reactor/chat/read.side
describe('the side of each message block', () => {
  const rule = (sel: string) => { const m = css.split('\n').filter((l) => l.startsWith(sel + ' {') || l.includes(`${sel} {`)); return m.join('\n'); };
  it('pins the owner and Reactor to the right and every other block to the left, with one max width', () => {
    expect(rule(".rx-chatmsg[data-look='me']")).toMatch(/align-self: flex-end/);
    expect(rule(".rx-chatmsg[data-look='agent']")).toMatch(/align-self: flex-start/);
    expect(css).not.toMatch(/data-look='automation'\]\[data-from='reactor'\] \{ align-self: flex-end/);
    expect(rule(".rx-chatmsg[data-look='automation']")).toMatch(/align-self: flex-start/);
    expect(css).toMatch(/--rx-blockmax: 90%/);
    expect(rule(".rx-chatmsg[data-look='me']")).toMatch(/max-width: var\(--rx-blockmax\)/);
    expect(css).toMatch(/\.rx-chatmsg\[data-look='agent'\] \{ align-self: flex-start; max-width: var\(--rx-blockmax\)/);
    expect(rule('.rx-think')).toMatch(/align-self: flex-start/);
    expect(css).not.toMatch(/\.rx-chatlog > \* \{ width: 100%/);
    expect(css).toMatch(/\.rx-chatmsg pre \{[^}]*overflow-x: auto/);
    expect(css).toMatch(/\.rx-chatmsg \.rx-mdcode pre \{ white-space: pre;/);
  });
});

// @req FR:reactor/chat/read.steps.group
describe('a group of tool calls', () => {
  const steps = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, role: 'tool' as const, text: 'x', tool: { name: i === 2 ? 'SendMessage' : 'Bash', target: i === 2 ? 'worker' : `git fetch -q origin ${i}` }, result: 'ok' }));
  it('is one collapsed line of counts by kind with no command text, and opens as a card with one row per call', async () => {
    const user = userEvent.setup();
    rig(base({ messages: [{ id: 'a', role: 'owner', text: 'go' }, ...steps(3), { id: 'z', role: 'agent', text: 'Done.' }] }));
    const line = await screen.findByRole('button', { name: /Ran 2 commands, messaged AI once/ });
    expect(line.textContent).not.toMatch(/git fetch/);
    await user.click(line);
    const card = document.querySelector('.rx-stepcard')!;
    expect(card.querySelectorAll('.rx-step')).toHaveLength(3);
    await user.click(within(card as HTMLElement).getAllByRole('button')[0]!);
    expect(card.textContent).toMatch(/\$ git fetch -q origin 0\s*ok/);
  });
  it('shows one Running line with the latest tool name while the group runs', async () => {
    rig(base({ state: 'turn', messages: [{ id: 'a', role: 'owner', text: 'go' }, { id: 't1', role: 'tool', text: 'x', tool: { name: 'Bash', target: 'git status' }, result: 'ok' }, { id: 't2', role: 'tool', text: 'x', tool: { name: 'Grep', target: 'foo' } }] }));
    const line = await screen.findByRole('button', { name: /Running…/ });
    expect(line).toHaveTextContent('Running…');
    expect(line.textContent).not.toMatch(/foo|git status/);
  });
});

// @req FR:reactor/chat/who.automation
describe('a command that Reactor sent', () => {
  it('is one Reactor line with the command and its arguments, with the skill prompt folded, and an empty message is not drawn', async () => {
    const user = userEvent.setup();
    rig(base({ messages: [
      { id: 'c', role: 'owner', from: 'reactor', text: '/catalyst:pr-sweep 57', command: { name: '/catalyst:pr-sweep', args: '57' }, expansion: 'Base directory for this skill: /x\nDo the sweep.' },
      { id: 'e', role: 'agent', text: '   ' },
      { id: 'f', role: 'agent', text: 'Sweeping.' },
    ] }));
    const feed = await feedOf();
    expect(within(feed).getAllByRole('article')).toHaveLength(2);
    expect(feed).toHaveTextContent('Reactor');
    expect(within(feed).getByText('/catalyst:pr-sweep 57')).toBeInTheDocument();
    expect(within(feed).queryByText(/Do the sweep/)).toBeNull();
    await user.click(within(feed).getByRole('button', { name: /Show/ }));
    expect(within(feed).getByText(/Do the sweep/)).toBeInTheDocument();
  });
  it('shows the command line in its block even when the skill prompt was not saved', async () => {
    rig(base({ messages: [{ id: 'c', role: 'owner', from: 'reactor', text: '/catalyst:fix-pr', command: { name: '/catalyst:fix-pr', args: 'Update the PR.' } }] }));
    const feed = await feedOf();
    expect(within(feed).getByText('/catalyst:fix-pr Update the PR.')).toBeInTheDocument();
  });
});

// @req FR:reactor/chat/read.history
describe('a long history', () => {
  const long = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, role: i % 2 ? 'agent' as const : 'owner' as const, text: `line ${i}` }));
  it('draws the newest lines first, loads older pages when the owner scrolls to the top, and ends with Loaded all history', async () => {
    rig(base({ messages: long(200) }));
    const log = await feedOf();
    const count = () => within(log).getAllByRole('article').length;
    expect(count()).toBeLessThan(200);
    expect(within(log).getByText('line 199')).toBeInTheDocument();
    expect(within(log).queryByText('line 0')).toBeNull();
    expect(screen.queryByTestId('history-end')).toBeNull();
    for (let i = 0; i < 4 && !screen.queryByTestId('history-end'); i += 1) { log.scrollTop = 500; fireEvent.scroll(log); log.scrollTop = 0; fireEvent.scroll(log); await act(async () => undefined); }
    expect(await screen.findByTestId('history-end')).toHaveTextContent('Loaded all history');
    expect(within(log).getByText('line 0')).toBeInTheDocument();
  });
});

// @req FR:reactor/chat/read.empty.none
describe('an empty message between tool calls', () => {
  it('is not drawn and does not split the group', async () => {
    const t = (i: number) => ({ id: `t${i}`, role: 'tool' as const, text: 'x', tool: { name: 'Bash', target: `c${i}` }, result: 'ok' });
    rig(base({ messages: [t(1), { id: 'e', role: 'agent', text: '' }, t(2), { id: 'z', role: 'agent', text: 'Done' }] }));
    expect(await screen.findByRole('button', { name: 'Ran 2 commands' })).toBeInTheDocument();
  });
});

// @req FR:reactor/chat/head.icon
// @req FR:reactor/chat/presence.toggle
describe('presence marks', () => {
  it('draws the header badge with a ring and a pulse on the badge only, and the tab dot in the brand color, never red', () => {
    expect(css).toMatch(/\.rx-av \.rx-avb \{[^}]*width: calc\(var\(--rx-d\) \* 0\.25 \+ 4px\)[^}]*border: 2px solid/);
    expect(css).toMatch(/\.rx-pd\[data-state='working'\] \{ animation: rx-pulsebadge/);
    expect(css).not.toMatch(/::after \{ animation: rx-arc/);
    expect(css).toMatch(/\.rx-pd\[data-state='working'\] \{ background: var\(--gen-color-brand-50\)/);
    expect(css).toMatch(/\.rx-segpres \{ display: inline-flex; align-items: center; \}/);
    expect(css).not.toMatch(/\.rx-ask \{/);
  });
});

// @req FR:reactor/chat/composer.focus
describe('the composer focus', () => {
  it('has one ring on the frame and none on the box inside', () => {
    expect(css).toMatch(/\.rx-composer \.rx-composerbox:focus-visible \{ outline: none/);
    expect(css).toMatch(/\.rx-composer:focus-within \{[^}]*box-shadow/);
  });
});

// @req FR:reactor/chat/read.steps.group
describe('a long group label', () => {
  it('shrinks with an ellipsis so the chevron stays in view', () => {
    expect(css).toMatch(/\.rx-stepgroup \.rx-stepverb \{[^}]*min-width: 0[^}]*text-overflow: ellipsis/);
  });
});

// @req FR:reactor/chat/read.steps.group
describe('a message in the feed', () => {
  it('does not shrink, so an open step group never draws over the next message', () => {
    expect(css).toMatch(/\.rx-chatmsg \{ flex-shrink: 0; \}/);
  });
});

// @req FR:reactor/chat/presence.map
describe('the shared presence map', () => {
  const src = (f: string) => readFileSync(`src/${f}`, 'utf8');
  it('has one color for each state, with no red, and every surface draws the shared dot', () => {
    const rules = css.split('\n').filter((l) => /^\.rx-pd\[data-state=/.test(l)).join('\n');
    expect(rules).toMatch(/available'\] \{ background: var\(--gen-color-status-success-fg\)/);
    expect(rules).toMatch(/working'\] \{ background: var\(--gen-color-brand-50\)/);
    expect(rules).toMatch(/waiting'\] \{ background: var\(--gen-color-status-warning-fg\)/);
    expect(rules).not.toMatch(/danger|red|error|critical/);
    // No other rule colors a presence state.
    expect(css).not.toMatch(/\[data-presence=['"](working|available|waiting)['"]\][^{]*\{[^}]*(background|color):/);
    expect(css).not.toMatch(/\.rx-(pdot|presdot|presflux)/);
    for (const f of ['AgentPresence.tsx', 'chatParts.tsx', 'chatBits.tsx', 'agentsUi.tsx', 'paneDock.tsx']) {
      expect(src(f), f).toMatch(/PresenceDot/);
      expect(src(f), f).not.toMatch(/PresenceBadge|status: BADGE|'busy'/);
    }
    expect(src('ChatPanel.tsx')).toMatch(/presenceShown\(view\.presence, !!view\.ask\)/);
  });
});

// @req FR:reactor/chat/presence.map
describe('the header presence while the agent asks', () => {
  it('shows Waiting for you in the attention color state, and goes back when the ask closes', async () => {
    rig(base({ state: 'turn', presence: 'working', ask: { id: 'q9', questions: [{ question: 'Which one?', options: [{ label: 'A' }, { label: 'B' }] }] } } as never));
    const icon = await screen.findByTestId('presence-icon');
    expect(icon).toHaveAttribute('data-presence', 'waiting');
    expect(icon).toHaveAccessibleName(/Waiting for you/);
  });
});

// @req FR:reactor/chat/read.empty.none
describe('a notice with an action', () => {
  it('wraps the action and never cuts its label', () => {
    expect(css).toMatch(/\.rx-sysrow \{ flex-wrap: wrap/);
    expect(css).toMatch(/\.rx-sysrow \.fui-Button \{ flex: none; min-width: max-content/);
  });
});

// @req FR:reactor/chat/read.copy
describe('copy message', () => {
  it('copies the text of a finished agent message from its Copy message button', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    rig(base({ messages: [{ id: 'a', role: 'agent', text: 'Use **the cache**.' }] }));
    const feed = await feedOf();
    await user.click(within(feed).getByRole('button', { name: 'Copy message' }));
    expect(writeText).toHaveBeenCalledWith('Use **the cache**.');
    expect(await within(feed).findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    vi.unstubAllGlobals();
  });
  it('shows no Copy message on a message that still streams', async () => {
    rig(base({ messages: [{ id: 'a', role: 'agent', text: 'Thinking out', streaming: true }] }));
    const feed = await feedOf();
    expect(within(feed).queryByRole('button', { name: 'Copy message' })).toBeNull();
  });
});

// @req FR:reactor/chat/a11y.ask
describe('the ask card for a screen reader', () => {
  it('is announced once in the status region, and its free-text box names its question', async () => {
    const user = userEvent.setup();
    rig(base({ state: 'turn', ask: { id: 'q7', questions: [{ question: 'Which thread?', options: [{ label: 'A' }] }, { question: 'Which check?', options: [{ label: 'B' }] }] } } as never));
    const card = await screen.findByRole('group', { name: /question/i });
    await user.click(within(card).getByRole('radio', { name: 'Something else' }));
    expect(within(card).getByRole('textbox', { name: 'Something else: Which thread?' })).toBeInTheDocument();
    const region = document.querySelector('.rx-chatsr') as HTMLElement;
    await waitFor(() => expect(region).toHaveTextContent('Catalyst has a question for you'));
  });
});

// @req FR:reactor/chat/read.history.anchor
describe('an older page above the viewport', () => {
  it('moves the scroll position by the height it adds, so the message that is read stays put', async () => {
    const long = Array.from({ length: 200 }, (_, i) => ({ id: `m${i}`, role: i % 2 ? 'agent' as const : 'owner' as const, text: `line ${i}` }));
    rig(base({ messages: long }));
    const log = await feedOf();
    Object.defineProperty(log, 'scrollHeight', { configurable: true, get: () => log.querySelectorAll(':scope > article').length * 50 });
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: 300 });
    const before = log.querySelectorAll(':scope > article').length;
    log.scrollTop = 100;
    fireEvent.scroll(log);
    await waitFor(() => expect(log.querySelectorAll(':scope > article').length).toBeGreaterThan(before));
    const added = (log.querySelectorAll(':scope > article').length - before) * 50;
    expect(added).toBeGreaterThan(0);
    expect(log.scrollTop).toBe(100 + added);
  });
});

// @req FR:reactor/chat/read.perf
describe('a long history costs', () => {
  it('skip layout and paint for the rows outside the viewport, but never for the focused or streaming row', () => {
    expect(css).toMatch(/\.rx-chatlog > \.rx-chatmsg:not\(:focus-within\):not\(\[data-streaming\]\) \{ content-visibility: auto; contain-intrinsic-size: auto 64px/);
  });
});

// @req FR:reactor/chat/read.history.step
describe('the size of an older page', () => {
  it('holds fewer rows than the first page', async () => {
    const long = Array.from({ length: 300 }, (_, i) => ({ id: `m${i}`, role: i % 2 ? 'agent' as const : 'owner' as const, text: `line ${i}` }));
    rig(base({ messages: long }));
    const log = await feedOf();
    const rows = () => log.querySelectorAll(':scope > article').length;
    const first = rows();
    Object.defineProperty(log, 'scrollHeight', { configurable: true, get: () => rows() * 50 });
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: 300 });
    log.scrollTop = 100;
    fireEvent.scroll(log);
    await waitFor(() => expect(rows()).toBeGreaterThan(first));
    expect(rows() - first).toBeLessThan(first);
  });
});

// @req FR:reactor/chat/read.look.group
describe('a run of messages by one sender', () => {
  it('shows the name once, on the first message of the run', async () => {
    rig(base({ messages: [{ id: 'a', role: 'agent', text: 'one' }, { id: 'b', role: 'agent', text: 'two' }, { id: 'c', role: 'agent', text: 'three' }] }));
    const log = await feedOf();
    const arts = within(log).getAllByRole('article');
    expect(arts).toHaveLength(3);
    expect(arts.map((a) => a.querySelector('.rx-agentname') !== null)).toEqual([true, false, false]);
  });
  it('keeps one header when the same sender posts a tool line, a command, and a message', async () => {
    rig(base({ messages: [
      { id: 'a', role: 'agent', text: 'one' },
      { id: 'b', role: 'owner', from: 'catalyst', text: 'Run it.', command: { name: '/catalyst:pr-sweep', args: '7' } },
      { id: 'c', role: 'tool', text: 'Read', tool: 'Read' },
      { id: 'd', role: 'owner', from: 'catalyst', text: 'Base directory for this skill: /tmp/x' },
      { id: 'e', role: 'agent', text: 'two' },
    ] as ChatView['messages'] }));
    const log = await feedOf();
    const arts = within(log).getAllByRole('article');
    expect(arts).toHaveLength(4);
    expect(arts.map((a) => a.querySelector('.rx-agentname, .rx-cardname') !== null)).toEqual([true, false, false, false]);
    expect(log).not.toHaveTextContent('Base directory');
  });
});

// @req FR:reactor/chat/queue.now
describe('send a queued message now', () => {
  const queued = (q: string[]) => base({ state: 'turn', queued: q });
  it('shows Queued with Send now and Cancel, and sends the one chosen now', async () => {
    const user = userEvent.setup();
    const sendNow = vi.fn(async () => undefined);
    rig(queued(['first', 'second']), undefined, undefined, { sendNow, cancel: vi.fn(async () => undefined) });
    const labels = await screen.findAllByText('Queued');
    expect(labels).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Send now' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Cancel message' })).toHaveLength(2);
    await user.click(screen.getAllByRole('button', { name: 'Send now' })[1]!);
    expect(sendNow).toHaveBeenCalledWith('c1', 1, 'second');
  });
  it('shows the host reason on the queued row when Send now fails, and nothing when it works', async () => {
    const user = userEvent.setup();
    const sendNow = vi.fn(async () => { throw new Error('Held by a run'); });
    rig(queued(['first']), undefined, undefined, { sendNow, cancel: vi.fn(async () => undefined) });
    await user.click(await screen.findByRole('button', { name: 'Send now' }));
    expect(await screen.findByTestId('queue-error')).toHaveTextContent('Held by a run');
  });
  it('shows no error or banner when Enter queues a message during a run', async () => {
    const user = userEvent.setup();
    const r = rig(queued([]));
    await user.type(await boxOf(), 'later{Enter}');
    expect(r.host.send).toHaveBeenCalledWith('c1', { text: 'later' });
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('flips queued messages to sent together when the host delivers them, in place', async () => {
    const r = rig(queued(['one', 'two']));
    await screen.findAllByText('Queued');
    await r.push({ type: 'view', view: base({ state: 'turn', queued: [], messages: [{ id: 'a', role: 'owner', text: 'one', at: 1 }, { id: 'b', role: 'owner', text: 'two', at: 2 }] }) });
    await waitFor(() => expect(screen.queryByText('Queued')).toBeNull());
    const order = [...document.querySelectorAll('article')].map((a) => a.textContent).filter((x) => /one|two/.test(x ?? ''));
    expect(order[0]).toMatch(/one/);
    expect(order[1]).toMatch(/two/);
  });
  it('with Cmd or Ctrl+Enter queues the message and sends it now, which interrupts only the step', async () => {
    const user = userEvent.setup();
    const sendNow = vi.fn(async () => undefined);
    const r = rig(queued(['a']), undefined, undefined, { sendNow });
    await user.type(await boxOf(), 'now please');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(r.host.send).toHaveBeenCalledWith('c1', { text: 'now please' });
    await waitFor(() => expect(sendNow).toHaveBeenCalledWith('c1', 1, 'now please'));
  });
  it('falls back to a hard stop with Cmd or Ctrl+Enter when the host cannot send now, with no tooltip on the composer', async () => {
    const user = userEvent.setup();
    const r = rig(queued([]));
    const box = await boxOf();
    await user.type(box, 'now please');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(r.host.send).toHaveBeenCalledWith('c1', { text: 'now please', interruptRun: true });
    expect(box.getAttribute('title')).toBeNull();
  });
});

// @req FR:reactor/chat/read.stick
describe('the feed sticks to its bottom only while the owner is near it', () => {
  const msgs = (n: number, extra: Record<string, unknown> = {}) => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, role: 'agent' as const, text: `message ${i}`, ...extra }));
  const sizeFeed = (feed: HTMLElement, height: () => number) => {
    Object.defineProperty(feed, 'scrollHeight', { configurable: true, get: height });
    Object.defineProperty(feed, 'clientHeight', { configurable: true, value: 400 });
  };
  const stepBtn = async () => { await waitFor(() => expect(document.querySelector('button.rx-step')).not.toBeNull()); return document.querySelector('button.rx-step') as HTMLElement; };
  const openStep = async (user: ReturnType<typeof userEvent.setup>) => { await user.click(await stepBtn()); await waitFor(() => expect(document.querySelectorAll('button.rx-step').length).toBeGreaterThan(1)); const inner = document.querySelectorAll<HTMLElement>('button.rx-step')[1]!; await user.click(inner); return inner; };
  const wheel = (feed: HTMLElement, top: number) => { fireEvent.wheel(feed); feed.scrollTop = top; fireEvent.scroll(feed); };

  it('follows a new message while the owner is within 48 px of the bottom', async () => {
    const r = rig(base({ messages: msgs(3) }));
    const feed = await feedOf();
    let h = 1000;
    sizeFeed(feed, () => h);
    wheel(feed, 560);
    h = 1100;
    await r.push({ type: 'view', view: base({ messages: msgs(4) }) });
    await waitFor(() => expect(feed.scrollTop).toBe(1100));
  });
  it('stays where the owner reads after a scroll up, and counts what came in a chip that goes to the latest and clears', async () => {
    const user = userEvent.setup();
    const r = rig(base({ messages: msgs(3) }));
    const feed = await feedOf();
    let h = 1000;
    sizeFeed(feed, () => h);
    wheel(feed, 100);
    h = 1100;
    await r.push({ type: 'view', view: base({ messages: msgs(5) }) });
    await new Promise((x) => setTimeout(x, 30));
    expect(feed.scrollTop).toBe(100);
    const chip = await screen.findByTestId('jump-latest');
    expect(chip).toHaveTextContent('2 new · Jump to latest');
    await user.click(chip);
    await waitFor(() => expect(feed.scrollTop).toBe(1100));
    await waitFor(() => expect(screen.queryByTestId('jump-latest')).toBeNull());
  });
  it('freezes on an expand at the bottom, so a new message does not pull the feed away from the details', async () => {
    const user = userEvent.setup();
    const step = { id: 's1', role: 'tool' as const, text: 'Bash ls', tool: { name: 'Bash', target: 'ls' }, result: 'out' };
    const r = rig(base({ messages: [...msgs(2), step] }));
    const feed = await feedOf();
    let h = 1000;
    sizeFeed(feed, () => h);
    wheel(feed, 600);
    await user.click(await stepBtn());
    feed.scrollTop = 600;
    h = 1200;
    await r.push({ type: 'view', view: base({ messages: [...msgs(2), step, { id: 'n1', role: 'agent', text: 'later' }] }) });
    await new Promise((x) => setTimeout(x, 30));
    expect(feed.scrollTop).toBe(600);
    expect(await screen.findByTestId('jump-latest')).toHaveTextContent('1 new');
  });
  it('keeps the top of the row it expands where it was', async () => {
    const user = userEvent.setup();
    const step = { id: 's1', role: 'tool' as const, text: 'Bash ls', tool: { name: 'Bash', target: 'ls' }, result: 'out' };
    rig(base({ messages: [...msgs(2), step] }));
    const feed = await feedOf();
    sizeFeed(feed, () => 1000);
    feed.scrollTop = 300;
    const art = feed.querySelector('button.rx-step')!.closest('article') as HTMLElement;
    let calls = 0;
    art.getBoundingClientRect = () => ({ top: calls++ === 0 ? 200 : 260, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) });
    feed.getBoundingClientRect = () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) });
    const btn = art.querySelector('button.rx-step') as HTMLElement;
    await user.click(btn);
    expect(feed.scrollTop).toBe(300 + 60);
  });
  it('keeps a row open while the host updates its message', async () => {
    const user = userEvent.setup();
    const step = (result: string) => ({ id: 's1', role: 'tool' as const, text: 'Bash ls', tool: { name: 'Bash', target: 'ls' }, result });
    const r = rig(base({ messages: [step('one')] }));
    const inner = await openStep(user);
    expect(await screen.findByText(/one/)).toBeInTheDocument();
    await r.push({ type: 'view', view: base({ messages: [step('one\ntwo')] }) });
    expect(await screen.findByText(/two/)).toBeInTheDocument();
    expect(inner).toHaveAttribute('aria-expanded', 'true');
  });
  it('caps the details at 320 px with their own scroll, offers Copy, and opens the full output of more than 200 lines in the flyout', async () => {
    const user = userEvent.setup();
    const write = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: write } });
    const big = Array.from({ length: 260 }, (_, i) => `line ${i}`).join('\n');
    rig(base({ messages: [{ id: 's1', role: 'tool', text: 'Bash ls', tool: { name: 'Bash', target: 'ls' }, result: big, failed: true }] }));
    await openStep(user);
    expect(css).toMatch(/\.rx-stepout \{[^}]*max-height: 320px/);
    expect(css).toMatch(/\.rx-stepout \{[^}]*overflow: auto/);
    expect(screen.queryByText(/line 230/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Copy output' }));
    expect(write).toHaveBeenCalledWith(expect.stringContaining('line 259'));
    await user.click(screen.getByRole('button', { name: 'Show full output' }));
    expect(await screen.findByText(/line 259/)).toBeInTheDocument();
  });
});

/** @req FR:reactor/chat/tori.prompts.positive */
it('offers no prompt that asks what is wrong or stuck in general', async () => {
  const { S } = await import('../src/strings');
  for (const [k, v] of Object.entries(S)) if (k.startsWith('chatChip')) expect(v).not.toMatch(/wrong|stuck|blocked|problem/i);
});
