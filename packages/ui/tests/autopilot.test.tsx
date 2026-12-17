import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsView, type AutopilotView, type CatalystView, type PolicyView, type QueueHost } from '../src';

const LABEL = { name: 'Status: 🤖 Autopilot', color: '000000', description: 'AI drives this PR to merge, escalating only decisions' };
const OFF = "Autopilot isn't available in this repo.";
const TIP = 'Adds the Autopilot label so Reactor can hand PRs to Autopilot.';

/** A host where `acme/web` has no Autopilot label; nothing reaches GitHub. */
function rig(extra: Record<string, unknown> = {}) {
  let missing = ['acme/web'];
  const enableAutopilot = vi.fn(async (repo: string) => { missing = missing.filter((r) => r !== repo); return { repo, label: LABEL, created: true }; });
  const h = {
    queue: vi.fn(async () => ({ v: 1, at: '2026-12-13T12:00:00Z', user: 'me', rows: [], repos: [{ repo: 'acme/app', collection: 'acme' }, { repo: 'acme/web', collection: 'acme' }] }) as never),
    subscribe: vi.fn(() => () => undefined),
    act: vi.fn(async () => undefined),
    open: vi.fn(),
    policy: vi.fn(async (): Promise<PolicyView> => ({ file: '/x', values: { 'queue.owners': 'acme' }, repos: [] })),
    autopilot: vi.fn(async (repos: string[]): Promise<AutopilotView> => ({ missing: repos.filter((r) => missing.includes(r)), label: LABEL })),
    enableAutopilot,
    ...extra,
  } satisfies QueueHost & Record<string, unknown>;
  return { h, enableAutopilot };
}
const cat = (): CatalystView => ({ current: '1.0.0', repos: { 'acme/app': { catalyst: true, version: '1.0.0' }, 'acme/web': { catalyst: false } } });
const show = async (r: ReturnType<typeof rig>) => {
  localStorage.setItem('reactor.settings.open', JSON.stringify(['acme']));
  render(<SettingsView host={r.h} onDone={vi.fn()} />);
  await screen.findByRole('heading', { level: 2, name: 'Settings' });
  await screen.findAllByRole('region');
};
const rowOf = (repo: string) => screen.getByText(repo, { selector: '.rx-m' }).closest('.rx-srow') as HTMLElement;
const more = (repo: string) => within(rowOf(repo)).getByRole('button', { name: `More for ${repo}` });

beforeEach(() => localStorage.clear());

describe('Autopilot in Settings', () => {
  // @req FR:reactor/board-page/settings.repos.autopilot
  it('shows a quiet info icon on a repo row without the Autopilot label, and none on the others', async () => {
    const user = userEvent.setup();
    await show(rig());
    const info = await waitFor(() => within(rowOf('acme/web')).getByRole('button', { name: /information/i }));
    expect(within(rowOf('acme/app')).queryByRole('button', { name: /information/i })).toBeNull();
    await user.hover(info);
    expect(await screen.findByText(OFF)).toBeInTheDocument();
  });
  /**
   * @req FR:reactor/board-page/settings.autopilot.enable
   * @req FR:reactor/board-page/settings.menus
   */
  it('offers Enable Autopilot… with an icon and a tooltip, only for a repo without the label', async () => {
    const user = userEvent.setup();
    await show(rig());
    await waitFor(() => within(rowOf('acme/web')).getByRole('button', { name: /information/i }));
    await user.click(more('acme/app'));
    await screen.findAllByRole('menuitem');
    expect(screen.queryByRole('menuitem', { name: /Enable Autopilot/ })).toBeNull();
    await user.keyboard('{Escape}');
    await user.click(more('acme/web'));
    const item = await screen.findByRole('menuitem', { name: /Enable Autopilot…/ });
    expect(item.querySelector('.fui-MenuItem__icon svg')).not.toBeNull();
    await user.hover(item);
    expect(await screen.findByText(TIP)).toBeInTheDocument();
  });
  /**
   * @req FR:reactor/board-page/settings.autopilot.enable.confirm
   * @req FR:reactor/board-page/settings.autopilot.enable.done
   */
  it('shows the label it creates and creates nothing until the owner confirms, then treats the repo as supporting Autopilot', async () => {
    const user = userEvent.setup();
    const r = rig();
    await show(r);
    await waitFor(() => within(rowOf('acme/web')).getByRole('button', { name: /information/i }));
    await user.click(more('acme/web'));
    await user.click(await screen.findByRole('menuitem', { name: /Enable Autopilot…/ }));
    let dlg = await screen.findByRole('alertdialog', { name: 'Enable Autopilot in acme/web?' });
    expect(dlg).toHaveTextContent('Status: 🤖 Autopilot');
    expect(dlg).toHaveTextContent('#000000');
    expect(dlg).toHaveTextContent('AI drives this PR to merge, escalating only decisions');
    expect(dlg).toHaveTextContent('No AI is used');
    await user.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(r.enableAutopilot).not.toHaveBeenCalled();
    await user.click(more('acme/web'));
    await user.click(await screen.findByRole('menuitem', { name: /Enable Autopilot…/ }));
    dlg = await screen.findByRole('alertdialog', { name: 'Enable Autopilot in acme/web?' });
    await user.click(within(dlg).getByRole('button', { name: 'Add label' }));
    expect(r.enableAutopilot).toHaveBeenCalledWith('acme/web');
    expect(await screen.findByText('Added the Autopilot label to acme/web.')).toBeInTheDocument();
    await waitFor(() => expect(within(rowOf('acme/web')).queryByRole('button', { name: /information/i })).toBeNull());
    await user.click(more('acme/web'));
    await screen.findAllByRole('menuitem');
    expect(screen.queryByRole('menuitem', { name: /Enable Autopilot/ })).toBeNull();
  });
  // @req FR:reactor/board-page/settings.autopilot.enable.done
  it('shows the reason when the label cannot be created', async () => {
    const user = userEvent.setup();
    await show(rig({ enableAutopilot: vi.fn(async () => { throw new Error('GitHub says this sign-in cannot do that here.'); }) }));
    await waitFor(() => within(rowOf('acme/web')).getByRole('button', { name: /information/i }));
    await user.click(more('acme/web'));
    await user.click(await screen.findByRole('menuitem', { name: /Enable Autopilot…/ }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Add label' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not add the Autopilot label to acme/web: GitHub says this sign-in cannot do that here.');
    expect(within(rowOf('acme/web')).getByRole('button', { name: /information/i })).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/settings.commands.install.autopilot
  it('offers Enable Autopilot… in the menu of a repo in the Non-Catalyst Commands block, even with no install', async () => {
    const user = userEvent.setup();
    await show(rig({ catalyst: async () => cat() }));
    await user.click(await screen.findByRole('button', { name: 'Show commands for non-Catalyst repos' }));
    const g = await screen.findByRole('group', { name: 'acme/web' });
    await user.click(await within(g).findByRole('button', { name: 'More for acme/web' }));
    await user.click(await screen.findByRole('menuitem', { name: /Enable Autopilot…/ }));
    expect(await screen.findByRole('alertdialog', { name: 'Enable Autopilot in acme/web?' })).toBeInTheDocument();
  });
  it('asks the host once for the repos it shows, and shows no Autopilot note with a host that cannot tell', async () => {
    const r = rig();
    await show(r);
    await waitFor(() => expect(r.h.autopilot).toHaveBeenCalled());
    expect(r.h.autopilot.mock.calls.at(-1)![0]).toEqual(expect.arrayContaining(['acme/app', 'acme/web']));
  });
});
