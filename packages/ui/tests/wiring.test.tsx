import { readFileSync, readdirSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageState } from '@xerilium/catalyst-queue/schema';
import { QueuePage, type PaneEvent, type PaneState, type QueueHost } from '../src';
import { milestoneChips, milestoneMenu } from '../src/board';
import { list, mk, NOW, ready, rig, show } from './rig';

afterEach(cleanup);

const pr = (n: number, name: string, extra = {}) => mk(n, 'approval', { milestone: { name }, ...extra } as never, { action: 'approve', minutes: 1 });
const names = ['v0.10', 'v0.9', 'v0.4.3', 'v1.0'];
const ordered = ['v0.4.3', 'v0.9', 'v0.10', 'v1.0'];

// @req FR:reactor/board-page/filter.milestone.menu.sort
describe('the one order of milestones', () => {
  it('orders the chips, the menu, and the Start Focus dialog the same way', async () => {
    const user = userEvent.setup();
    await show(rig(names.map((n, i) => pr(i + 1, n)), { open: { approval: true } } as never));
    const rows = names.map((n, i) => pr(i + 1, n));
    const sel = { repos: [], milestones: [], search: '', needs: false, pinned: false };
    expect(milestoneChips(rows, sel).map((c) => c.name)).toEqual(ordered);
    expect(milestoneMenu(milestoneChips([...rows].reverse(), sel)).map((c) => c.name)).toEqual(ordered);
    await user.click(screen.getByTestId('focus-start'));
    const dlg = await screen.findByTestId('pre-focus');
    const boxes = within(dlg).getAllByRole('checkbox').map((c) => /v[\d.]+/.exec(c.getAttribute('aria-label') ?? c.closest('label')?.textContent ?? c.parentElement?.textContent ?? '')?.[0]);
    expect(boxes.filter(Boolean)).toEqual(ordered);
  });
  it('has no other sort of milestones in the source', () => {
    const bad: string[] = [];
    for (const f of readdirSync('src', { recursive: true }) as string[]) {
      if (!/\.tsx?$/.test(f) || f === 'board.ts') continue;
      readFileSync(`src/${f}`, 'utf8').split('\n').forEach((l, i) => { if (/milestone/i.test(l) && /\.sort\(|localeCompare/.test(l) && !/compare(Aliases?)?Milestones?|compareAliasMilestone/.test(l)) bad.push(`${f}:${i + 1}`); });
    }
    expect(bad).toEqual([]);
  });
});

// @req FR:reactor/focus/enter.button.leave
describe('Leave focus in every mode of Focus', () => {
  const rows = () => [pr(1, 'v1'), pr(2, 'v2'), mk(3, 'approval', {}, { action: 'approve', minutes: 1 })];
  const leave = () => screen.getByTestId('focus-leave');
  it('shows in Focus on every repo, after the questions, on one milestone, and on a group', async () => {
    const user = userEvent.setup();
    // The whole board, through the questions.
    await show(rig(rows(), { open: { approval: true } } as never));
    await user.click(screen.getByTestId('focus-start'));
    await user.click(await screen.findByTestId('pre-start'));
    await screen.findByTestId('focus-view');
    expect(leave()).toBeVisible();
    await user.click(leave());
    await waitFor(() => expect(screen.queryByTestId('focus-view')).toBeNull());
    cleanup();
    // One milestone.
    await show(rig(rows(), { milestones: ['v1'], open: { approval: true } } as never));
    await user.click(screen.getByTestId('focus-start'));
    await screen.findByTestId('focus-view');
    expect(leave()).toBeVisible();
    cleanup();
    // One group, from its header.
    await show(rig(rows(), { open: { approval: true } } as never));
    await user.click(screen.getAllByRole('button', { name: /^Focus these/ })[0]!);
    await screen.findByTestId('focus-view');
    expect(leave()).toBeVisible();
  });
});

// @req FR:reactor/board-page/act.autopilot.once
describe('Autopilot is offered once, on the strip of the pane too', () => {
  const idle: PaneState = { url: '', title: '', loading: false, canBack: false, canForward: false };
  beforeEach(() => { localStorage.clear(); Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 }); fireEvent(window, new Event('resize')); });
  const open = async (applied: string[]) => {
    let push: (e: PaneEvent) => void = () => undefined;
    const rows = [mk(1, 'approval', { applied } as never, { action: 'approve', minutes: 1 })];
    const h = {
      queue: vi.fn(async () => list(rows)), subscribe: vi.fn(() => () => undefined), act: vi.fn(async () => undefined), open: vi.fn(), setAction: vi.fn(async () => undefined),
      state: vi.fn(async (next?: PageState) => next ?? {}),
      pane: { command: vi.fn(), onState: vi.fn((fn: (e: PaneEvent) => void) => { push = fn; return () => undefined; }) },
    } as unknown as QueueHost;
    const user = userEvent.setup();
    render(<QueuePage host={h} now={() => NOW} />);
    await ready();
    await user.click(screen.getByRole('link', { name: '1' }));
    await act(async () => push({ type: 'state', state: { ...idle, url: 'https://github.com/acme/app/pull/1' } }));
    return screen.getByRole('toolbar', { name: 'PR pane' });
  };
  it('shows the Autopilot button for a PR without it, and hides it for a PR that has it', async () => {
    const without = await open([]);
    expect(within(without).getByRole('button', { name: /Autopilot/ })).toBeInTheDocument();
    cleanup();
    const withIt = await open(['autopilot']);
    expect(within(withIt).queryByRole('button', { name: /Autopilot/ })).toBeNull();
  });
});
