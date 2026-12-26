import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, vi } from 'vitest';
import { LABEL_ACTION_KINDS, type GroupId, type PageState, type QueueList, type QueueRow, type RowDetail } from '@xerilium/catalyst-queue/schema';
import { QueuePage, type QueueHost } from '../src';

export const NOW = Date.parse('2026-12-13T12:00:00Z');
export const mk = (n: number, group: GroupId, detail: Partial<RowDetail> = {}, over: Partial<QueueRow> = {}): QueueRow => ({
  url: `https://github.com/acme/app/pull/${n}`, repo: 'acme/app', number: n, title: `Title ${n}`, action: 'review', reason: '', minutes: 1, collection: 'Core', group, labelActions: [...LABEL_ACTION_KINDS],
  detail: { subject: `Subject ${n}`, brief: 'Looks fine.', ...detail }, ...over,
});
export const list = (rows: QueueRow[], over: Partial<QueueList> = {}): QueueList => ({ v: 1, at: new Date(NOW).toISOString(), user: 'me', rows, pendingLive: [], stalled: 0, hidden: 0, collections: ['Core', 'Other'], ...over });

/** A host over fixed rows that records each saved page state. */
export function rig(rows: QueueRow[], state: PageState = {}, over: Partial<QueueList> = {}, host: Partial<QueueHost> = {}) {
  const saves: PageState[] = [];
  const h = {
    queue: vi.fn(async () => list(rows, over)),
    subscribe: vi.fn(() => () => undefined),
    act: vi.fn(async () => undefined),
    open: vi.fn(),
    state: vi.fn(async (next?: PageState) => { if (next) { saves.push(structuredClone(next)); return next; } return state; }),
    ...host,
  } satisfies QueueHost;
  return { h, saves };
}
/**
 * Waits until the board leaves the loading state. The top bar shows its heading while the board loads,
 * so a wait for the heading alone returns too early under load.
 */
export const ready = async () => {
  await screen.findByRole('heading', { level: 1 });
  await waitFor(() => expect(document.querySelector('.rx-loading')).toBeNull());
};
export const show = async <T extends ReturnType<typeof rig>>(r: T) => { render(<QueuePage host={r.h} now={() => NOW} />); await ready(); return r; };
export const wide = (w: number) => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: w }); fireEvent(window, new Event('resize')); };

/** The name of the Refresh list button of the command bar: its accessible name is its visible text. */
export const REFRESH = 'Refresh list';
