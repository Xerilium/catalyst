import { act, cleanup, render, screen, within } from '@testing-library/react';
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
function mount(v: ChatView, activity?: { retry: (e: ActivityEvent) => void; startAnyway: () => void; log?: () => void; focus?: { kind: string; n: number } }) {
  const host = { open: vi.fn(async () => v), openReactor: vi.fn(async () => v), attach: vi.fn(), desktop: vi.fn(), send: vi.fn(), interrupt: vi.fn(), reset: vi.fn(), settings: vi.fn(), close: vi.fn(), signIn: vi.fn(), stream: vi.fn(() => () => undefined) } as never;
  render(<ChatPanel host={host} target={{ kind: 'pr', repo: 'acme/app', prNumber: 7 }} title="App 7" open={() => undefined} onClose={() => undefined} onMonitoring={() => undefined} {...(activity ? { activity } : {})} />);
}

/** @req FR:reactor/chat/read.activity */
describe('the activity of a PR in its chat', () => {
  it('leaves out pin and the note that the thread already shows, and keeps refresh', () => {
    const shown = visibleActivity([ev('hist:1:pin', { kind: 'pin' }), ev('hist:2:refresh', { kind: 'refresh' }), ev('note:5', { kind: 'note', state: 'saved' }), ev('req:1')], new Set(['note:5']));
    expect(shown.map((e) => e.id)).toEqual(['hist:2:refresh', 'req:1']);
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
    expect(within(row as HTMLElement).queryByText(/gh is down/)).toBeNull();
    await user.click(within(row as HTMLElement).getByText('Details'));
    expect(within(row as HTMLElement).getByText(/gh is down/)).toBeInTheDocument();
    await user.click(within(row as HTMLElement).getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledWith(expect.objectContaining({ id: 'req:1' }));
  });
  it('opens the host trail of a request with timestamps, the reason, and Open log, and says Stopped before it reported a reason when the host has none', async () => {
    const user = userEvent.setup();
    const log = vi.fn();
    mount(view({ activity: [ev('req:1', { state: 'cancelled', trail: [{ at: at(0), state: 'requested' }, { at: at(60), state: 'cancelled', reason: 'Cancelled by the owner' }] } as never), ev('req:2', { state: 'cancelled', ts: at(120), updated: at(130), noReason: true } as never)] }), { retry: vi.fn(), startAnyway: vi.fn(), log });
    const rows = [...(await screen.findByRole('feed')).querySelectorAll('article')] as HTMLElement[];
    await user.click(within(rows[0]!).getByText('Details'));
    expect(within(rows[0]!).getAllByRole('listitem').map((x) => x.textContent)).toEqual([expect.stringMatching(/Requested/), expect.stringMatching(/Cancelled by the owner/)]);
    await user.click(within(rows[0]!).getByRole('button', { name: 'Open log' }));
    expect(log).toHaveBeenCalled();
    await user.click(within(rows[1]!).getByText('Details'));
    expect(within(rows[1]!).getByText(/Stopped before it reported a reason/)).toBeInTheDocument();
    expect(within(rows[1]!).getByText(/Cancelled/, { selector: 'li' })).toBeInTheDocument();
  });
  it('opens the row a Details link of the bell points at, and scrolls to it', async () => {
    mount(view({ activity: [ev('req:1', { state: 'failed', reason: 'gh is down' }), ev('req:9', { kind: 'review', ts: at(90), state: 'failed', reason: 'no token' })] }), { retry: vi.fn(), startAnyway: vi.fn(), focus: { kind: 'sweep', n: 1 } });
    expect(await screen.findByText(/gh is down/)).toBeInTheDocument();
    expect(screen.queryByText(/no token/)).toBeNull();
  });
  it('shows the summary of the host, never the PR alias, with the reason inline, and the row opens its detail whatever its state', async () => {
    const user = userEvent.setup();
    mount(view({ activity: [ev('req:1', { state: 'cancelled', text: 'Sweep cancelled on app #7', summary: 'Cancelled: Stopped by you', detail: { trigger: 'Run now', asked: '/review app 7', by: 'owner', queuedAt: at(0), startedAt: at(5), endedAt: at(65), durationMs: 60000, outcome: 'Stopped before the report', runId: 'r-42' } } as never), ev('run:2', { state: 'done', ts: at(100), updated: at(160), summary: 'Sweep done', detail: { trigger: 'Autopilot', runId: 'r-43' } } as never)] }));
    const rows = [...(await screen.findByRole('feed')).querySelectorAll('article')] as HTMLElement[];
    expect(rows[0]).toHaveTextContent('Cancelled: Stopped by you');
    expect(rows[0]).not.toHaveTextContent(/app #7/);
    await user.click(within(rows[0]!).getByRole('button', { name: 'Details' }));
    const d = rows[0]!.querySelector('dl')!;
    const get = (k: string) => [...d.querySelectorAll('dt')].find((x) => x.textContent === k)?.nextElementSibling?.textContent;
    expect(get('Trigger')).toBe('Run now');
    expect(get('Asked')).toBe('/review app 7');
    expect(get('Duration')).toBe('1m 0s');
    expect(get('Run id')).toBe('r-42');
    expect(get('Ended')).toBeTruthy();
    expect(get('Result')).toBe('Stopped before the report');
    // A finished row opens too.
    await user.click(within(rows[1]!).getByRole('button', { name: 'Details' }));
    expect(rows[1]!.querySelector('dl')).toHaveTextContent('r-43');
  });
  it('says Stopped before it reported a reason only when the host flags it, and never names an empty action', async () => {
    const user = userEvent.setup();
    mount(view({ activity: [ev('req:1', { state: 'failed', summary: 'Sweep failed' }), ev('req:2', { state: 'failed', ts: at(60), summary: 'Sweep failed', noReason: true } as never)] }));
    const rows = [...(await screen.findByRole('feed')).querySelectorAll('article')] as HTMLElement[];
    await user.click(within(rows[0]!).getByRole('button', { name: 'Details' }));
    expect(rows[0]).not.toHaveTextContent(/Stopped before it reported a reason/);
    await user.click(within(rows[1]!).getByRole('button', { name: 'Details' }));
    expect(rows[1]).toHaveTextContent(/Stopped before it reported a reason/);
    expect(rows[0]).not.toHaveTextContent(/^Action$/);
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

/** @req FR:reactor/chat/read.activity.live */
describe('the activity of the open chat stays live', () => {
  const mountLive = (feed: () => ActivityEvent[], activity: { retry: () => void; startAnyway: () => void; pending?: ActivityEvent[]; version?: number } = { retry: vi.fn(), startAnyway: vi.fn() }) => {
    const v = view();
    const host = { open: vi.fn(async () => v), openReactor: vi.fn(), attach: vi.fn(), desktop: vi.fn(), send: vi.fn(), interrupt: vi.fn(), reset: vi.fn(), settings: vi.fn(), close: vi.fn(), signIn: vi.fn(), stream: vi.fn(() => () => undefined), activity: vi.fn(async () => feed()) } as never;
    const ui = (a: typeof activity) => <ChatPanel host={host} target={{ kind: 'pr', repo: 'acme/app', prNumber: 7 }} title="App 7" open={() => undefined} onClose={() => undefined} activity={a as never} />;
    const r = render(ui(activity));
    return { host: host as unknown as { activity: ReturnType<typeof vi.fn> }, rerender: (a: typeof activity) => r.rerender(ui(a)) };
  };
  afterEach(() => { vi.useRealTimers(); });

  it('reads the feed again every second and updates a row through its states in place', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let state: ActivityEvent['state'] = 'requested';
    const { host } = mountLive(() => [ev('req:1', { state, summary: 'Sweep' })]);
    expect(await screen.findByText('Requested')).toBeInTheDocument();
    for (const [next, chip] of [['queued', 'Queued'], ['started', 'Running'], ['done', 'Done']] as const) {
      state = next;
      await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
      expect(await screen.findByText(chip)).toBeInTheDocument();
      expect(screen.getAllByRole('article')).toHaveLength(1);
    }
    expect(host.activity).toHaveBeenCalled();
  });
  it('shows a row at once for an action the owner took, and the host row of the same action replaces it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let feed: ActivityEvent[] = [];
    const pending = [ev('opt:acme/app#7:sweep', { ts: new Date().toISOString(), state: 'requested', summary: 'Sweep requested' })];
    const { rerender } = mountLive(() => feed);
    await screen.findByRole('feed');
    rerender({ retry: vi.fn(), startAnyway: vi.fn(), pending, version: 1 });
    expect(await screen.findByText('Sweep requested')).toBeInTheDocument();
    feed = [ev('req:9', { ts: new Date(Date.now() + 200).toISOString(), state: 'queued', summary: 'Sweep queued' })];
    await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
    expect(await screen.findByText('Sweep queued')).toBeInTheDocument();
    expect(screen.queryByText('Sweep requested')).toBeNull();
    expect(screen.getAllByRole('article')).toHaveLength(1);
  });
  it('reads the feed at once when an action is taken, with no wait for the next second', async () => {
    const { host, rerender } = mountLive(() => []);
    await screen.findByRole('feed');
    const before = host.activity.mock.calls.length;
    rerender({ retry: vi.fn(), startAnyway: vi.fn(), version: 1 });
    await vi.waitFor(() => expect(host.activity.mock.calls.length).toBeGreaterThan(before));
  });
  it('shows no row of another PR', async () => {
    mountLive(() => [ev('req:1', { key: 'acme/app#8', summary: 'Other' }), ev('req:2', { summary: 'Mine' })]);
    expect(await screen.findByText('Mine')).toBeInTheDocument();
    expect(screen.queryByText('Other')).toBeNull();
  });
});

/** @req FR:reactor/chat/read.activity.live */
describe('the activity event of the chat stream', () => {
  it('replaces the feed at once with the events of the host, with no poll', async () => {
    let send: (e: unknown) => void = () => undefined;
    const v = view({ activity: [ev('req:1', { state: 'queued', summary: 'Sweep queued' })] });
    const host = { open: vi.fn(async () => v), openReactor: vi.fn(), attach: vi.fn(), desktop: vi.fn(), send: vi.fn(), interrupt: vi.fn(), reset: vi.fn(), settings: vi.fn(), close: vi.fn(), signIn: vi.fn(), stream: vi.fn((_id: string, fn: (e: unknown) => void) => { send = fn; return () => undefined; }) } as never;
    render(<ChatPanel host={host} target={{ kind: 'pr', repo: 'acme/app', prNumber: 7 }} title="App 7" open={() => undefined} onClose={() => undefined} />);
    expect(await screen.findByText('Queued')).toBeInTheDocument();
    act(() => send({ type: 'activity', chatId: 'c1', key: 'acme/app#7', version: '2', events: [ev('req:1', { state: 'done', summary: 'Sweep done' })] }));
    expect(await screen.findByText('Done')).toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(1);
  });
});

/** @req FR:reactor/chat/activity.place */
describe('where the work ran', () => {
  it('shows a cloud run as a separator line with its session, and the move back above the local row', async () => {
    mount(view({ activity: [ev('run:c', { separator: true, state: 'failed', summary: 'Cloud run stopped', detail: { url: 'https://claude.ai/code/session_1' }, ts: at(0) }), ev('run:l', { before: 'Continued on this Mac', state: 'done', summary: 'Run finished', ts: at(10) })] }));
    const feed = await screen.findByRole('feed');
    const sep = [...feed.querySelectorAll('.rx-actsep')];
    expect(sep.map((x) => x.textContent)).toEqual([expect.stringContaining('Cloud run stopped'), 'Continued on this Mac']);
    expect(within(sep[0] as HTMLElement).getByRole('button', { name: 'Open session' })).toBeTruthy();
    expect(sep[0]!.querySelector('.rx-actchip, .rx-acticon')).toBeNull();
  });
});
