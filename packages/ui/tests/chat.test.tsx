import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatPanel, type ChatTarget } from '../src/ChatPanel';
import { ChatFail, type ChatEvent, type ChatHost, type ChatView } from '../src/chat';
import './setup';

afterEach(cleanup);
const base = (o: Partial<ChatView> = {}): ChatView => ({ chatId: 'c1', kind: 'pr', title: 'acme/app#7', prNumber: 7, repo: 'acme/app', state: 'idle', messages: [], pending: [], queued: [], plan: false, commands: ['review', 'sweep'], spawned: [], canDesktop: true, presence: 'available', ...o });

function rig(first: ChatView | Error, target?: ChatTarget) {
  let push: (e: ChatEvent) => void = () => undefined;
  const host: ChatHost = {
    open: vi.fn(async () => { if (first instanceof Error) throw first; return first; }),
    openReactor: vi.fn(async () => (!(first instanceof Error) && first.kind === 'reactor' ? first : base({ kind: 'reactor', title: 'Tori', chatId: 'rx' }))),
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
    const log = await screen.findByRole('feed');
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
  // @req FR:reactor/chat/composer.model
  // @req FR:reactor/chat/composer.menu
  it('sets the model and the effort in the composer, and plan mode in the Plus menu, with Default naming its value', async () => {
    const user = userEvent.setup();
    const r = rig(base({ defaultModel: 'opus', defaultEffort: 'high' }));
    const model = await screen.findByRole('combobox', { name: 'Model' });
    expect(within(model).getByRole('option', { name: 'Default (Opus)' })).toBeInTheDocument();
    expect(within(screen.getByRole('combobox', { name: 'Effort' })).getByRole('option', { name: 'Default (High)' })).toBeInTheDocument();
    await user.selectOptions(model, 'sonnet');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Effort' }), 'xhigh');
    expect(screen.queryByRole('switch', { name: 'Plan mode' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add' }));
    for (const n of ['Add files or photos', 'Add folder', 'Slash commands', 'Plugins']) expect(await screen.findByRole('menuitem', { name: n })).toBeInTheDocument();
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Permission mode: Plan' }));
    expect(vi.mocked(r.host.settings).mock.calls.map((c) => c[1])).toEqual([{ model: 'sonnet' }, { effort: 'xhigh' }, { plan: true }]);
  });
  // @req FR:reactor/chat/composer.default
  it('names Default plainly when the host gives no default value', async () => {
    rig(base());
    expect(within(await screen.findByRole('combobox', { name: 'Model' })).getByRole('option', { name: 'Default' })).toBeInTheDocument();
  });
  // @req FR:reactor/chat/composer.box
  it('has one round Send button with no text, disabled until there is text', async () => {
    const user = userEvent.setup();
    const r = rig(base());
    const send = await screen.findByRole('button', { name: 'Send' });
    expect(send).toBeDisabled();
    expect(send.textContent).toBe('');
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'go');
    expect(send).toBeEnabled();
    await user.click(send);
    await waitFor(() => expect(r.host.send).toHaveBeenCalledWith('c1', { text: 'go' }));
    expect(screen.queryByLabelText('Attach image')).toBeNull();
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
    await screen.findByRole('feed');
    cleanup();
    expect(r.host.close).toHaveBeenCalledWith('c1');
  });
  // @req FR:reactor/chat/parity.attach
  it('attaches an image and sends it with the message', async () => {
    const user = userEvent.setup();
    const r = rig(base());
    const box = await screen.findByRole('textbox', { name: 'Message' });
    await waitFor(() => expect(box).toBeEnabled());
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
    await screen.findByRole('feed');
    expect(r.host.desktop).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Chat menu' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open in Claude Desktop' }));
    expect(r.host.desktop).toHaveBeenCalledWith('c1');
  });
  // @req FR:reactor/chat/tab.header
  // @req FR:reactor/chat/tab.header.click
  it('has a Close button in the header that closes the chat, and its controls take clicks in the drag region', async () => {
    const user = userEvent.setup();
    const r = rig(base());
    await user.click(await screen.findByRole('button', { name: 'Close chat' }));
    expect(r.onClose).toHaveBeenCalled();
    const css = readFileSync('src/page.css', 'utf8');
    const rule = (sel: string) => css.split('}').find((b) => b.includes(sel) && b.includes('-webkit-app-region'));
    expect(rule('.rx-chathead button')).toMatch(/no-drag/);
    expect(rule('.rx-chat ')).toMatch(/no-drag/);
  });
  // @req FR:reactor/chat/read.markdown
  it('renders headings, tables, and code blocks with a Copy button', async () => {
    const user = userEvent.setup();
    const write = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: write } });
    rig(base({ messages: [{ id: 'a', role: 'agent', text: '# Title\n\n| Name | Count |\n| --- | --- |\n| a | 1 |\n\n\`\`\`ts\nconst x = 1;\n\`\`\`' }] }));
    expect(await screen.findByRole('heading', { name: 'Title' })).toBeInTheDocument();
    const table = screen.getByRole('table');
    expect(within(table).getByRole('columnheader', { name: 'Count' })).toBeInTheDocument();
    expect(within(table).getByRole('cell', { name: '1' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Copy' }));
    expect(write).toHaveBeenCalledWith('const x = 1;');
  });
  // @req FR:reactor/chat/read.collapse
  it('collapses a message of more than 12 lines and a prompt sent by automation, with Show more', async () => {
    const user = userEvent.setup();
    const long = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n\n');
    rig(base({ messages: [
      { id: 'a', role: 'agent', text: long },
      { id: 'b', role: 'owner', from: 'catalyst', text: 'Update the PR\nstep one\nstep two\nstep three\nstep four' },
      { id: 'c', role: 'tool', text: 'Read ci.log', tool: { name: 'Read' }, result: 'boom' },
    ] }));
    await screen.findByRole('feed');
    expect(screen.queryByText('line 20')).toBeNull();
    expect(screen.queryByText('step four')).toBeNull();
    expect(screen.queryByText('boom')).toBeNull();
    const more = screen.getAllByRole('button', { name: 'Show more' });
    expect(more).toHaveLength(2);
    await user.click(more[0]!);
    expect(await screen.findByText('line 20')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show less' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Read ci.log/ }));
    expect(await screen.findByText('boom')).toBeInTheDocument();
  });
  // @req FR:reactor/chat/who.owner
  // @req FR:reactor/chat/who.automation
  // @req FR:reactor/chat/who.agents
  it('names You only for the owner, and Reactor, Catalyst, or the AI, each with its own icon, for the rest', async () => {
    rig(base({ messages: [
      { id: 'a', role: 'owner', from: 'owner', text: 'mine' },
      { id: 'b', role: 'owner', from: 'reactor', text: 'sweep it' },
      { id: 'c', role: 'owner', from: 'catalyst', text: 'skill prompt' },
      { id: 'd', role: 'owner', from: 'gemini', text: 'from gemini' },
      { id: 'e', role: 'owner', from: 'agent', text: 'from some agent' },
      { id: 'f', role: 'owner', text: 'no marker' },
    ] }));
    const feed = await screen.findByRole('feed');
    const who = (text: string) => within(within(feed).getByText(text).closest('article') as HTMLElement);
    expect(who('mine').getByText('You')).toBeInTheDocument();
    expect(who('no marker').getByText('You')).toBeInTheDocument();
    for (const [text, name, id] of [['sweep it', 'Reactor', 'reactor'], ['skill prompt', 'Catalyst', 'catalyst'], ['from gemini', 'Gemini', 'gemini'], ['from some agent', 'Agent', 'agent']] as const) {
      expect(who(text).queryByText('You')).toBeNull();
      expect(who(text).getByText(name)).toBeInTheDocument();
      expect(within(within(feed).getByText(text).closest('article') as HTMLElement).getByTestId('sender-icon')).toHaveAttribute('data-sender', id);
    }
  });
  // @req FR:reactor/chat/read.layout
  it('shows Jump to latest when the owner scrolled up, and goes to the latest message', async () => {
    const user = userEvent.setup();
    rig(base({ messages: [{ id: 'a', role: 'agent', text: 'one' }, { id: 'b', role: 'agent', text: 'two' }] }));
    const feed = await screen.findByRole('feed');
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
  it('makes the list one tab stop with roving focus, arrows, Home and End, Enter to expand, and Esc to the composer', async () => {
    const user = userEvent.setup();
    const msgs = Array.from({ length: 30 }, (_, i) => ({ id: `m${i}`, role: 'agent' as const, text: `message ${i}` }));
    msgs.push({ id: 'long', role: 'agent', text: Array.from({ length: 20 }, (_, i) => `row ${i}`).join('\n\n') });
    rig(base({ messages: msgs }));
    const feed = await screen.findByRole('feed');
    const arts = within(feed).getAllByRole('article');
    expect(arts).toHaveLength(31);
    expect(arts[0]).toHaveAttribute('aria-posinset', '1');
    expect(arts[0]).toHaveAttribute('aria-setsize', '31');
    expect(arts.filter((a) => a.tabIndex === 0)).toEqual([arts[30]]);
    // Tab from Close reaches the composer in 3 stops or fewer.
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
    await user.keyboard('k');
    expect(document.activeElement).toBe(arts[28]);
    await user.keyboard('j');
    expect(document.activeElement).toBe(arts[29]);
    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(arts[0]);
    await user.keyboard('{End}');
    expect(document.activeElement).toBe(arts[30]);
    expect(arts[30]).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard('{Enter}');
    expect(arts[30]).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard(' ');
    expect(arts[30]).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(box);
    await user.keyboard('{Control>}{ArrowUp}{/Control}');
    expect(document.activeElement).toBe(arts[30]);
  });
  // @req FR:reactor/chat/tab.keys.enter
  it('reaches the controls of a message with Right Arrow, and Esc returns to the message', async () => {
    const user = userEvent.setup();
    rig(base({ messages: [{ id: 'a', role: 'agent', text: '```\ncode\n```' }] }));
    const art = within(await screen.findByRole('feed')).getByRole('article');
    expect(within(art).getByRole('button', { name: 'Copy' }).tabIndex).toBe(-1);
    art.focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(within(art).getByRole('button', { name: 'Copy' }));
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(art);
  });
  // @req FR:reactor/chat/tab.keys.live
  it('announces new agent messages politely', async () => {
    rig(base());
    expect(await screen.findByRole('feed')).toHaveAttribute('aria-live', 'polite');
  });
  // @req FR:reactor/chat/kinds.reactor
  it('opens the Reactor chat with no PR', async () => {
    const r = rig(base(), { kind: 'reactor' });
    await screen.findByRole('feed');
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
  // @req FR:reactor/chat/tori.agent
  // @req FR:reactor/chat/tori.look
  it('names the Reactor chat Chat with Tori, with the Reactor logo as the avatar of her messages, and no Ask Tori button', async () => {
    rig(base({ kind: 'reactor', chatId: 'rx', title: 'Tori', messages: [{ id: 'a', role: 'agent', text: 'Two PRs are stuck.' }] }), { kind: 'reactor' });
    expect(await screen.findByRole('region', { name: 'Chat with Tori' })).toBeInTheDocument();
    const art = within(await screen.findByRole('feed')).getByRole('article');
    expect(within(art).getByText('Tori')).toBeInTheDocument();
    expect(within(art).getByTestId('sender-icon')).toHaveAttribute('data-sender', 'reactor');
    expect(screen.queryByRole('button', { name: 'Ask Tori about this chat' })).toBeNull();
  });
  // @req FR:reactor/chat/tori.about
  it('asks Tori about a PR chat with the chat named in the draft', async () => {
    const user = userEvent.setup();
    const ask = vi.fn();
    const rigged = rig(base());
    cleanup();
    render(<ChatPanel host={rigged.host} target={{ kind: 'pr', repo: 'acme/app', prNumber: 7 }} title="App 7" open={() => undefined} onClose={() => undefined} onAskTori={ask} />);
    await user.click(await screen.findByRole('button', { name: 'Ask Tori about this chat' }));
    expect(ask).toHaveBeenCalledWith('About the chat on App 7: ');
  });
  // @req FR:reactor/chat/presence.show
  it('shows the presence of the agent in the header, and Claude as the avatar of a PR agent', async () => {
    rig(base({ presence: 'working', messages: [{ id: 'a', role: 'agent', text: 'On it.' }] }));
    expect(await screen.findByRole('status', { name: 'Agent: Working' })).toBeInTheDocument();
    expect(within(screen.getByRole('article')).getByTestId('sender-icon')).toHaveAttribute('data-sender', 'claude');
  });
  // @req FR:reactor/chat/read.look
  it('shows Thinking as a spark while the agent works, and the spark stands still under reduced motion', async () => {
    rig(base({ state: 'turn' }));
    expect((await screen.findByText('Thinking')).closest('.rx-think')?.querySelector('.rx-thinkspark')).not.toBeNull();
    const css = readFileSync('src/page.css', 'utf8');
    expect(css).toMatch(/@keyframes rx-thinkpulse/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[^}]*\{[^}]*\.rx-thinkspark[^}]*animation:\s*none/);
  });
  // @req FR:reactor/chat/read.look
  it('tells the owner, the automation, and the agent apart by look', async () => {
    rig(base({ messages: [{ id: 'a', role: 'owner', from: 'owner', text: 'mine' }, { id: 'b', role: 'owner', from: 'reactor', text: 'sweep' }, { id: 'c', role: 'agent', text: 'done' }] }));
    const arts = within(await screen.findByRole('feed')).getAllByRole('article');
    expect(arts.map((x) => x.getAttribute('data-look'))).toEqual(['me', 'automation', 'agent']);
  });
});
