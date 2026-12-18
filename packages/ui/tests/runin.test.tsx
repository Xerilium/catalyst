import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsView, type PolicyView, type QueueHost } from '../src';
import type { Preflight } from '../src/capacity';
import { firstFix } from '../src/autoRun';

const OK: Preflight = { ok: true, checks: [{ id: 'claude', ok: true, reason: '' }, { id: 'auth', ok: true, reason: '' }, { id: 'limits', ok: true, reason: '' }] };
const cloudFails = (reason: string): Preflight => ({ ok: false, checks: [...OK.checks, { id: 'cloud', ok: false, reason }] });

/** A host whose policy holds `values`; each save is kept. */
function rig(values: Record<string, string>, preflight?: () => Promise<Preflight>) {
  const puts: Record<string, string>[] = [];
  const h = {
    queue: vi.fn(async () => ({ v: 1, at: '2026-12-13T12:00:00Z', user: 'me', rows: [], repos: [] }) as never),
    subscribe: vi.fn(() => () => undefined),
    act: vi.fn(async () => undefined),
    open: vi.fn(),
    policy: vi.fn(async (next?: Record<string, string>): Promise<PolicyView> => { if (next) { puts.push(next); Object.assign(values, next); } return { file: '/x', values: { 'queue.owners': 'acme', ...values }, repos: [] }; }),
    ...(preflight ? { preflight: vi.fn(preflight) } : {}),
  } satisfies QueueHost & Record<string, unknown>;
  return { h, puts };
}
const show = async (h: QueueHost) => { render(<SettingsView host={h} onDone={vi.fn()} />); return screen.findByRole('region', { name: 'Sweep' }); };

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('the Run in row', () => {
  /** @req FR:reactor/sweep-driver/cloud.settings */
  it('shows This Mac by default, with an info balloon, and saves Cloud from a menu with an icon on each item', async () => {
    const user = userEvent.setup();
    const r = rig({}, async () => OK);
    const card = await show(r.h);
    const pick = within(card).getByRole('button', { name: 'Run in: This Mac' });
    expect(within(card).getByText('Run in')).toBeInTheDocument();
    expect(within(card.querySelector('.rx-runin') as HTMLElement).getByRole('button', { name: 'Information' })).toBeInTheDocument();
    await user.click(pick);
    const items = screen.getAllByRole('menuitemradio');
    expect(items.map((i) => i.textContent)).toEqual(['This Mac', 'Cloud']);
    for (const i of items) expect(i.querySelector('svg')).not.toBeNull();
    await user.click(screen.getByRole('menuitemradio', { name: 'Cloud' }));
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.runIn': 'cloud' }));
  });
  /** @req FR:reactor/sweep-driver/cloud.settings @req FR:reactor/sweep-driver/cloud.ready */
  it('says cloud runs are not ready with the reason and offers Check again, then Ready once the check passes', async () => {
    const user = userEvent.setup();
    let next = cloudFails('Sign in to the GitHub CLI (`gh auth login`) to run in the cloud.');
    const r = rig({ 'queue.agent.runIn': 'cloud' }, async () => next);
    const card = await show(r.h);
    expect(within(card).getByRole('button', { name: 'Run in: Cloud' })).toBeInTheDocument();
    expect(await within(card).findByText('Cloud runs: Not ready. Sign in to the GitHub CLI (`gh auth login`) to run in the cloud.')).toBeInTheDocument();
    next = OK;
    await user.click(within(card).getByRole('button', { name: 'Check again' }));
    expect(await within(card).findByText('Cloud runs: Ready')).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Check again' })).toBeNull();
  });
  /** @req FR:reactor/sweep-driver/cloud.settings */
  it('shows no row for a host that does not run AI actions', async () => {
    const r = rig({});
    const card = await show(r.h);
    expect(within(card).queryByText('Run in')).toBeNull();
  });
  /** @req FR:reactor/sweep-driver/cloud.ready */
  it('says the cloud fix when only the cloud check fails', () => {
    expect(firstFix(cloudFails('Update Claude Code to 2.1.215 or later to run in the cloud.'))).toBe('Update Claude Code to 2.1.215 or later to run in the cloud.');
  });
});
