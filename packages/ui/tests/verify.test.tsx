import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueuePage, type DriverView } from '../src';
import { gateOf } from '../src/capacity';
import { mk, NOW, rig, ready } from './rig';

const NEED = 'Run a test to confirm AI actions work';
const view = (over: Partial<DriverView> = {}): DriverView => ({ enabled: true, state: 'running', capacity: { binding: 'sessions', meters: [{ kind: 'sessions', used: 0, limit: 3 }, { kind: 'servers', used: 0, limit: 2 }, { kind: 'cpu', used: 10, limit: 80 }, { kind: 'mem', used: 40, limit: 85 }] }, ...over });

beforeEach(() => { localStorage.clear(); history.replaceState(null, '', '/'); });

describe('AI test from the menu', () => {
  const open = async (result: { ok: boolean; error?: string }) => {
    const user = userEvent.setup();
    const s = { view: view({ aiActions: { ready: false, reason: NEED, fix: 'verify' } }) };
    const host = {
      driver: vi.fn(async () => structuredClone(s.view)),
      runs: vi.fn(async () => []),
      setAction: vi.fn(async () => undefined),
      setComment: vi.fn(async () => undefined),
      verifyAi: vi.fn(async () => {
        s.view = view({ aiActions: result.ok ? { ready: true } : { ready: false, reason: `The AI test failed: ${result.error}`, fix: 'verify' }, verify: { at: new Date(NOW).toISOString(), durationMs: 4200, ...result } });
        return { at: new Date(NOW).toISOString(), durationMs: 4200, ...result };
      }),
    };
    const r = rig([mk(1, 'review')], {}, {}, host as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await waitFor(() => expect(host.driver).toHaveBeenCalled());
    await act(async () => { await new Promise((f) => setTimeout(f, 0)); });
    await user.click((await screen.findAllByRole('button', { name: /^Action/ }))[0]!);
    return { user, host };
  };

  /**
   * @req FR:reactor/sweep-driver/ai.menu.off
   * @req FR:reactor/sweep-driver/verify.page
   */
  it('offers Run a test as the fix, runs it, says it passed, and reads the state again', async () => {
    const { user, host } = await open({ ok: true });
    expect(screen.getByRole('menuitem', { name: new RegExp(`AI actions are off: ${NEED}`) })).toHaveAttribute('aria-disabled', 'true');
    const fix = screen.getByRole('menuitem', { name: /Run a test$/ });
    expect(fix.querySelector('svg')).not.toBeNull();
    const calls = host.driver.mock.calls.length;
    await user.click(fix);
    await waitFor(() => expect(host.verifyAi).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/AI actions work\. The test passed in 4 seconds\./)).toBeTruthy();
    await waitFor(() => expect(host.driver.mock.calls.length).toBeGreaterThan(calls));
  });

  /** @req FR:reactor/sweep-driver/verify.page */
  it('says why the test failed', async () => {
    const { user } = await open({ ok: false, error: 'Claude Code is not signed in.' });
    await user.click(screen.getByRole('menuitem', { name: /Run a test$/ }));
    expect(await screen.findByText('The AI test failed: Claude Code is not signed in.')).toBeTruthy();
  });

  /** @req FR:reactor/sweep-driver/verify.page */
  it('says that a test runs, with no fix, while the host runs one', () => {
    expect(gateOf({ view: view({ aiActions: { ready: false, reason: NEED, fix: 'verify' }, verify: { running: true } }), error: '' })).toEqual({ ready: false, reason: 'Testing AI actions…' });
    expect(gateOf({ view: view({ aiActions: { ready: true }, verify: { running: true } }), error: '' })).toEqual({ ready: true });
  });
});

describe('the menu when AI actions are off', () => {
  const show = async (v: Partial<DriverView>, rows = [mk(1, 'review')]) => {
    const user = userEvent.setup();
    const host = { driver: vi.fn(async () => view(v)), runs: vi.fn(async () => []), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined), pauseDriver: vi.fn(async () => view(v)), policy: vi.fn(async () => ({})) };
    const r = rig(rows, {}, {}, host as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await waitFor(() => expect(host.driver).toHaveBeenCalled());
    await act(async () => { await new Promise((f) => setTimeout(f, 0)); });
    await user.click((await screen.findAllByRole('button', { name: /^Action/ }))[0]!);
    return { user, host };
  };
  /** @req FR:reactor/board-page/act.select.signin */
  it('offers Sign in to Claude Code as a real item, with the same action as the Sweep flyout', async () => {
    const { user, host } = await show({ signIn: 'expired', aiActions: { ready: false, reason: 'Claude Code is not signed in.', fix: 'setup' } });
    const item = await screen.findByRole('menuitem', { name: 'Sign in to Claude Code' });
    expect(item).not.toHaveAttribute('aria-disabled', 'true');
    expect(item.querySelector('svg')).not.toBeNull();
    expect(screen.queryByRole('menuitem', { name: /AI actions are off/ })).toBeNull();
    await user.click(item);
    await waitFor(() => expect(host.pauseDriver).toHaveBeenCalledWith(false));
  });
  /** @req FR:reactor/board-page/act.select.signin */
  it('keeps the reason as a line and links its fix to Settings when it is not a sign-in', async () => {
    await show({ aiActions: { ready: false, reason: 'Auto-sweep is off.' } });
    expect(await screen.findByRole('menuitem', { name: /AI actions are off: Auto-sweep is off\./ })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('menuitem', { name: 'Open settings' })).not.toHaveAttribute('aria-disabled', 'true');
  });
  /** @req FR:reactor/board-page/act.select.single */
  it('renders one command as a normal item, with no command bar', async () => {
    await show({ aiActions: { ready: false, reason: 'Auto-sweep is off.' } }, [mk(1, 'review', { flags: ['blocker', 'priority', 'stretch'] } as never)]);
    expect(document.querySelector('.rx-cbar')).toBeNull();
    expect(screen.getAllByRole('menuitem').some((i) => i.textContent === 'Refresh' && !i.classList.contains('rx-cbi'))).toBe(true);
  });
  /** @req FR:reactor/board-page/act.select.bar */
  it('left-aligns the commands of the bar', () => {
    expect(readFileSync(join(__dirname, '../src/page.css'), 'utf8')).toMatch(/\.rx-cbar \.rx-cbi\.fui-MenuItem \{[^}]*justify-content: flex-start/);
  });
});
