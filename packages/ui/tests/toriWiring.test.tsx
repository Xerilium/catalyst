import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GroupId, PageState, QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { QueuePage, type PaneEvent, type PaneState, type QueueHost } from '../src';
import type { ChatHost, ChatView } from '../src/chat';
import { list, ready } from './rig';

const NOW = Date.parse('2026-12-01T12:00:00Z');
const mk = (n: number, group: GroupId = 'review'): QueueRow => ({
  url: `https://github.com/acme/app/pull/${n}`, repo: 'acme/app', number: n, title: `Title ${n}`, action: 'review', reason: '', minutes: 1, collection: 'Core', group,
  detail: { subject: `Subject ${n}` },
});
const URL1 = 'https://github.com/acme/app/pull/1';
const idle: PaneState = { url: '', title: '', loading: false, canBack: false, canForward: false };
const cview = (o: Partial<ChatView> = {}): ChatView => ({ chatId: 'c1', kind: 'pr', title: 'acme/app#1', prNumber: 1, repo: 'acme/app', state: 'idle', presence: 'available', messages: [], queued: [], plan: false, commands: [], spawned: [], canDesktop: true, ...o });

function rig(saved: PageState = {}) {
  let push: (e: PaneEvent) => void = () => undefined;
  const chat = {
    open: vi.fn(async () => cview()), openReactor: vi.fn(async (c?: unknown) => cview({ kind: 'reactor', title: 'Tori', chatId: 'rx', ...(c ? { context: c } : {}) } as never)),
    attach: vi.fn(), desktop: vi.fn(), send: vi.fn(async () => undefined), interrupt: vi.fn(), reset: vi.fn(), settings: vi.fn(), close: vi.fn(), stream: vi.fn(() => () => undefined),
  } as unknown as ChatHost;
  const h = {
    queue: vi.fn(async () => list([mk(1), mk(2)])), subscribe: vi.fn(() => () => undefined), act: vi.fn(async () => undefined), open: vi.fn(),
    state: vi.fn(async (next?: PageState) => (next ? next : saved)),
    pane: { command: vi.fn(), onState: vi.fn((fn: (e: PaneEvent) => void) => { push = fn; return () => undefined; }) },
    chat,
  } as unknown as QueueHost;
  return { h, chat, push: (e: PaneEvent) => act(() => push(e)) };
}
import { railChat } from './a11y';
const wide = (w: number) => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: w }); fireEvent(window, new Event('resize')); };
beforeEach(() => { localStorage.clear(); wide(1440); });
afterEach(cleanup);

// @req FR:reactor/chat/tori.context.nav
describe('the page opens Tori with the PR of the pane', () => {
  it('attaches the open pane PR when Chat in the rail opens Tori, and none when the pane is closed', async () => {
    const user = userEvent.setup();
    const r = rig();
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await user.click(railChat());
    await waitFor(() => expect(r.chat.openReactor).toHaveBeenCalled());
    expect((r.chat.openReactor as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toBeUndefined();
    await user.click(railChat());
    await user.click(within(screen.getByRole('link', { name: '1' }).closest('li') as HTMLElement).getByRole('link', { name: '1' }));
    await r.push({ type: 'state', state: { ...idle, url: URL1 } });
    expect(document.querySelector('li[data-active]')).not.toBeNull();
    await user.click(railChat());
    await waitFor(() => expect(r.chat.openReactor).toHaveBeenLastCalledWith({ repo: 'acme/app', number: 1 }));
    expect(await screen.findByText('Context')).toBeInTheDocument();
  });
  // @req FR:reactor/chat/tori.context.slash
  it('opens Tori on the PR of the pane chat when the owner runs /tori there', async () => {
    const user = userEvent.setup();
    const r = rig();
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await user.click(within(screen.getByRole('link', { name: '1' }).closest('li') as HTMLElement).getByRole('link', { name: '1' }));
    await r.push({ type: 'state', state: { ...idle, url: URL1 } });
    await user.click(await screen.findByRole('tab', { name: 'Chat' }));
    const box = await screen.findByRole('textbox');
    await user.type(box, '/tori');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(r.chat.openReactor).toHaveBeenCalledWith({ repo: 'acme/app', number: 1, chatId: 'c1' }));
    expect(await screen.findByTestId('tori-panel')).toBeInTheDocument();
  });
  // @req FR:reactor/chat/tori.dismiss
  it('keeps Tori open when another flyout opens on top of her', async () => {
    const user = userEvent.setup();
    const r = rig();
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await user.click(document.querySelector<HTMLElement>('[data-chat-toggle]')!);
    expect(await screen.findByTestId('tori-panel')).toBeInTheDocument();
    await user.click(document.querySelector<HTMLElement>('.rx-bell, .rx-capb')!);
    expect(screen.getByTestId('tori-panel')).toBeInTheDocument();
    // A press on the page itself still closes her.
    await user.click(document.querySelector('main')!);
    await waitFor(() => expect(screen.queryByTestId('tori-panel')).toBeNull());
  });
});
