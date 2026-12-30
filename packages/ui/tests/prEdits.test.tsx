/** The milestone submenu and the Blocks… dialog of a PR. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { BlockChoices } from '@xerilium/catalyst-queue/schema';
import type { QueueHost } from '../src';
import { host, list, mk, rowOf, show } from './queueRig';

const rows = list([mk(1, 'approval', {}, { milestone: { name: 'v1' } }), mk(2, 'approval')]);
const milestones = [{ number: 1, title: 'v1', dueOn: '2027-01-01T12:00:00Z' }, { number: 2, title: 'v2' }];
const choices: BlockChoices = { milestone: 'v1', choices: [
  { number: 2, title: 'Two', waits: true, inMilestone: true },
  { number: 3, title: 'Three', waits: false, inMilestone: true },
  { number: 4, title: 'Four', waits: false, locked: 'cycle', inMilestone: true },
  { number: 5, title: 'Five', waits: false },
] };

const rig = (over: Partial<QueueHost> = {}) => host(rows, {
  setAction: vi.fn(async () => undefined),
  milestones: vi.fn(async () => milestones),
  setMilestone: vi.fn(async () => ({ message: 'Set.' })),
  blockChoices: vi.fn(async () => choices),
  setBlocks: vi.fn(async () => ({ message: 'Saved.' })),
  state: vi.fn(async () => ({ open: { approval: true } })),
  ...over,
});
type User = ReturnType<typeof userEvent.setup>;
const openMenu = async (user: User, n: number) => user.click(within(rowOf(n)).getByRole('button', { name: 'Action' }));
const openMilestones = async (user: User, n: number) => {
  await openMenu(user, n);
  await user.click(screen.getByRole('menuitem', { name: 'Milestone' }));
  await screen.findByRole('menuitemradio', { name: 'v2' });
};

describe('the Milestone submenu', () => {
  // @req FR:reactor/board-page/act.milestone
  it('lists the milestones with the current one checked, then New milestone, then Remove last', async () => {
    const user = userEvent.setup();
    const { h } = await show(rig());
    await openMilestones(user, 1);
    expect(screen.getByRole('menuitemradio', { name: 'v1' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('menuitemradio', { name: 'v2' })).toHaveAttribute('aria-checked', 'false');
    const names = screen.getAllByRole('menuitem').map((x) => x.textContent);
    expect(names.slice(-2)).toEqual(['New milestone…', 'Remove milestone']);
    expect(h.milestones).toHaveBeenCalledWith('acme/app');
  });
  // @req FR:reactor/board-page/act.milestone
  it('leaves Remove out of a PR with no milestone, and sends the pick', async () => {
    const user = userEvent.setup();
    const { h } = await show(rig());
    await openMilestones(user, 2);
    expect(screen.queryByRole('menuitem', { name: 'Remove milestone' })).toBeNull();
    await user.click(screen.getByRole('menuitemradio', { name: 'v2' }));
    await waitFor(() => expect(h.setMilestone).toHaveBeenCalledWith('acme/app#2', { number: 2 }));
  });
  // @req FR:reactor/board-page/act.milestone.new
  it('asks for a title and a due date for a new milestone', async () => {
    const user = userEvent.setup();
    const { h } = await show(rig());
    await openMilestones(user, 2);
    await user.click(screen.getByRole('menuitem', { name: 'New milestone…' }));
    const create = await screen.findByRole('button', { name: 'Create' });
    expect(create).toBeDisabled();
    await user.type(screen.getByRole('textbox', { name: 'Title' }), 'v3');
    await user.type(screen.getByLabelText('Due date (optional)'), '2027-02-01');
    await user.click(create);
    expect(h.setMilestone).toHaveBeenCalledWith('acme/app#2', { title: 'v3', dueOn: '2027-02-01' });
  });
  // @req FR:reactor/board-page/act.milestone.optimistic
  it('shows the pick at once, then goes back with a plain error', async () => {
    const user = userEvent.setup();
    let fail: (e: Error) => void = () => undefined;
    await show(rig({ setMilestone: vi.fn(() => new Promise<{ message: string }>((_, r) => { fail = r; })) }));
    await openMilestones(user, 1);
    await user.click(screen.getByRole('menuitemradio', { name: 'v2' }));
    // While it saves, the submenu takes no second pick.
    await openMenu(user, 1);
    expect(screen.getByRole('menuitem', { name: 'Milestone' })).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Escape}');
    fail(new Error('GitHub says this sign-in cannot do that here.'));
    expect(await screen.findByText(/GitHub says this sign-in cannot do that here\./)).toBeInTheDocument();
    await openMilestones(user, 1);
    expect(screen.getByRole('menuitemradio', { name: 'v1' })).toHaveAttribute('aria-checked', 'true');
  });
});

describe('Blocks…', () => {
  const open = async (user: User) => {
    await openMenu(user, 1);
    await user.click(screen.getByRole('menuitem', { name: 'Blocks…' }));
    await screen.findByRole('checkbox', { name: /Two/ });
  };
  const box = (name: RegExp) => screen.getByRole('checkbox', { name });
  // @req FR:reactor/board-page/act.blocks
  // @req FR:reactor/board-page/act.blocks.locked
  // @req FR:reactor/board-page/act.blocks.save
  it('checks the current ones, locks a cycle, and sends only the changes', async () => {
    const user = userEvent.setup();
    const { h } = await show(rig());
    await open(user);
    expect(box(/Two/)).toBeChecked();
    expect(box(/Four/)).toBeDisabled();
    expect(screen.getByText('Would make a loop')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.click(box(/Two/));
    await user.click(box(/Five/));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(h.blockChoices).toHaveBeenCalledWith('acme/app#1', 'blocks');
    expect(h.setBlocks).toHaveBeenCalledWith('acme/app#1', 'blocks', { add: [5], remove: [2] });
    expect(await screen.findByText(/Saved\./)).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/act.blocks
  // @req FR:reactor/board-page/act.blocks.all
  it('searches, and picks all of the milestone or of the repo without the locked ones', async () => {
    const user = userEvent.setup();
    const { h } = await show(rig());
    await open(user);
    await user.type(within(screen.getByRole('alertdialog')).getByRole('searchbox', { name: 'Search PRs' }), 'thr');
    expect(screen.queryByRole('checkbox', { name: /Five/ })).toBeNull();
    await user.clear(within(screen.getByRole('alertdialog')).getByRole('searchbox', { name: 'Search PRs' }));
    await user.click(screen.getByRole('button', { name: 'All in this milestone' }));
    expect(box(/Three/)).toBeChecked();
    expect(box(/Five/)).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'All in this repo' }));
    expect(box(/Five/)).toBeChecked();
    expect(box(/Four/)).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(h.setBlocks).not.toHaveBeenCalled();
  });
});

describe('Blocked by…', () => {
  // @req FR:reactor/board-page/act.blocks
  it('comes before Blocks…, and saves what this PR waits on', async () => {
    const user = userEvent.setup();
    const { h } = await show(rig());
    await openMenu(user, 1);
    const names = screen.getAllByRole('menuitem').map((x) => x.textContent);
    expect(names.indexOf('Blocked by…')).toBeLessThan(names.indexOf('Blocks…'));
    await user.click(screen.getByRole('menuitem', { name: 'Blocked by…' }));
    expect(await screen.findByRole('alertdialog', { name: 'PRs that app 1 waits on' })).toBeInTheDocument();
    await user.click(await screen.findByRole('checkbox', { name: /Five/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(h.blockChoices).toHaveBeenCalledWith('acme/app#1', 'blockedBy');
    expect(h.setBlocks).toHaveBeenCalledWith('acme/app#1', 'blockedBy', { add: [5], remove: [] });
  });
});
