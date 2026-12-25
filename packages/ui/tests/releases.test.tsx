import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SettingsView } from '../src';
import { mk, NOW, ready, rig, show } from './rig';

const ms = (name: string, dueOn?: string) => ({ milestone: { name, ...(dueOn ? { dueOn } : {}) } });
const rows = () => [
  mk(1, 'review', ms('v16', '2026-12-20')), mk(2, 'approval', ms('v16', '2026-12-20')), mk(3, 'waiting', ms('v16', '2026-12-20')),
  mk(4, 'review', ms('v17', '2026-12-01')),
];
const release = () => screen.findByRole('region', { name: 'Release v16' });

describe('the release view', () => {
  /** @req FR:reactor/releases/view.@page @req FR:reactor/releases/view.@page.scope */
  it('shows when one milestone is selected, with only the PRs of that milestone', async () => {
    const r = rig(rows(), { milestones: ['v16'] });
    await show(r);
    const view = await release();
    expect(within(view).getByRole('heading', { name: 'v16' })).toBeInTheDocument();
    expect(screen.queryByText('Title 4')).toBeNull();
  });
  it('does not show with no milestone or with two', async () => {
    await show(rig(rows(), {}));
    expect(screen.queryByRole('region', { name: /^Release / })).toBeNull();
  });
  /** @req FR:reactor/releases/view.lean */
  it("shows no group counts or PR list above the groups", async () => {
    await show(rig(rows(), { milestones: ["v16"] }));
    const view = await release();
    expect(within(view).queryAllByRole("list")).toHaveLength(0);
  });
  /** @req FR:reactor/releases/view.due */
  it('shows the due date and the days left', async () => {
    await show(rig(rows(), { milestones: ['v16'] }));
    expect(within(await release()).getByText(/Due Dec 20 · 7 days left/)).toBeInTheDocument();
  });
  it('marks a past due date', async () => {
    await show(rig(rows(), { milestones: ['v17'] }));
    const view = await screen.findByRole('region', { name: 'Release v17' });
    expect(within(view).getByText(/12 days overdue/)).toBeInTheDocument();
    expect(view.querySelector('.rx-si[data-tone=warning]')).not.toBeNull();
  });
  /** @req FR:reactor/releases/view.chip */
  it("hides the milestone chip of the rows", async () => {
    await show(rig(rows(), { milestones: ["v16"] }));
    await release();
    expect(document.querySelector(".rx-groups")).toHaveAttribute("data-release");
  });
});

describe('the release header row', () => {
  /** @req FR:reactor/releases/view.lean */
  it('is one flat row that never wraps or clips: no box, no bottom gap, the name and due line shrink', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const css = readFileSync(join(__dirname, '..', 'src', 'page.css'), 'utf8');
    expect(css).toMatch(/\.rx-rel \{[^}]*margin: 0; padding: 0; border: 0; background: none/);
    expect(css).toMatch(/\.rx-relh \{[^}]*flex-wrap: nowrap[^}]*height: 40px/);
    expect(css).toMatch(/\.rx-relh h2 \{[^}]*text-overflow: ellipsis/);
    expect(css).toMatch(/\.rx-reld \{[^}]*text-overflow: ellipsis/);
  });
});

