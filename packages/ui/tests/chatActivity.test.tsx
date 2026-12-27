import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatPanel } from '../src/ChatPanel';
import { mergeActivity, visibleActivity } from '../src/chatActivity';
import type { ActivityEvent, ChatView } from '../src/chat';
import './setup';

afterEach(cleanup);
const view = (o: Partial<ChatView> = {}): ChatView => ({ chatId: 'c1', kind: 'pr', title: 'acme/app#7', prNumber: 7, repo: 'acme/app', state: 'idle', presence: 'offline', messages: [], queued: [], plan: false, commands: [], spawned: [], canDesktop: false, ...o } as ChatView);
const T0 = Date.parse('2026-03-01T10:00:00');
const ev = (id: string, o: Partial<ActivityEvent> = {}): ActivityEvent => ({ id, ts: new Date(T0).toISOString(), updated: new Date(T0).toISOString(), kind: 'sweep', text: 'Asking for a sweep of app #7.', state: 'requested', actor: 'reactor', key: 'acme/app#7', ...o });
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
function mount(v: ChatView, activity?: { retry: (e: ActivityEvent) => void; startAnyway: () => void }) {
  const host = { open: vi.fn(async () => v), openReactor: vi.fn(async () => v), attach: vi.fn(), desktop: vi.fn(), send: vi.fn(), interrupt: vi.fn(), reset: vi.fn(), settings: vi.fn(), close: vi.fn(), signIn: vi.fn(), stream: vi.fn(() => () => undefined) } as never;
  render(<ChatPanel host={host} target={{ kind: 'pr', repo: 'acme/app', prNumber: 7 }} title="App 7" open={() => undefined} onClose={() => undefined} onMonitoring={() => undefined} {...(activity ? { activity } : {})} />);
}

/** @req FR:reactor/chat/read.activity */
describe('the activity of a PR in its chat', () => {
  it('leaves out pin and refresh, and the note that the thread already shows', () => {
    const shown = visibleActivity([ev('hist:1:pin', { kind: 'pin' }), ev('hist:2:refresh', { kind: 'refresh' }), ev('note:5', { kind: 'note', state: 'saved' }), ev('req:1')], new Set(['note:5']));
    expect(shown.map((e) => e.id)).toEqual(['req:1']);
  });
  it('replaces a row with the same id, so a state updates in place, and orders by time', () => {
    const rows = mergeActivity([], [ev('req:1', { state: 'queued', ts: at(5) }), ev('run:1', { ts: at(1), state: 'started' }), ev('req:1', { state: 'done', ts: at(5) })]);
    expect(rows.map((r) => [r.id, r.state])).toEqual([['run:1', 'started'], ['req:1', 'done']]);
  });
  it('shows compact rows with a state chip, under one sender header for consecutive rows, with no live session', async () => {
    mount(view({ activity: [ev('req:1', { state: 'queued', ts: at(0) }), ev('run:1', { state: 'started', text: 'Sweep started on app #7.', ts: at(30) })] }));
    const feed = await screen.findByRole('feed');
    const rows = within(feed).getAllByRole('article');
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.querySelector('.rx-actchip')?.textContent)).toEqual(['Queued', 'Running']);
    expect(rows.filter((r) => r.querySelector('.rx-agentname, .rx-cardname'))).toHaveLength(1);
    expect(rows[0]!.querySelector('.rx-avslot')).not.toBeNull();
    expect(rows[0]!.querySelector('.rx-acticon')).not.toBeNull();
  });
  it('gives each actor its own header: Reactor, then Tori', async () => {
    mount(view({ activity: [ev('req:1', { ts: at(0) }), ev('dec:1', { actor: 'tori', kind: 'decision', text: 'Tori asked to look at app #7.', state: 'info', ts: at(10) })] }));
    const rows = within(await screen.findByRole('feed')).getAllByRole('article');
    expect(rows.map((r) => r.querySelector('.rx-agentname, .rx-cardname')?.textContent)).toEqual(['Reactor', 'Tori']);
  });
  it('lets a failed row open its reason and Retry the action', async () => {
    const retry = vi.fn();
    const user = userEvent.setup();
    mount(view({ activity: [ev('req:1', { state: 'failed', reason: 'gh is down' })] }), { retry, startAnyway: vi.fn() });
    const row = (await screen.findByRole('feed')).querySelector('article')!;
    expect(within(row as HTMLElement).queryByText('gh is down')).toBeNull();
    await user.click(within(row as HTMLElement).getByText('Details'));
    expect(within(row as HTMLElement).getByText('gh is down')).toBeInTheDocument();
    await user.click(within(row as HTMLElement).getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledWith(expect.objectContaining({ id: 'req:1' }));
  });
  it('shows the reason of a held row with Start anyway', async () => {
    const startAnyway = vi.fn();
    const user = userEvent.setup();
    mount(view({ activity: [ev('req:2', { state: 'held', reason: 'Waiting for memory: 91% used' })] }), { retry: vi.fn(), startAnyway });
    const row = (await screen.findByRole('feed')).querySelector('article')!;
    expect(within(row as HTMLElement).getByText('Waiting for memory: 91% used')).toBeInTheDocument();
    await user.click(within(row as HTMLElement).getByRole('button', { name: 'Start anyway' }));
    expect(startAnyway).toHaveBeenCalled();
  });
});
