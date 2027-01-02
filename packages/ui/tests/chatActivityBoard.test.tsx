import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueuePage } from '../src';
import type { ActivityEvent, ChatHost, ChatView } from '../src/chat';
import { mk, NOW, ready, rig } from './rig';
import { drive, view } from './driverRig';
import { rowOf } from './queueRig';

afterEach(() => { cleanup(); vi.useRealTimers(); window.history.replaceState({}, '', '/'); });
const cview = (): ChatView => ({ chatId: 'c1', kind: 'pr', title: 'acme/app#1', prNumber: 1, repo: 'acme/app', state: 'idle', presence: 'offline', messages: [], queued: [], plan: false, commands: [], spawned: [], canDesktop: false } as ChatView);
const ev = (state: ActivityEvent['state'], summary: string): ActivityEvent => ({ id: 'req:1', ts: new Date(Date.now() + 100).toISOString(), updated: new Date().toISOString(), kind: 'sweep', text: summary, summary, state, actor: 'reactor', key: 'acme/app#1' });

/** @req FR:reactor/chat/read.activity.live */
describe('an action taken while the chat of its PR is open', () => {
  it('shows a Requested row at once from the PR menu, and follows the host through its states', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    window.history.replaceState({}, '', '/?chat=acme%2Fapp%231');
    let feed: ActivityEvent[] = [];
    const chat = { open: vi.fn(async () => cview()), openReactor: vi.fn(), attach: vi.fn(), desktop: vi.fn(), send: vi.fn(), interrupt: vi.fn(), reset: vi.fn(), settings: vi.fn(), close: vi.fn(), stream: vi.fn(() => () => undefined), activity: vi.fn(async () => feed) } as unknown as ChatHost;
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    const d = drive(view());
    const r = rig([mk(1, 'approval', {}, {})], {}, {}, { ...d.host, chat, setAction: vi.fn(async () => undefined), post: vi.fn(async () => ({})), actions: vi.fn(async () => ({ actions: [], comments: [] })) } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    const panel = await screen.findByTestId('tori-panel');
    await within(panel).findByRole('feed');
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Action' }));
    await user.click(screen.getByRole('menuitem', { name: /^Sweep/ }));
    expect(await within(panel).findByText('Sweep requested')).toBeInTheDocument();
    for (const [state, summary, chip] of [['queued', 'Sweep queued', 'Queued'], ['started', 'Sweep running', 'Running'], ['done', 'Sweep done', 'Done']] as const) {
      feed = [ev(state, summary)];
      await vi.advanceTimersByTimeAsync(1100);
      expect(await within(panel).findByText(chip)).toBeInTheDocument();
      expect(within(panel).getAllByRole('article')).toHaveLength(1);
    }
  });
});
