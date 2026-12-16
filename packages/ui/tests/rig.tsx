import { fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import type { GroupId, PageState, QueueList, QueueRow, RowDetail } from '@xerilium/catalyst-queue/schema';
import { QueuePage, type QueueHost } from '../src';

export const NOW = Date.parse('2026-12-13T12:00:00Z');
export const mk = (n: number, group: GroupId, detail: Partial<RowDetail> = {}, over: Partial<QueueRow> = {}): QueueRow => ({
  url: `https://github.com/acme/app/pull/${n}`, repo: 'acme/app', number: n, title: `Title ${n}`, action: 'review', reason: '', minutes: 1, collection: 'Core', group,
  detail: { subject: `Subject ${n}`, ...detail }, ...over,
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
export const show = async <T extends ReturnType<typeof rig>>(r: T) => { render(<QueuePage host={r.h} now={() => NOW} />); await screen.findByRole('heading', { level: 1 }); return r; };
export const wide = (w: number) => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: w }); fireEvent(window, new Event('resize')); };
