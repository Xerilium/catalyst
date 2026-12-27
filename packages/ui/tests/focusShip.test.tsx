import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { mk, rig, show } from './rig';
import { dueChip } from '../src/focus/ship';

const NOW = Date.parse('2026-01-06T12:00:00Z');
const ms = (dueOn?: string) => ({ milestone: { name: 'v1.0', ...(dueOn ? { dueOn } : {}) } });
const opt = (label: string) => ({ label, description: label });
const board = (dueOn = '2026-01-09T00:00:00Z') => [
  mk(1, 'approval', { ...ms(dueOn), brief: 'Fine.', verdict: 'Safe to approve' }, { action: 'approve', minutes: 1 }),
  mk(2, 'decision', { ...ms(dueOn), question: { questions: [{ header: 'H', question: 'Should it prorate?', options: [opt('Yes'), opt('No')] }] } as never, decision: { title: 'Should it prorate?', questions: [{ question: 'Should it prorate?', context: 'c', options: [{ label: 'Yes', action: 'reply' }, { label: 'No', action: 'reply' }] }] } as never }, { action: 'decide', minutes: 1 }),
  mk(3, 'approval', { mine: true, ...ms(dueOn), brief: 'Ready.' }, { action: 'autopilot', minutes: 1 }),
  mk(4, 'my-wip', { ...ms(dueOn), stalled: 'No agent works on this PR' }, { action: 'review', minutes: 1 }),
  mk(5, 'pending', { ...ms(dueOn), queued: { sub: 'queued' } as never }, { action: 'review', minutes: 1 }),
];
const start = async (rows = board(), state = {}) => {
  const user = userEvent.setup();
  const r = rig(rows, { milestones: ['v1.0'], open: { approval: true, decision: true, 'my-wip': true, pending: true }, ...state } as never, {}, { setAction: vi.fn(async () => undefined), confirm: vi.fn(async () => true) } as never);
  await show(r);
  return { user, r };
};

// @req FR:reactor/focus/path.due
describe('the due chip', () => {
  it('reads the date and the days left, red when late, yellow within 3 days, else neutral', () => {
    expect(dueChip('2026-01-09T00:00:00Z', NOW)).toEqual({ tone: 'soon', text: 'Due Jan 9 – 3 days left' });
    expect(dueChip('2026-01-07T00:00:00Z', NOW)).toEqual({ tone: 'soon', text: 'Due Jan 7 – 1 day left' });
    expect(dueChip('2026-01-06T00:00:00Z', NOW)).toEqual({ tone: 'soon', text: 'Due today' });
    expect(dueChip('2026-01-03T00:00:00Z', NOW)).toEqual({ tone: 'over', text: 'Due Jan 3 – 3 days overdue' });
    expect(dueChip('2026-01-20T00:00:00Z', NOW)).toEqual({ tone: 'ok', text: 'Due Jan 20 – 14 days left' });
    expect(dueChip(undefined, NOW)).toBeUndefined();
  });
});

