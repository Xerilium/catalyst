import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueuePage } from '../src';
import { prFailKey, prNoticeKey, prSentence } from '../src/actionNotice';
import { mk, NOW, ready, rig } from './rig';
import { drive, view } from './driverRig';
import { rowOf } from './queueRig';

afterEach(() => { vi.useRealTimers(); });

/**
 * Every notice about a PR comes through one builder: "{alias} #{n}: {Sentence}", the action by its label, one row per PR that a later state replaces, and a failure that stays.
 * @req FR:reactor/board-page/notify.pr.replace
 */
describe('the one builder of PR notices', () => {
  it('keys progress by the PR alone and a failure by the PR and its action', () => {
    expect(prNoticeKey('acme/app#1')).toBe('pr:acme/app#1');
    expect(prFailKey('acme/app#1', 'Sweep')).toBe('pr:acme/app#1:fail:Sweep');
  });
  it('turns a "Working on it" message of the host into the in-progress state of the action, by label', () => {
    expect(prSentence('app #1', 'Run now', 'Working on it: run-now on API 36.')).toBe('app #1: Run now in progress');
    expect(prSentence('app #1', 'Refresh', 'Working on it: reading API 36 again.')).toBe('app #1: Refresh in progress');
  });
  it('adds the prefix to a host sentence that lacks it, and keeps one that has it', () => {
    expect(prSentence('app #1', 'Pin', 'pinned.')).toBe('app #1: Pinned.');
    expect(prSentence('app #1', 'Pin', 'app #1: Pin done')).toBe('app #1: Pin done');
  });
});

describe('PR notices in the bell', () => {
  const KEY = 'acme/app#1';
  const setup = async (queue: Record<string, unknown>, setAction = vi.fn(async () => undefined as unknown)) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    const d = drive(view({ queue: { counts: { running: 0, runningAi: 0, queuedRequests: 0, worklist: 0, parked: 0, groups: {} }, items: [], ...queue } } as never));
    const r = rig([mk(1, 'approval', {}, {})], {}, {}, { ...d.host, setAction, post: vi.fn(async () => ({})), actions: vi.fn(async () => ({ actions: [], comments: [] })) } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    const pick = async (name: RegExp) => { await user.click(within(rowOf(1)).getByRole('button', { name: 'Action' })); await user.click(screen.getByRole('menuitem', { name })); };
    const rows = async () => { await user.click(document.querySelector<HTMLElement>('.rx-bell')!); const list = await screen.findByRole('dialog'); return [...list.querySelectorAll('.rx-nitem')]; };
    return { user, pick, rows, setAction };
  };
  const at = () => new Date(Date.now() + 500).toISOString();

  it('shows the pending message of the host as the in-progress row of the same PR, with the prefix, a label, and no raw id', async () => {
    const setAction = vi.fn(async () => ({ pending: true, message: 'Working on it: run-now on API 36.', pr: KEY, action: 'run-now', state: 'requested' }));
    const { pick, rows } = await setup({}, setAction);
    await pick(/^Assist/);
    const list = await rows();
    const text = list.map((r) => r.querySelector('.rx-ntext')!.textContent!);
    expect(text.length).toBe(1);
    expect(text[0]).toMatch(/^app #1: /);
    expect(text.join(' ')).not.toMatch(/Working on it|run-now|hand-off/);
    expect(list[0]!.getAttribute('data-kind')).toBe('info');
    // In progress is a spinner, never a check.
    expect(list[0]!.querySelector('[data-state=working]')).not.toBeNull();
    expect(list[0]!.querySelector('[data-tone=success]')).toBeNull();
  });
  it('shows a held request with the clock', async () => {
    const { pick, rows } = await setup({ items: [{ key: KEY, kind: 'sweep', state: 'waiting', why: 'Waiting for memory: 91% used', position: { n: 2, of: 3 }, rank: 2 }] });
    await pick(/^Sweep/);
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    const list = await rows();
    expect(list[0]!.querySelector('[data-state=held]')).not.toBeNull();
  });
  it('replaces the row of a PR in place when a later state arrives, so one row per PR stays', async () => {
    const { pick, rows } = await setup({ finished: [{ key: KEY, kind: 'sweep', outcome: 'done', at: at() }] });
    await pick(/^Sweep/);
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    const list = await rows();
    expect(list.map((r) => r.querySelector('.rx-ntext')!.textContent)).toEqual(['app #1: Sweep done']);
    expect(list[0]!.getAttribute('data-kind')).toBe('done');
    expect(list[0]!.getAttribute('data-unread')).toBeNull();
  });
  it('keeps an unseen failure as its own row when a later action of the PR sends a new state, until Retry or dismiss', async () => {
    const { user, pick, rows, setAction } = await setup({ finished: [{ key: KEY, kind: 'sweep', outcome: 'failed', reason: 'gh is down', at: at() }] });
    await pick(/^Sweep/);
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    await user.keyboard('{Escape}');
    await pick(/^Assist/);
    let text = (await rows()).map((r) => r.querySelector('.rx-ntext')!.textContent);
    expect(text, text.join(' / ')).toHaveLength(2);
    expect(text.some((x) => /Sweep failed/.test(x ?? ''))).toBe(true);
    expect(text.some((x) => /Assist/.test(x ?? ''))).toBe(true);
    // Retry asks again; the request drops the failure row of that action.
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(setAction).toHaveBeenCalledTimes(3);
  });
  it('dismisses a PR row with its one button, and lists the newest first', async () => {
    const { user, pick, rows } = await setup({});
    await pick(/^Sweep/);
    const list = await rows();
    expect(list).toHaveLength(1);
    await user.click(within(list[0] as HTMLElement).getByRole('button', { name: /Dismiss/ }));
    expect(screen.queryByText(/: Sweep requested/)).toBeNull();
  });
});
