import { readFileSync } from 'node:fs';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Followup } from '@xerilium/catalyst-queue/followups';
import type { PageState } from '@xerilium/catalyst-queue/schema';
import { mk, rig, show } from './rig';

const q = { version: 1, id: 's1', summary: 's', state: 'open', questions: [{ id: 'q1', header: 'H', question: 'Which way?', options: [{ label: 'One' }, { label: 'Two' }] }] } as never;
const fu = (id: string, title: string): Followup => ({ id, repo: 'acme/app', kind: 'pr', title, brief: 'Do it.', sources: [{ pr: 'acme/app#1', origin: 'report' }], state: 'waiting', at: '2026-12-17T10:00:00.000Z' } as Followup);
const decide = (n: number, detail: Record<string, unknown> = {}) => mk(n, 'decision', { ask: 'Pick', tag: 'Decide', question: q, ...detail }, { action: 'decide' });
const ROWS = [decide(2), decide(3, { autopilot: true }), mk(4, 'pinned', { ask: 'Pick', question: q, pinned: true, pinnedFrom: 'decision' }, { action: 'decide' }), mk(5, 'snoozed', { question: q }), mk(6, 'approval', {}, { action: 'approve' })];
const ITEMS = [fu('aaaaaaaaaaaa', 'Fix the cache'), fu('bbbbbbbbbbbb', 'Add a retry')];
/** A saved view that hides every item: another repo and milestone, the Pinned view, closed groups, and a quick walkthrough. */
const NARROW: PageState = { repos: ['acme/other'], milestones: ['v9'], pinnedOnly: true, act: true, open: { decision: false, 'decision-followups': false }, openV: 2, focus: { on: false, mode: 'quick', current: 'acme/app#6', skipped: ['acme/app#2'], snoozed: [], done: ['acme/app#3'], pinned: [], usedMin: 0, startedAt: '2026-12-13T11:00:00.000Z', spentMs: 0, savedAt: '2026-12-13T11:00:00.000Z' } as never };

/** The host words a count that is wrong on purpose; the page says the count of what it shows. */
const notices = [
  { id: 'decisions', at: '2026-12-17T10:00:00.000Z', kind: 'info', text: '34 decisions wait for you.', action: { label: 'Review decisions', open: 'focus-decisions' } },
  { id: 'followups', at: '2026-12-17T10:00:00.000Z', kind: 'info', text: '100 suggested tasks from AI', action: { label: 'Review in Focus', open: 'focus-suggested' }, action2: { label: 'Open list', open: 'suggested-list' } },
];
const go = async () => {
  const user = userEvent.setup();
  const host = { driver: vi.fn(async () => ({ enabled: true, state: 'running', capacity: { binding: 'sessions', meters: [{ kind: 'sessions', used: 0, limit: 3 }] }, notices: structuredClone(notices) })), runs: vi.fn(async () => []), onRuns: vi.fn(() => () => undefined), followups: vi.fn(async () => ITEMS), followupAct: vi.fn(async () => undefined) };
  const r = await show(rig(ROWS, structuredClone(NARROW), {}, host as never));
  const open = async (label: string) => {
    await user.click(await screen.findByRole('button', { name: /^Notifications/ }));
    const list = await screen.findByRole('dialog', { name: 'Notifications' });
    await within(list).findByText(/3 decisions wait for you\./);
    expect(within(list).getByText(/2 suggested tasks from AI/)).toBeInTheDocument();
    await user.click(within(list).getByRole('button', { name: label }));
  };
  return { user, open, ...r };
};

// @req FR:reactor/board-page/notify.scope
// @req FR:reactor/board-page/notify.scope.count
// @req FR:reactor/board-page/notify.scope.kept
// @req FR:reactor/board-page/notify.scope.back
describe('a counted link of a notice under a narrowed saved view', () => {
  it.each([
    ['Review decisions', '3 decisions · all repos', '1 of 3'],
    ['Review in Focus', '2 suggested tasks · all repos', '1 of 2'],
  ])('%s walks exactly the counted items, and returns with no saved change', async (label, chip, progress) => {
    const { user, open, saves } = await go();
    await open(label);
    expect(await screen.findByTestId('scope-chip')).toHaveTextContent(chip);
    expect(screen.getByTestId('focus-progress')).toHaveTextContent(progress);
    await user.click(screen.getByTestId('scope-chip'));
    expect(screen.queryByTestId('scope-chip')).toBeNull();
    expect(screen.queryByTestId('focus-card')).toBeNull();
    expect(saves).toEqual([]);
  });
  it('Open list shows exactly the counted items, and Esc returns', async () => {
    const { user, open, saves } = await go();
    await open('Open list');
    expect(await screen.findByTestId('scope-chip')).toHaveTextContent('2 suggested tasks · all repos');
    const items = within(screen.getByTestId('scope-list'));
    expect(items.getByText('Fix the cache')).toBeInTheDocument();
    expect(items.getByText('Add a retry')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-testid=scope-list] .rx-fur')).toHaveLength(2);
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('scope-list')).toBeNull();
    expect(saves).toEqual([]);
  });
  it('covers every notice link that names a count', () => {
    // A new kind of link lands here: give it a scope above, or list it as a link with no count.
    const types = readFileSync('../../apps/reactor/src/host/driver/types.ts', 'utf8');
    const kinds = [...(/open: ('[^;]+?'); path\?: never/.exec(types)?.[1] ?? '').matchAll(/'([\w-]+)'/g)].map((m) => m[1]);
    expect(kinds.sort()).toEqual(['auto-setup', 'details', 'focus-decisions', 'focus-suggested', 'storage', 'suggested-list']);
  });
});
