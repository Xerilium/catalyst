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
/** Opens the folded Catalyst repo health block, and returns its Autopilot section once the host answered. */
const health = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Show Catalyst repo health' }));
  return screen.findByRole('region', { name: 'Autopilot not available' });
};
const enable = (root: HTMLElement, repo: string) => within(within(root).getByText(repo).closest('.rx-srow') as HTMLElement).getByRole('button', { name: 'Enable Autopilot…' });

beforeEach(() => localStorage.clear());

describe('Autopilot in Settings', () => {
  /**
   * @req FR:reactor/board-page/settings.health.autopilot
   * @req FR:reactor/board-page/settings.health
   */
  it('lists only the repos without the Autopilot label in the Catalyst repo health block, with Enable Autopilot… and the tip on the section', async () => {
    const user = userEvent.setup();
    await show(rig({ catalyst: async () => cat() }));
    await waitFor(() => expect(screen.getByTestId('health-summary')).toHaveTextContent('1 without Catalyst · 1 without Autopilot'));
    const ap = await health();
    expect(within(ap).getByText('acme / web')).toBeInTheDocument();
    expect(within(ap).queryByText('acme / app')).toBeNull();
    expect(enable(ap, 'acme / web').querySelector('svg')).not.toBeNull();
    await user.hover(within(ap.querySelector('.rx-catf') as HTMLElement).getByRole('button', { name: /information/i }));
    expect(await screen.findByText(TIP)).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/settings.health.autopilot */
  it('shows no Autopilot state or action in Collections', async () => {
    const user = userEvent.setup();
    const r = rig({ catalyst: async () => cat() });
    await show(r);
    await waitFor(() => expect(r.h.autopilot).toHaveBeenCalled());
    expect(within(rowOf('acme/web')).queryByRole('button', { name: /information/i })).toBeNull();
    expect(screen.queryByText(OFF)).toBeNull();
    await user.click(within(rowOf('acme/web')).getByRole('button', { name: 'More for acme/web' }));
    await screen.findAllByRole('menuitem');
    expect(screen.queryByRole('menuitem', { name: /Autopilot/ })).toBeNull();
  });
  /**
   * @req FR:reactor/board-page/settings.autopilot.enable.confirm
   * @req FR:reactor/board-page/settings.autopilot.enable.done
   */
  it('shows the label it creates and creates nothing until the owner confirms, then treats the repo as supporting Autopilot', async () => {
    const user = userEvent.setup();
    const r = rig({ catalyst: async () => cat() });
    await show(r);
    const ap = await health();
    await user.click(enable(ap, 'acme / web'));
    let dlg = await screen.findByRole('alertdialog', { name: 'Enable Autopilot in acme/web?' });
    expect(dlg).toHaveTextContent('Status: 🤖 Autopilot');
    expect(dlg).toHaveTextContent('#000000');
    expect(dlg).toHaveTextContent('AI drives this PR to merge, escalating only decisions');
    expect(dlg).toHaveTextContent('No AI is used');
    await user.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(r.enableAutopilot).not.toHaveBeenCalled();
    await user.click(enable(ap, 'acme / web'));
    dlg = await screen.findByRole('alertdialog', { name: 'Enable Autopilot in acme/web?' });
    await user.click(within(dlg).getByRole('button', { name: 'Add label' }));
    expect(r.enableAutopilot).toHaveBeenCalledWith('acme/web');
    expect(await screen.findByText('Added the Autopilot label to acme/web.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Autopilot not available' })).toBeNull());
  });
  // @req FR:reactor/board-page/settings.autopilot.enable.done
  it('shows the reason when the label cannot be created, and keeps the repo in the list', async () => {
    const user = userEvent.setup();
    await show(rig({ catalyst: async () => cat(), enableAutopilot: vi.fn(async () => { throw new Error('GitHub says this sign-in cannot do that here.'); }) }));
    const ap = await health();
    await user.click(enable(ap, 'acme / web'));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Add label' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not add the Autopilot label to acme/web: GitHub says this sign-in cannot do that here.');
    expect(enable(ap, 'acme / web')).toBeInTheDocument();
  });
  it('asks the host once for the repos it shows', async () => {
    const r = rig({ catalyst: async () => cat() });
    await show(r);
    await waitFor(() => expect(r.h.autopilot).toHaveBeenCalled());
    expect(r.h.autopilot.mock.calls.at(-1)![0]).toEqual(expect.arrayContaining(['acme/app', 'acme/web']));
  });
  /** @req FR:reactor/board-page/settings.health.autopilot */
  it('lists no repo without Autopilot when the host cannot add the label', async () => {
    await show(rig({ catalyst: async () => cat(), enableAutopilot: undefined }));
    await waitFor(() => expect(screen.getByTestId('health-summary')).toHaveTextContent('1 without Catalyst'));
    expect(screen.getByTestId('health-summary')).not.toHaveTextContent(/Autopilot/);
  });
});
