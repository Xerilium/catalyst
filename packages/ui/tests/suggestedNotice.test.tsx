import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Followup } from '@xerilium/catalyst-queue/followups';
import type { QuestionSet } from '@xerilium/catalyst-queue/question';
import type { DriverView } from '../src';
import { mk, rig, show } from './rig';

const q: QuestionSet = { version: 1, id: 's1', summary: 's', state: 'open', questions: [{ id: 'q1', header: 'H', question: 'Which way?', options: [{ label: 'One', recommended: true }, { label: 'Two' }] }] } as never;
const fu = (id: string, title: string): Followup => ({ id, repo: 'acme/app', kind: 'pr', title, brief: 'Do it.', sources: [{ pr: 'acme/app#1', origin: 'report' }], state: 'waiting', at: '2026-12-17T10:00:00.000Z' } as Followup);
const view = (n: number): DriverView => ({
  enabled: true, state: 'running', capacity: { binding: 'sessions', meters: [{ kind: 'sessions', used: 0, limit: 3 }] },
  notices: n ? [{ id: 'followups', at: '2026-12-17T10:00:00.000Z', kind: 'info', text: `${n} suggested ${n === 1 ? 'task' : 'tasks'} from AI`, action: { label: 'Review in Focus', open: 'focus-suggested' }, action2: { label: 'Open list', open: 'suggested-list' } }] : [],
} as never);
const go = async (items: Followup[], v: DriverView) => {
  const user = userEvent.setup();
  const host = { driver: vi.fn(async () => structuredClone(v)), runs: vi.fn(async () => []), onRuns: vi.fn(() => () => undefined), followups: vi.fn(async () => items), followupAct: vi.fn(async () => undefined) };
  const r = await show(rig([mk(2, 'decision', { ask: 'Pick', tag: 'Decide', question: q }, { action: 'decide' })], { open: { decision: true } } as never, {}, host as never));
  await user.click(await screen.findByRole('button', { name: /^Notifications/ }));
  return { user, list: await screen.findByRole('dialog', { name: 'Notifications' }), ...r };
};
afterEach(() => { vi.useRealTimers(); });

// @req FR:reactor/followups/list.notice
describe('the suggested tasks notice', () => {
  it('is one info notice with a count, no emoji, a neutral icon, and two actions', async () => {
    const { list } = await go([fu('aaaaaaaaaaaa', 'One'), fu('bbbbbbbbbbbb', 'Two')], view(2));
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveAttribute('data-kind', 'info');
    expect(items[0]).toHaveAttribute('data-tone', 'info');
    expect(items[0]).toHaveTextContent('2 suggested tasks from AI');
    expect(items[0]!.textContent).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(within(items[0]!).getByRole('button', { name: 'Review in Focus' })).toBeInTheDocument();
    expect(within(items[0]!).getByRole('button', { name: 'Open list' })).toBeInTheDocument();
  });
  // @req FR:reactor/followups/list.notice.focus
  it('opens Focus on the suggested tasks alone from Review in Focus', async () => {
    const { user, list } = await go([fu('aaaaaaaaaaaa', 'Fix the cache'), fu('bbbbbbbbbbbb', 'Add a retry')], view(2));
    await user.click(within(list).getByRole('button', { name: 'Review in Focus' }));
    const card = await screen.findByRole('article');
    expect(card).toHaveTextContent(/Fix the cache|Add a retry/);
    expect(screen.getByTestId('focus-progress')).toHaveTextContent(/1 of 2/);
  });
  // @req FR:reactor/followups/list.notice.list
  it('opens the Suggested tasks sub-group of Needs decision from Open list', async () => {
    const { user, list } = await go([fu('aaaaaaaaaaaa', 'Fix the cache')], view(1));
    await user.click(within(list).getByRole('button', { name: 'Open list' }));
    await waitFor(() => expect(document.querySelector('[data-group-id="decision-followups"]')).not.toBeNull());
    const sub = document.querySelector('[data-group-id="decision-followups"]') as HTMLElement;
    expect(within(sub).getByText('Fix the cache')).toBeInTheDocument();
    expect(screen.queryByRole('article')).toBeNull();
  });
  it('leaves the tray when no suggested task waits', async () => {
    const { list } = await go([], view(0));
    expect(within(list).queryByText(/suggested task/)).toBeNull();
  });
});

const decisionsView = (n: number): DriverView => ({
  enabled: true, state: 'running', capacity: { binding: 'sessions', meters: [{ kind: 'sessions', used: 0, limit: 3 }] },
  notices: n ? [{ id: 'decisions', at: '2026-12-17T10:00:00.000Z', kind: 'info', text: n === 1 ? '1 decision waits for you.' : `${n} decisions wait for you.`, action: { label: 'Review decisions', open: 'focus-decisions' } }] : [],
} as never);

// @req FR:reactor/sweep-driver/decision.notice
describe('the decisions notice', () => {
  it('starts Focus on the open decisions from Review decisions, and leaves with the last one', async () => {
    const { user, list } = await go([], decisionsView(1));
    const item = within(list).getAllByRole('listitem')[0]!;
    expect(item).toHaveTextContent('1 decision waits for you.');
    await user.click(within(item).getByRole('button', { name: 'Review decisions' }));
    expect(await screen.findByRole('article')).toBeInTheDocument();
    expect(screen.getByTestId('focus-progress')).toHaveTextContent('1 question');
  });
  it('leaves the tray when no decision waits', async () => {
    const { list } = await go([], decisionsView(0));
    expect(within(list).queryByText(/decisions? wait/)).toBeNull();
  });
});