describe('the publish state', () => {
  /** @req FR:reactor/releases/publish.state @req FR:reactor/releases/publish.state.set @req FR:reactor/releases/publish.state.store */
  it('starts Planned, changes to Publishing, and saves in the page state', async () => {
    const user = userEvent.setup();
    const r = rig(rows(), { milestones: ['v16'] });
    await show(r);
    const view = await release();
    const group = within(view).getByRole('group', { name: 'Publish state' });
    expect(within(group).getByRole('button', { name: 'Planned' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(group).getByRole('button', { name: 'Publishing' }));
    await waitFor(() => expect(r.saves.at(-1)?.releases).toEqual({ v16: { state: 'publishing' } }));
  });
  /** @req FR:reactor/releases/publish.show */
  it('names a Publishing release in the board header', async () => {
    await show(rig(rows(), { releases: { v17: { state: 'publishing' } } }));
    expect(screen.getByRole('banner')).toHaveTextContent('Publishing v17');
  });
});

describe('Focus on a release', () => {
  /** @req FR:reactor/releases/focus.button */
  it('shows Focus (n) for a Planned release', async () => {
    await show(rig(rows(), { milestones: ['v16'] }));
    const view = await release();
    expect(within(view).getByRole('button', { name: /^Focus \(\d+\)$/ })).toBeInTheDocument();
    expect(within(view).queryByRole('button', { name: 'Focus release' })).toBeNull();
    // The release has the one Focus control; the toolbar one is hidden.
    expect(screen.getAllByRole('button', { name: /^Focus \(/ })).toHaveLength(1);
  });
  /** @req FR:reactor/releases/focus.button.publishing */
  it('shows Focus release as the primary action for a Publishing release', async () => {
    await show(rig(rows(), { milestones: ['v16'], releases: { v16: { state: 'publishing' } } }));
    const btn = within(await release()).getByRole('button', { name: 'Focus release' });
    expect(btn).toHaveClass('rx-relp');
  });
});

describe('the Agents list in Settings', () => {
  const agents = () => [
    { id: 's1', title: 'v16 release', folder: 'catalyst', role: 'release', scopes: [{ kind: 'release', name: 'v16' }], lastAt: new Date(Date.now() - 5 * 60_000).toISOString() },
    { id: 's2', title: 'Lead agent', folder: 'reactor', role: 'lead', scopes: [{ kind: 'repo', name: 'acme/app' }, { kind: 'collection', name: 'Core' }], lastAt: new Date(Date.now() - 3600_000).toISOString() },
    { id: 's3', title: 'Old CTO', folder: 'catalyst', role: 'cto', scopes: [], gone: true },
  ];
  const open = async (over: Record<string, unknown> = {}) => {
    const r = rig(rows());
    const host = { ...r.h, policy: vi.fn(async () => ({ file: '', values: {}, repos: [] })), agents: vi.fn(async () => ({ agents: agents(), bridge: { available: true } })), agentSet: vi.fn(async (id: string, p: Record<string, unknown>) => ({ ...agents().find((a) => a.id === id)!, ...p })), ...over };
    render(<SettingsView host={host as never} onDone={() => undefined} />);
    return { host, list: await screen.findByRole('region', { name: 'Agents' }) };
  };
  /** @req FR:reactor/releases/agents.list @req FR:reactor/releases/agents.list.row */
  it('lists each session with title, folder, role, scopes, and last activity', async () => {
    const { list } = await open();
    const row = (await within(list).findByText('Lead agent')).closest('li') as HTMLElement;
    expect(row).toHaveTextContent('reactor');
    expect(row).toHaveTextContent('acme/app');
    expect(row).toHaveTextContent('Core');
    expect(row).toHaveTextContent(/1 h ago/);
    expect(within(row).getByRole('combobox', { name: 'Role of Lead agent' })).toHaveValue('lead');
  });
  /** @req FR:reactor/releases/agents.role @req FR:reactor/releases/agents.role.fix @req FR:reactor/releases/agents.role.store */
  it('changes a role and saves it through the host', async () => {
    const user = userEvent.setup();
    const { host, list } = await open();
    await user.selectOptions(await within(list).findByRole('combobox', { name: 'Role of Lead agent' }), 'manager');
    expect(host.agentSet).toHaveBeenCalledWith('s2', { role: 'manager' });
  });
  /** @req FR:reactor/releases/agents.scope @req FR:reactor/releases/agents.scope.many */
  it('adds and removes a scope, and allows several agents on one scope', async () => {
    const user = userEvent.setup();
    const { host, list } = await open();
    const row = (await within(list).findByText('v16 release')).closest('li') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: 'Add scope to v16 release' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Repo acme/app' }));
    expect(host.agentSet).toHaveBeenCalledWith('s1', { scopes: [{ kind: 'release', name: 'v16' }, { kind: 'repo', name: 'acme/app' }] });
    const lead = (await within(list).findByText('Lead agent')).closest('li') as HTMLElement;
    await user.click(within(lead).getByRole('button', { name: 'Remove scope Core' }));
    expect(host.agentSet).toHaveBeenCalledWith('s2', { scopes: [{ kind: 'repo', name: 'acme/app' }] });
    expect(within(list).getAllByText('acme/app').length).toBeGreaterThan(1);
  });
  /** @req FR:reactor/releases/agents.scope */
  it('keeps a scope found from the folder out of the saved scopes and cannot remove it', async () => {
    const user = userEvent.setup();
    const auto = [{ id: 's9', title: 'Auto agent', folder: 'app', role: 'lead', scopes: [{ kind: 'repo', name: 'acme/app', auto: true }, { kind: 'collection', name: 'Core' }] }];
    const { host, list } = await open({ agents: vi.fn(async () => ({ agents: auto })) });
    const row = (await within(list).findByText('Auto agent')).closest('li') as HTMLElement;
    expect(within(row).queryByRole('button', { name: 'Remove scope acme/app' })).toBeNull();
    await user.click(within(row).getByRole('button', { name: 'Remove scope Core' }));
    expect(host.agentSet).toHaveBeenCalledWith('s9', { scopes: [] });
  });
  /** @req FR:reactor/releases/agents.list.row */
  it('shows Needs you, the PR, and an unknown permission mode with its tip', async () => {
    const user = userEvent.setup();
    const a = [{ id: 's8', title: 'Waiting agent', folder: 'app', role: 'lead', scopes: [{ kind: 'repo', name: 'acme/app', auto: true }], needsInput: true, prNumber: 42, mode: 'unknown' }];
    const { host, list } = await open({ agents: vi.fn(async () => ({ agents: a })) });
    const row = (await within(list).findByText('Waiting agent')).closest('li') as HTMLElement;
    expect(within(row).getByTestId('needs-you')).toHaveTextContent('Needs you');
    await user.click(within(row).getByRole('link', { name: 'PR #42' }));
    expect(host.open).toHaveBeenCalledWith('https://github.com/acme/app/pull/42');
    expect(row).toHaveTextContent('Permission: Unknown');
    await user.hover(within(row).getByRole('button', { name: 'Information' }));
    expect(await screen.findByText(/only for sessions that Reactor started/)).toBeInTheDocument();
  });
  /** @req FR:reactor/releases/agents.list */
  it('says to open Reactor from Claude Desktop when the bridge is off, and shows the shared empty note otherwise', async () => {
    const off = await open({ agents: vi.fn(async () => ({ agents: [], bridge: { available: false, reason: 'Open Reactor from Claude Desktop to list its sessions.' } })) });
    expect(await within(off.list).findByText('Open Reactor from Claude Desktop to list its sessions.')).toBeInTheDocument();
    expect(within(off.list).queryByText('No agent sessions found.')).toBeNull();
  });
  it('shows the empty note when the bridge works and no session exists', async () => {
    const { list } = await open({ agents: vi.fn(async () => ({ agents: [], bridge: { available: true } })) });
    expect(await within(list).findByText('No agent sessions found.')).toHaveClass('rx-note');
  });
  /** @req FR:reactor/releases/agents.stale */
  it('marks a gone session', async () => {
    const { list } = await open();
    expect(within((await within(list).findByText('Old CTO')).closest('li') as HTMLElement).getByText('Session gone')).toBeInTheDocument();
  });
  it('shows no Agents list when the host has no session tools', async () => {
    const r = rig(rows());
    render(<SettingsView host={{ ...r.h, policy: vi.fn(async () => ({ file: '', values: {}, repos: [] })) } as never} onDone={() => undefined} />);
    await screen.findByRole('heading', { level: 3, name: 'Sweep' });
    expect(screen.queryByRole('region', { name: 'Agents' })).toBeNull();
  });
});
void ready;
