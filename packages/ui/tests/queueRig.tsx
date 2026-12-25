import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import { ready } from './rig';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { LABEL_ACTION_KINDS, type GroupId, type PageState, type QueueList, type QueueRow, type ReadStep, type SavedActions } from '@xerilium/catalyst-queue/schema';
import { QueuePage, type QueueHost } from '../src';

// The golden queue of the PR library: its rows carry no group yet, so it serves the footer and state tests.
export const golden: QueueList = JSON.parse(readFileSync(join(__dirname, '..', '..', 'queue', 'tests', 'fixtures', 'boards', 'mixed.queue.json'), 'utf8'));
export const NOW = Date.parse(golden.at) + 12_000;

/** One row of a group, with the detail the group carries. */
export const mk = (n: number, group: GroupId, over: Partial<QueueRow> = {}, detail: Partial<NonNullable<QueueRow['detail']>> = {}): QueueRow => ({
  url: `https://github.com/acme/app/pull/${n}`, repo: 'acme/app', number: n, title: `Title ${n}`, action: 'review', reason: '', minutes: 1, collection: 'Core', group, labelActions: [...LABEL_ACTION_KINDS],
  detail: { subject: `Subject ${n}`, ...detail }, ...over,
});
export const list = (rows: QueueRow[], over: Partial<QueueList> = {}): QueueList => ({ ...golden, rows, pendingLive: [], stalled: 0, hidden: 0, ...over });
export const board = list([
  mk(1, 'approval', {}, { type: 'feat', feature: 'cli', lines: 14, agent: 'https://claude.ai/s/1', author: 'rpatel', why: 'AI review: approve.' }),
  mk(2, 'approval', { repo: 'acme/core' }, { type: 'fix', lines: 46, emoji: '🧊' }),
  mk(3, 'decision', {}, { ask: 'Choose store', context: 'Ctx text', problem: 'Prob text', proposal: 'Prop text', lines: 310 }),
  mk(4, 'live', {}, { server: 'http://localhost:3000', steps: ['Start it.', 'Tab through.'], lines: 72 }),
  mk(5, 'review', {}, { eta: 'Dec 6 14:30', blocker: 'AI review running.', milestone: { name: 'v1', dueOn: '2026-12-31' }, latest: true }),
  mk(6, 'autopilot', {}, { xeLines: 6, lines: 99 }),
  mk(7, 'waiting', {}, { autopilot: true, updatedAt: new Date(NOW - 9 * 3600_000).toISOString() }),
  mk(8, 'paused', { collection: 'Other', repo: 'acme/spec' }, { lines: 0 }),
]);

export function host(l: QueueList | Error = golden, over: Partial<QueueHost> = {}) {
  let change: (() => void) | undefined;
  const h = {
    queue: vi.fn(async () => { if (l instanceof Error) throw l; return l; }),
    subscribe: vi.fn((fn: () => void) => { change = fn; return () => { change = undefined; }; }),
    act: vi.fn(async () => undefined),
    open: vi.fn(),
    ...over,
  } satisfies QueueHost;
  return { h, fire: () => change?.() };
}
export const show = async (hh = host(board)) => {
  render(<QueuePage host={hh.h} now={() => NOW} />);
  await ready();
  return hh;
};
export const rowOf = (n: number) => screen.getByRole('link', { name: String(n) }).closest('li') as HTMLElement;
