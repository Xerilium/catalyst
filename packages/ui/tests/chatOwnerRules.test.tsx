import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatPanel } from '../src/ChatPanel';
import type { ChatEvent, ChatHost, ChatView } from '../src/chat';
import './setup';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const base = (o: Partial<ChatView> = {}): ChatView => ({ chatId: 'c1', kind: 'pr', title: 'acme/app#7', prNumber: 7, repo: 'acme/app', state: 'idle', presence: 'available', messages: [{ id: 'z', role: 'agent', text: 'Ready.' }], queued: [], plan: false, commands: ['review', 'sweep'], spawned: [], canDesktop: true, ...o });
function show(view: ChatView) {
  const host = { open: vi.fn(async () => view), openReactor: vi.fn(async () => view), attach: vi.fn(async () => view), desktop: vi.fn(), send: vi.fn(async () => undefined), interrupt: vi.fn(), reset: vi.fn(), settings: vi.fn(async () => view), close: vi.fn(), signIn: vi.fn(), stream: vi.fn((_i: string, _f: (e: ChatEvent) => void) => () => undefined) } as unknown as ChatHost;
  render(<ChatPanel host={host} target={{ kind: 'pr', repo: 'acme/app', prNumber: 7 }} title="App 7" open={() => undefined} onClose={() => undefined} onMonitoring={() => undefined} />);
}

/**
 * The time of a message sits outside its box, in the line of its name.
 * @req FR:reactor/chat/read.who
 */
describe('the time of a message', () => {
  it('shows outside the box of an owner message and of an agent message', async () => {
    const t = Date.parse('2026-12-13T09:05:00');
    show(base({ messages: [{ id: 'a', role: 'owner', text: 'Why red?', at: t }, { id: 'b', role: 'agent', text: 'A flaky test.', at: t + 60_000 }] } as never));
    const feed = await screen.findByRole('feed');
    const times = [...feed.querySelectorAll('time')];
    expect(times.length, 'times shown').toBeGreaterThanOrEqual(2);
    for (const el of times) {
      expect(el.closest('.rx-mebubble, .rx-bubble, .rx-md'), `the time ${el.textContent} sits inside a box`).toBeNull();
      expect(el.textContent).toMatch(/^\d\d:\d\d$/);
    }
    expect(within(feed).getByText('Why red?').closest('article')).not.toBeNull();
  });
});
