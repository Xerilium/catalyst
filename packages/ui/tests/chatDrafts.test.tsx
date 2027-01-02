import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatPanel } from '../src/ChatPanel';
import { clearChatDraft, loadChatDraft } from '../src/chatDrafts';
import type { ChatView } from '../src/chat';
import './setup';

beforeEach(() => localStorage.clear());
afterEach(cleanup);
const view = (id: string): ChatView => ({ chatId: id, kind: 'pr', title: `acme/app#${id}`, prNumber: 7, repo: 'acme/app', state: 'idle', presence: 'available', messages: [], queued: [], plan: false, commands: [], spawned: [], c: 0 } as unknown as ChatView);
const mount = (id: string) => {
  const host = { open: vi.fn(async () => view(id)), openReactor: vi.fn(async () => view(id)), attach: vi.fn(), desktop: vi.fn(), send: vi.fn(async () => undefined), interrupt: vi.fn(), reset: vi.fn(), settings: vi.fn(), close: vi.fn(), signIn: vi.fn(), stream: vi.fn(() => () => undefined) } as never;
  return { host, ...render(<ChatPanel host={host} target={{ kind: 'pr', repo: 'acme/app', prNumber: 7 }} title="App 7" open={() => undefined} onClose={() => undefined} onMonitoring={() => undefined} />) };
};

// @req FR:reactor/chat/composer.draft
describe('the draft of a chat composer', () => {
  it('comes back when the pane closes and opens again, for that chat only', async () => {
    const user = userEvent.setup();
    const a = mount('c1');
    await user.type(await screen.findByRole('textbox'), 'half a thought');
    a.unmount();
    mount('c2');
    expect(await screen.findByRole('textbox')).toHaveValue('');
    cleanup();
    mount('c1');
    await vi.waitFor(() => expect(screen.getByRole('textbox')).toHaveValue('half a thought'));
  });
  it('is dropped when the message is sent, and when the chat is removed', async () => {
    const user = userEvent.setup();
    mount('c1');
    await user.type(await screen.findByRole('textbox'), 'hello{Enter}');
    await vi.waitFor(() => expect(loadChatDraft('c1')).toBe(''));
    localStorage.setItem('rx-chat-draft:c9', 'x');
    clearChatDraft('c9');
    expect(loadChatDraft('c9')).toBe('');
  });
});
