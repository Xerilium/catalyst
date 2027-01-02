import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatPanel } from '../src/ChatPanel';
import type { ChatHost, ChatView } from '../src/chat';
import './setup';

afterEach(cleanup);
const view = (o: Partial<ChatView> = {}): ChatView => ({ chatId: 'c1', kind: 'pr', title: 'acme/app#7', prNumber: 7, repo: 'acme/app', state: 'turn', presence: 'available', messages: [], queued: [], plan: false, commands: [], spawned: [], canDesktop: true, ...o } as ChatView);
const HEREDOC = "cat > notes.txt <<'EOF'\nsecret body\nEOF";
const tool = (n: number, o: Record<string, unknown> = {}) => ({ id: `t${n}`, role: 'tool' as const, text: `Bash ${n}`, tool: { name: 'Bash', target: HEREDOC }, at: Date.now(), ...o });
async function feedOf(v: ChatView) {
  const host = { open: vi.fn(async () => v), openReactor: vi.fn(async () => v), attach: vi.fn(), desktop: vi.fn(), send: vi.fn(), interrupt: vi.fn(), reset: vi.fn(), settings: vi.fn(), close: vi.fn(), stream: vi.fn(() => () => undefined) } as unknown as ChatHost;
  render(<ChatPanel host={host} target={{ kind: 'pr', repo: 'acme/app', prNumber: 7 }} title="App 7" open={() => undefined} onClose={() => undefined} onMonitoring={() => undefined} />);
  return within(await screen.findByRole('feed'));
}

// @req FR:reactor/chat/read.steps.group
describe('a command that runs', () => {
  it('shows one running command as a collapsed row, never the command text', async () => {
    const feed = await feedOf(view({ messages: [tool(1)] }));
    expect(feed.getByRole('button', { name: /Running command…/ })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/EOF|secret body|null/);
    expect(feed.queryByTestId('thinking')).toBeNull();
  });
  it('says how many commands run when several do, and opens to show each one', async () => {
    const user = userEvent.setup();
    const feed = await feedOf(view({ messages: [tool(1), tool(2), tool(3)] }));
    const row = feed.getByRole('button', { name: /Running 3 commands…/ });
    expect(document.body.textContent).not.toMatch(/secret body/);
    await user.click(row);
    expect(document.body.textContent).toMatch(/cat > notes.txt/);
  });
  it('becomes Ran when the commands finish, in the wording of a finished group', async () => {
    const one = await feedOf(view({ state: 'idle', messages: [tool(1, { result: 'ok' })] }));
    expect(one.getByRole('button', { name: /Ran 1 command/ })).toBeInTheDocument();
    cleanup();
    const many = await feedOf(view({ state: 'idle', messages: [tool(1, { result: 'ok' }), tool(2, { result: 'ok' })] }));
    expect(many.getByRole('button', { name: /Ran 2 commands/ })).toBeInTheDocument();
  });
  it('never shows a null name: a tool with no name is a command', async () => {
    const feed = await feedOf(view({ messages: [{ ...tool(1), tool: { name: null as never, target: HEREDOC } }] }));
    expect(feed.getByRole('button', { name: /Running command…/ })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/null|undefined/);
  });
  it('sits in the sender block, under the header of the agent, with no avatar of its own', async () => {
    const feed = await feedOf(view({ messages: [tool(1)] }));
    const art = feed.getAllByRole('article')[0]!;
    expect(art.querySelectorAll('[data-testid=sender-icon]')).toHaveLength(1);
    expect(art.querySelector('.rx-agenthead')).not.toBeNull();
    expect(art.querySelector('.rx-stepgroup')).not.toBeNull();
  });
});
