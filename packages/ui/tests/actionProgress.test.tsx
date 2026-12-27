import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueuePage } from '../src';
import { mk, NOW, ready, rig } from './rig';
import { drive, view } from './driverRig';
import { rowOf } from './queueRig';

afterEach(() => { vi.useRealTimers(); });

/**
 * One notice follows a requested action to its end; only the finished list of the host says how it ended.
 * @req FR:reactor/board-page/act.progress
 */
describe('the notice of a requested action ends as the host says', () => {
  const KEY = 'acme/app#1';
  const setup = async (queue: Record<string, unknown>, fake = true) => {
    // Fake timers for every test: the notice waits are advanced, never slept, so a loaded machine cannot change the result.
    if (fake) vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup(fake ? { advanceTimers: (ms) => vi.advanceTimersByTime(ms) } : {});
    const d = drive(view({ queue: { counts: { running: 0, runningAi: 0, queuedRequests: 0, worklist: 0, parked: 0, groups: {} }, items: [], ...queue } } as never));
    const setAction = vi.fn(async () => undefined);
    const post = vi.fn(async () => ({}));
    const r = rig([mk(1, 'approval', { }, {})], {}, {}, { ...d.host, setAction, post, actions: vi.fn(async () => ({ actions: [], comments: [] })) } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await user.click(within(rowOf(1)).getByRole('button', { name: 'Action' }));
    await user.click(screen.getByRole('menuitem', { name: /^Sweep/ }));
    return { user, setAction, post };
  };
  const at = () => new Date(Date.now() + 500).toISOString();
  const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(11000); });

  it('says done when the host lists the run as done', async () => {
    await setup({ finished: [{ key: KEY, kind: 'sweep', outcome: 'done', at: at() }] });
    expect(await screen.findByText(/^.*: Sweep done$/)).toBeInTheDocument();
  });
  it('says failed with the plain cause and a Retry that asks again', async () => {
    const { user, setAction } = await setup({ finished: [{ key: KEY, kind: 'sweep', outcome: 'failed', reason: 'gh is down', at: at() }] });
    expect(await screen.findByText(/^.*: Sweep failed · gh is down$/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(setAction).toHaveBeenCalledTimes(2);
  });
  it('says cancelled', async () => {
    await setup({ finished: [{ key: KEY, kind: 'sweep', outcome: 'cancelled', at: at() }] });
    expect(await screen.findByText(/^.*: Sweep cancelled · Stopped before it reported a reason$/)).toBeInTheDocument();
  });
  it('says Not started when the run is in neither list within 10 seconds, never done', async () => {
    await setup({ finished: [] });
    expect(await screen.findByText(/: Sweep requested/)).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(10500); });
    expect(await screen.findByText(/: Sweep not started/)).toBeInTheDocument();
    expect(screen.queryByText(/Sweep done/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });
  it('keeps a bell row to one line with one action and a Details link to the chat, and records no guess about why', async () => {
    const { user } = await setup({ finished: [] }, true);
    await act(async () => { await vi.advanceTimersByTimeAsync(10500); });
    await screen.findByText(/: Sweep not started/);
    await user.click(document.querySelector<HTMLElement>('.rx-bell')!);
    const list = await screen.findByRole('dialog');
    expect(list.querySelector('details')).toBeNull();
    expect(list).not.toHaveTextContent(/free slot|may be paused|did not see/);
    expect(list).toHaveTextContent(/Sweep not started · Stopped before it reported a reason/);
    expect(within(list).getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(within(list).getByRole('button', { name: 'Details' })).toBeInTheDocument();
    expect(within(list).queryByRole('button', { name: 'Open log' })).toBeNull();
  });
  it('shows the place and the wait reason while the run waits', async () => {
    const { user, post } = await setup({ items: [{ key: KEY, kind: 'sweep', source: 'asked', state: 'waiting', rank: 4, position: { n: 2, of: 3 }, why: 'Waiting for memory: 91% used', startAnyway: true }] });
    expect(await screen.findByText(/queued, position 2, waiting for a slot \(Waiting for memory: 91% used\)/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Start anyway' }));
    expect(post).toHaveBeenCalledWith('/api/driver/start-anyway', {});
  });
});
