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

describe('Run in for a collection and a repo', () => {
  /** A host with one repo in the collection `acme`, and the cloud calls. */
  function repoRig(values: Record<string, string>, cloud: { repos: Record<string, { state: 'checking' | 'pass' | 'fail'; at: string; reason?: string }> } = { repos: {} }) {
    const r = rig(values, async () => OK);
    const validate = vi.fn(async () => ({ state: 'checking' as const, at: '2026-12-17T12:00:00Z' }));
    const h = {
      ...r.h,
      policy: vi.fn(async (next?: Record<string, string>): Promise<PolicyView> => { if (next) { r.puts.push(next); Object.assign(values, next); } return { file: '/x', values: { 'queue.owners': 'acme', ...values }, repos: [{ repo: 'acme/app', collection: 'acme', excluded: false }] }; }),
      cloud: vi.fn(async () => ({ repos: cloud.repos, waiting: [] })),
      validateCloud: validate,
    };
    return { h, puts: r.puts, validate };
  }
  const openRepos = async (user: ReturnType<typeof userEvent.setup>) => {
    render(<SettingsView host={repoRigHost!} onDone={vi.fn()} />);
    const exp = await screen.findByRole('button', { name: /Expand acme/ });
    await user.click(exp);
  };
  let repoRigHost: QueueHost | undefined;

  /** @req FR:reactor/sweep-driver/cloud.settings.scope */
  it('sets Cloud on a collection from its menu, with Inherit, This Mac, and Cloud, each with an icon', async () => {
    const user = userEvent.setup();
    const r = repoRig({});
    repoRigHost = r.h;
    render(<SettingsView host={r.h} onDone={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'More for acme' }));
    await user.click(screen.getByRole('menuitem', { name: 'Run in' }));
    const items = await screen.findAllByRole('menuitemradio');
    expect(items.map((i) => i.textContent)).toEqual(['Inherit', 'This Mac', 'Cloud']);
    for (const i of items) expect(i.querySelector('svg')).not.toBeNull();
    await user.click(screen.getByRole('menuitemradio', { name: 'Cloud' }));
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.runIn.collections': 'acme=cloud' }));
  });
  /** @req FR:reactor/sweep-driver/cloud.settings.scope @req FR:reactor/sweep-driver/cloud.settings.check @req FR:reactor/sweep-driver/cloud.validate */
  it('shows the cloud mark of a repo that runs in the cloud, and starts a check only from its menu', async () => {
    const user = userEvent.setup();
    const r = repoRig({ 'queue.agent.runIn.repos': 'acme/app=cloud' });
    repoRigHost = r.h;
    await openRepos(user);
    expect(await screen.findByText('Cloud: Not checked yet')).toBeInTheDocument();
    expect(r.validate).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'More for acme/app' }));
    const item = screen.getByRole('menuitem', { name: 'Check cloud for this repo' });
    expect(item.querySelector('svg')).not.toBeNull();
    await user.click(item);
    expect(r.validate).toHaveBeenCalledWith('acme/app');
    expect(await screen.findByText('Cloud: Checking…')).toBeInTheDocument();
  });
  /** @req FR:reactor/sweep-driver/cloud.settings.check */
  it('shows the reason of a failed check', async () => {
    const user = userEvent.setup();
    const r = repoRig({ 'queue.agent.runIn.collections': 'acme=cloud' }, { repos: { 'acme/app': { state: 'fail', at: 'x', reason: 'Folder not trusted yet.' } } });
    repoRigHost = r.h;
    await openRepos(user);
    expect(await screen.findByText('Cloud: Folder not trusted yet.')).toBeInTheDocument();
  });
});