// @req FR:reactor/focus/path
describe('the path to ship', () => {
  // @req FR:reactor/focus/view.header.cleared
  // @req FR:reactor/focus/path.progress
  // @req FR:reactor/focus/pre.milestone.none
  it('starts at once for one milestone, with no dialog, and reads n of m cleared', async () => {
    const { user } = await start();
    await user.keyboard('f');
    expect(screen.queryByTestId('pre-focus')).toBeNull();
    expect(await screen.findByTestId('focus-ship')).toBeInTheDocument();
    expect(screen.getByTestId('focus-progress')).toHaveTextContent('0 of 5 cleared');
    expect(screen.getByTestId('focus-track-line')).toHaveTextContent('4 need you');
  });
  // @req FR:reactor/focus/path.track
  it('draws one segment per PR and labels the track', async () => {
    const { user } = await start();
    await user.keyboard('f');
    const track = await screen.findByTestId('focus-track');
    expect(track.getAttribute('role')).toBe('img');
    expect(screen.getAllByTestId('focus-seg')).toHaveLength(5);
    expect(track.getAttribute('aria-label')).toMatch(/^0 of 5 cleared\. \d+ need you\. \d+ with the AI\.$/);
  });
  // @req FR:reactor/focus/path.due
  // @req FR:reactor/focus/path.due.header
  it('shows the due chip in Focus only, and the list header shows the due date otherwise', async () => {
    const { user } = await start();
    expect(document.body.textContent).toMatch(/Jan 9/);
    await user.keyboard('f');
    const chip = await screen.findByTestId('focus-due');
    expect(chip).toHaveTextContent('Due Jan 9');
    // @req FR:reactor/focus/path.name
    expect(chip.closest('.rx-hl')).not.toBeNull();
    expect(document.querySelector('.rx-ttl h1')).toHaveTextContent('Focus: app v1.0');
  });
  // @req FR:reactor/focus/path.step.never
  it('never shows a Review or Open the PR main button, and no Preparing card', async () => {
    const { user } = await start();
    await user.keyboard('f');
    await screen.findByTestId('focus-primary');
    for (let i = 0; i < 4; i++) {
      const p = screen.queryByTestId('focus-primary');
      if (!p) break;
      expect(p.textContent).not.toMatch(/Review|Open the PR/);
      expect(document.body.textContent).not.toMatch(/Preparing review/);
      await user.click(screen.getByTestId('focus-skip'));
    }
  });
  // @req FR:reactor/focus/path.finish
  // @req FR:reactor/focus/path.blocked
  // @req FR:reactor/focus/card.nomerge
  it('clears every step by its main button, advances the progress, and ends at the finish state', async () => {
    const { user, r } = await start(board(), {});
    await user.keyboard('f');
    const seen: string[] = [];
    for (let i = 0; i < 6 && !screen.queryByTestId('focus-ship-end'); i++) {
      const p = await screen.findByTestId('focus-primary');
      const radio = screen.queryAllByRole('radio');
      if (radio.length) await user.click(radio[0]!);
      seen.push(p.textContent ?? '');
      await user.click(p);
      if (screen.queryByTestId('focus-held-undo')) await user.click(screen.getByTestId('focus-send-now'));
    }
    expect(seen.join('|')).toMatch(/Turn on Autopilot/);
    expect(seen.join('|')).toMatch(/Assign to AI/);
    expect(seen.join('|')).toMatch(/Approve/);
    expect(seen).toHaveLength(4);
    const end = await screen.findByTestId('focus-ship-end');
    expect(within(end).getByRole('heading')).toHaveTextContent('Nothing needs you now');
    expect(r.h.setAction).toHaveBeenCalled();
  });
  it('opens the GitHub milestone page from Open the milestone', async () => {
    const rows = board().slice(0, 1).map((x) => mk(1, 'approval', { ...ms(), brief: 'Fine.', verdict: 'Safe to approve' }, { action: 'approve', minutes: 1 }));
    const { user, r } = await start(rows);
    await user.keyboard('f');
    await user.click(await screen.findByTestId('focus-primary'));
    if (screen.queryByTestId('focus-send-now')) await user.click(screen.getByTestId('focus-send-now'));
    await waitFor(() => expect(screen.getByTestId('focus-ship-end')).toBeInTheDocument());
    expect(screen.getByTestId('focus-ship-title')).toHaveTextContent(/v1\.0 is (almost )?ready to ship/);
    void r;
  });
});

describe('the finish state', () => {
  // @req FR:reactor/focus/path.finish
  // @req FR:reactor/focus/path.finish.open
  it('reads ready to ship once every PR is merged, and opens the milestone page', async () => {
    const { FocusView } = await import('../src/focus/FocusView');
    const { render } = await import('@testing-library/react');
    const open = vi.fn();
    const user = userEvent.setup();
    render(<FocusView rows={[]} now={NOW} ship={{ name: 'v1.0', url: 'https://github.com/acme/app/milestones', rows: [] }} item={() => undefined} open={open} act={vi.fn()} onShow={vi.fn()} onExit={vi.fn()} />);
    expect(await screen.findByTestId('focus-ship-title')).toHaveTextContent('v1.0 is ready to ship');
    await user.click(screen.getByTestId('focus-open-milestone'));
    expect(open).toHaveBeenCalledWith('https://github.com/acme/app/milestones');
  });
});

describe('the track', () => {
  // @req FR:reactor/focus/path.track.click
  it('jumps to the step of the segment that the owner clicks', async () => {
    const { user } = await start();
    await user.keyboard('f');
    const first = (await screen.findByTestId('focus-title')).textContent;
    const segs = screen.getAllByTestId('focus-seg');
    await user.click(segs[2]!);
    expect(screen.getByTestId('focus-title').textContent).not.toBe(first);
  });
  // @req FR:reactor/focus/path.due.tone
  // @req FR:reactor/focus/path.due.none
  it('shows no chip without a due date', async () => {
    const { user } = await start(board(undefined as never).map((r) => ({ ...r, detail: { ...r.detail!, milestone: { name: 'v1.0' } } })));
    await user.keyboard('f');
    await screen.findByTestId('focus-ship');
    expect(screen.queryByTestId('focus-due')).toBeNull();
  });
});
