import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatPanel } from '../src/ChatPanel';
import type { ChatEvent, ChatHost, ChatView } from '../src/chat';
import './setup';

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });
const base = (o: Partial<ChatView> = {}): ChatView => ({ chatId: 'c1', kind: 'pr', title: 'acme/app#7', prNumber: 7, repo: 'acme/app', state: 'idle', presence: 'available', messages: [{ id: 'z', role: 'agent', text: 'Ready.' }], queued: [], plan: false, commands: ['review', 'sweep'], spawned: [], canDesktop: true, ...o });
function rig(first: ChatView, extra: Partial<ChatHost> = {}) {
  let push: (e: ChatEvent) => void = () => undefined;
  const host = {
    open: vi.fn(async () => first), openReactor: vi.fn(async () => first), attach: vi.fn(async () => first), desktop: vi.fn(async () => undefined),
    send: vi.fn(async () => undefined), interrupt: vi.fn(async () => undefined), reset: vi.fn(async () => undefined),
    settings: vi.fn(async () => first), close: vi.fn(async () => undefined), signIn: vi.fn(async () => undefined),
    stream: vi.fn((_id: string, fn: (e: ChatEvent) => void) => { push = fn; return () => undefined; }),
    ...extra,
  } as unknown as ChatHost;
  render(<ChatPanel host={host} target={{ kind: 'pr', repo: 'acme/app', prNumber: 7 }} title="App 7" open={() => undefined} onClose={() => undefined} onMonitoring={() => undefined} />);
  return { host, push: (e: ChatEvent) => act(() => push(e)) };
}
const boxOf = async () => { const b = await screen.findByRole('textbox', { name: 'Message' }); await waitFor(() => expect(b).toBeEnabled()); return b as HTMLTextAreaElement; };
const thread = (n: number): ChatView['messages'] => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, role: i % 2 ? 'agent' : 'owner', text: `Message ${i}` }));

/**
 * A long thread, a huge paste, a rapid send, a failing host, and a send during a turn lose no message and never leave the page unusable.
 * @req FR:reactor/chat/read.history
 * @req FR:reactor/chat/composer.dupe
 */
describe('chat under stress', () => {
  it('draws only the newest page of a 2000-message thread, and the newest message is there', async () => {
    const t0 = performance.now();
    rig(base({ messages: thread(2000) }));
    const feed = await screen.findByRole('feed');
    expect(within(feed).getByText('Message 1999')).toBeInTheDocument();
    expect(within(feed).queryByText('Message 0')).toBeNull();
    expect(within(feed).getAllByRole('article').length).toBeLessThanOrEqual(120);
    expect(performance.now() - t0, 'ms to draw a 2000-message thread').toBeLessThan(5000);
  });
  it('sends a 200,000-character paste whole, once, and clears the box', async () => {
    const r = rig(base());
    const box = await boxOf();
    const big = 'x'.repeat(200_000);
    fireEvent.change(box, { target: { value: big } });
    expect(box.value.length).toBe(200_000);
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(r.host.send).toHaveBeenCalledTimes(1));
    expect((r.host.send as ReturnType<typeof vi.fn>).mock.calls[0]![1].text.length).toBe(200_000);
    await waitFor(() => expect(box.value).toBe(''));
  });
  it('sends one message once when Enter is pressed 5 times in a row', async () => {
    const r = rig(base());
    const box = await boxOf();
    fireEvent.change(box, { target: { value: 'Hello' } });
    for (let i = 0; i < 5; i++) fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(r.host.send).toHaveBeenCalled());
    expect(r.host.send).toHaveBeenCalledTimes(1);
  });
  it('keeps the text and shows one plain sentence when the host does not answer', async () => {
    const r = rig(base(), { send: vi.fn(async () => { throw new TypeError('Failed to fetch'); }) } as never);
    const box = await boxOf();
    fireEvent.change(box, { target: { value: 'Do not lose me' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(box.value).toBe('Do not lose me'));
    expect(await screen.findByText(/Reactor did not answer/)).toBeInTheDocument();
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
    expect(r.host.send).toHaveBeenCalledTimes(1);
  });
  it('sends a message during a turn, and shows it as queued when the host reports it', async () => {
    const r = rig(base({ state: 'turn', presence: 'working' }));
    const box = await boxOf();
    fireEvent.change(box, { target: { value: 'Also check the docs' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(r.host.send).toHaveBeenCalledTimes(1));
    await r.push({ type: 'view', view: base({ state: 'turn', presence: 'working', queued: ['Also check the docs'] }) } as ChatEvent);
    expect((await screen.findByText('Also check the docs')).closest('article')).toHaveAttribute('data-queued');
  });
  it('keeps the thread and the newest message when a view arrives with 2000 messages while the owner reads', async () => {
    const r = rig(base({ messages: thread(30) }));
    const feed = await screen.findByRole('feed');
    await r.push({ type: 'view', view: base({ messages: thread(2000) }) } as ChatEvent);
    expect(within(feed).getByText('Message 1999')).toBeInTheDocument();
    void userEvent;
  });
});
