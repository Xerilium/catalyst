import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatPanel, type ChatTarget } from '../src/ChatPanel';
import { commandsOf, slashMatches } from '../src/slash';
import { toriPr } from '../src/toriContext';
import type { DriverView } from '../src/capacity';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import type { ChatHost, ChatView, ToriContext } from '../src/chat';
import './setup';

afterEach(cleanup);
const view = (o: Partial<ChatView> = {}): ChatView => ({ chatId: 'c1', kind: 'pr', title: 'acme/app#7', prNumber: 7, repo: 'acme/app', state: 'idle', presence: 'available', messages: [], queued: [], plan: false, commands: [], spawned: [], canDesktop: true, ...o });
const CTX: ToriContext = { repo: 'acme/app', number: 7, chatId: 'c1' };

function mount(first: ChatView, target: ChatTarget, extra: Partial<ChatHost> = {}, props: Partial<Parameters<typeof ChatPanel>[0]> = {}) {
  const host = {
    open: vi.fn(async () => first), openReactor: vi.fn(async () => first), attach: vi.fn(), desktop: vi.fn(), send: vi.fn(async () => undefined), interrupt: vi.fn(), reset: vi.fn(), settings: vi.fn(),
    close: vi.fn(), signIn: vi.fn(), stream: vi.fn(() => () => undefined), context: vi.fn(async () => undefined), ...extra,
  } as unknown as ChatHost;
  render(<ChatPanel host={host} target={target} title="Tori" open={() => undefined} onClose={() => undefined} onMonitoring={() => undefined} {...props} />);
  return host;
}

