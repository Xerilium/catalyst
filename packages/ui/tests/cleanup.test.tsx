import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueuePage, type DriverView } from '../src';
import { mk, NOW, rig, ready } from './rig';

const view = (over: Partial<DriverView> = {}): DriverView => ({ enabled: true, state: 'running', capacity: { binding: 'sessions', meters: [{ kind: 'sessions', used: 0, limit: 3 }, { kind: 'servers', used: 0, limit: 2 }, { kind: 'cpu', used: 10, limit: 80 }, { kind: 'mem', used: 40, limit: 85 }] }, aiActions: { ready: true }, ...over });

beforeEach(() => { localStorage.clear(); history.replaceState(null, '', '/#/monitoring/history'); });

describe('cleanups in History', () => {
  /**
   * @req FR:reactor/sweep-driver/monitor.table
   * @req FR:reactor/sweep-driver/clean.log
   */
  it('lists each cleanup with its reason, kind, and PR, newest first, under Runs', async () => {
    const v = view({ cleaned: [
      { at: new Date(NOW - 120_000).toISOString(), key: 'acme/app#7', kind: 'review', reason: 'Cleaned up: PR merged' },
      { at: new Date(NOW - 60_000).toISOString(), key: 'acme/app#9', kind: 'comment', reason: 'Cleaned up: PR closed' },
    ] });
    const host = { driver: vi.fn(async () => structuredClone(v)), runs: vi.fn(async () => []) };
    const r = rig([mk(1, 'review')], {}, {}, host as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    const hist = await screen.findByRole('list', { name: 'History' });
    const items = await within(hist).findAllByText(/Cleaned up/);
    expect(items.map((i) => i.textContent)).toEqual(['Cleaned up: PR closed · Comment on app#9', 'Cleaned up: PR merged · Review on app#7']);
    // The Pauses chip hides them; the Runs chip keeps them.
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Pauses' }));
    expect(screen.queryAllByText(/Cleaned up/)).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Pauses' }));
    await user.click(screen.getByRole('button', { name: 'Runs' }));
    expect(within(screen.getByRole('list', { name: 'History' })).getAllByText(/Cleaned up/)).toHaveLength(2);
  });
});