describe('Tori context', () => {
  /** @req FR:reactor/chat/tori.context */
  it('opens Tori with the context and shows the chip above the composer', async () => {
    const host = mount(view({ kind: 'reactor', chatId: 'rx', title: 'Tori', repo: '', context: { repo: 'acme/app', number: 7 } }), { kind: 'reactor', context: CTX });
    expect(await screen.findByText('Context')).toBeInTheDocument();
    expect(host.openReactor).toHaveBeenCalledWith(CTX);
    const chip = screen.getByTestId('tori-context');
    expect(chip.textContent).toBe('Contextapp 7');
    expect(chip.compareDocumentPosition(screen.getByTestId('tori-prompts')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(chip.compareDocumentPosition(screen.getByRole('textbox')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  /** @req FR:reactor/chat/tori.context.remove */
  it('detaches the context when the chip is removed, and the prompts go with it', async () => {
    const user = userEvent.setup();
    const host = mount(view({ kind: 'reactor', chatId: 'rx', title: 'Tori', repo: '', context: { repo: 'acme/app', number: 7 } }), { kind: 'reactor', context: CTX });
    await screen.findByText('Context');
    await user.click(screen.getByRole('button', { name: 'Stop helping with this PR' }));
    expect(host.context).toHaveBeenCalledWith('rx', null);
    await waitFor(() => expect(screen.queryByTestId('tori-context')).toBeNull());
    expect(screen.queryByRole('button', { name: 'Summarize this' })).toBeNull();
  });
  /** @req FR:reactor/chat/tori.context.prompts */
  it('offers the prompts of the PR and sends one on a click', async () => {
    const user = userEvent.setup();
    const host = mount(view({ kind: 'reactor', chatId: 'rx', title: 'Tori', repo: '', context: { repo: 'acme/app', number: 7 } }), { kind: 'reactor', context: CTX }, {}, { aboutPr: () => ({ title: 'Add a thing', state: 'Checks failed', tone: 'critical', prompts: ['Why is CI failing?', 'Fix it'] }) });
    await screen.findByText('Context');
    expect(screen.getByTestId('tori-context').textContent).toBe('Contextapp 7');
    const names = within(screen.getByTestId('tori-prompts')).getAllByRole('button').map((b) => b.textContent);
    expect(names).toEqual(['Why is CI failing?', 'Fix it']);
    await user.click(screen.getByRole('button', { name: 'Fix it' }));
    expect(host.send).toHaveBeenCalledWith('rx', expect.objectContaining({ text: 'Fix it' }));
  });
  /** @req FR:reactor/chat/tori.context */
  it.each(['hover', 'keyboard focus'])('shows a card with the PR title and state on %s', async (how) => {
    const user = userEvent.setup();
    mount(view({ kind: 'reactor', chatId: 'rx', title: 'Tori', repo: '', context: { repo: 'acme/app', number: 7 } }), { kind: 'reactor', context: CTX }, {}, { aboutPr: () => ({ title: 'Add a thing', state: 'Checks failed', prompts: ['Fix it'] }) });
    const name = await screen.findByText('app 7');
    if (how === 'hover') await user.hover(name);
    else fireEvent.focus(name.closest('[tabindex="0"]')!);
    const card = await screen.findByRole('tooltip');
    expect(card.textContent).toBe('Add a thingChecks failed');
  });
  /** @req FR:reactor/chat/tori.context.prompts */
  const NOW = Date.parse('2026-01-01T12:00:00Z');
  const row = (o: Partial<QueueRow> = {}, detail: object = {}) => ({ repo: 'acme/app', number: 7, title: 'Add a thing', action: 'sweep', group: 'pending', ...o, detail: { subject: 'x', ...detail } }) as unknown as QueueRow;
  const dv = (o: object = {}) => ({ ...o }) as unknown as DriverView;
  const queue = (items: object[] = [], finished: object[] = []) => ({ queue: { items, finished, sweepActive: [] } });
  const ran = (outcome: string, at: string) => ({ key: 'acme/app#7', kind: 'sweep', outcome, at });
  const on = (kind: string) => dv(queue([{ key: 'acme/app#7', kind, state: 'running' }]));
  it.each<[string, QueueRow, DriverView, string[]]>([
    ['a decision that waits', row({ group: 'decision' }, { ci: 'failing' }), dv(), ['What do you need from me?', 'Has this been answered already?']],
    ['a review run', row({}, { ci: 'failing' }), on('review'), ['What has it found so far?', 'Is it on track?']],
    ['an update run', row(), on('update-status'), ['What is it changing?', 'Is it on track?']],
    ['a sweep run', row(), on('sweep'), ['What is it changing?', 'Is it on track?']],
    ['a PR loop run', row(), on('loop'), ['Which round is it on?', 'Is it on track?']],
    ['CI alone', row({}, { ci: 'pending', held: 'x' }), dv(), ['What is CI checking?', 'Is it on track?']],
    ['a failed check', row({}, { ci: 'failing', stalled: 'x' }), dv(), ['Why is CI failing?', 'Fix it']],
    ['a conflict', row({}, { blockers: { conflict: true } }), dv(), ['What conflicts?', 'Fix it']],
    ['a parked PR', row(), dv({ parked: [{ key: 'acme/app#7' }] }), ['Why is this stuck?', 'Fix it']],
    ['a PR no run acts on', row({}, { held: 'x' }), dv(), ['Why is this stuck?', 'Fix it']],
    ['a failed run', row(), dv(queue([], [ran('failed', '2026-01-01T09:00:00Z')])), ['Why is this stuck?', 'Fix it']],
    ['a review asked of the owner', row({ group: 'review', action: 'review' }), dv(), ['What should I look at first?', 'What are the risks?']],
    ['a PR that waits on others', row({ action: 'wait' }, { waitingReview: 'sam' }), dv(), ['Who is it waiting on?']],
    ['any other PR', row(), dv(), ["What's next for this?", 'Summarize this']],
    ['a run that ended in the last hour', row(), dv(queue([], [ran('done', '2026-01-01T11:30:00Z')])), ["What's next for this?", 'Summarize this', 'What did the agent just do?']],
  ])('picks the prompts for %s', (_n, r, v, want) => {
    expect(toriPr(r, v, { repo: 'acme/app', number: 7 }, NOW).prompts).toEqual(want);
  });
  /** @req FR:reactor/chat/tori.context */
  it('shows no chip and no prompts for Tori without a context', async () => {
    mount(view({ kind: 'reactor', chatId: 'rx', title: 'Tori', repo: '' }), { kind: 'reactor' });
    await screen.findByRole('textbox');
    expect(screen.queryByTestId('tori-context')).toBeNull();
    expect(screen.queryByTestId('tori-prompts')).toBeNull();
  });
  /** @req FR:reactor/chat/tori.context.slash @req FR:reactor/chat/tori.context.readonly */
  it('opens Tori with the PR from /tori and sends nothing to the agent', async () => {
    const user = userEvent.setup();
    const onTori = vi.fn();
    const host = mount(view({ commands: ['catalyst:fix'] }), { kind: 'pr', repo: 'acme/app', prNumber: 7 }, {}, { onTori });
    const box = await screen.findByRole('textbox');
    await user.type(box, '/');
    const opts = within(await screen.findByRole('listbox')).getAllByRole('option').map((o) => o.textContent ?? '');
    expect(opts[0]).toMatch(/^\/catalyst:fix/);
    expect(opts[1]).toMatch(/^\/tori/);
    await user.clear(box);
    await user.type(box, '/tori');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(onTori).toHaveBeenCalledWith({ repo: 'acme/app', number: 7, chatId: 'c1' }));
    expect(host.send).not.toHaveBeenCalled();
  });
  /** @req FR:reactor/chat/tori.context.slash */
  it('lists /tori first among the commands of Reactor, only in a PR agent chat', () => {
    const pr = commandsOf(['review'], false, true).map((c) => c.name);
    expect(pr.indexOf('tori')).toBe(0);
    expect(slashMatches('/to', commandsOf([], false, true)).map((c) => c.name)).toEqual(['tori']);
    expect(commandsOf([], false, false).some((c) => c.name === 'tori')).toBe(false);
    expect(commandsOf([], true, false).some((c) => c.name === 'tori')).toBe(false);
  });
});
