import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActionKind } from '@xerilium/catalyst-queue/schema';
import { ActionMenu } from '../src/rows';
import { LoopCostDialog, resetLoopConfirmed, loopConfirmed, loopNoteOff } from '../src/loopCost';
import { SplitAction } from '../src/splitAction';
import './setup';

afterEach(() => { cleanup(); resetLoopConfirmed(); });

const ALL = ['review', 'sweep', 'loop', 'loop-autopilot', 'autopilot', 'approve', 'request-changes', 'live', 'assist', 'snooze', 'hand-off', 'comment', 'pin', 'refresh'] as ActionKind[];
const both = (t: string) => /approve/i.test(t) && /autopilot/i.test(t);
const items = async (own: boolean, valid?: ActionKind[], strip = false) => {
  render(<ActionMenu labels={ALL as never} hasComment={false} onOpen={vi.fn()} onPick={vi.fn()} open own={own} canRequest strip={strip} {...(valid ? { valid } : {})} />);
  if (strip) await userEvent.setup().click(screen.getAllByRole('button')[0]!);
  return screen.getAllByRole('menuitem').map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim());
};

/** @req FR:reactor/actions/loop.menu */
describe('Review, Loop, and Loop then Autopilot in the menus', () => {
  for (const strip of [false, true]) {
    it(`lists the three on a PR of the owner, below Sweep and above Live test, in the ${strip ? 'strip' : 'row'} menu`, async () => {
      const t = await items(true, undefined, strip);
      const at = (s: string) => t.findIndex((x) => x.startsWith(s));
      expect(at('Review')).toBeGreaterThan(-1);
      expect(at('Loop')).toBeGreaterThan(-1);
      expect(at('Loop then Autopilot')).toBeGreaterThan(-1);
      if (!strip) expect(at('Sweep')).toBeLessThan(at('Review'));
      expect(at('Review')).toBeLessThan(at('Loop'));
      expect(at('Loop')).toBeLessThan(at('Live'));
      expect(t[at('Loop')]).toContain('Uses more tokens');
      expect(t[at('Loop then Autopilot')]).toContain('Adds Autopilot only if it ends clean');
      expect(t.filter(both)).toEqual([]);
      expect(t.some((x) => /^(Approve|Request changes)/.test(x))).toBe(false);
    });
    it(`hides Loop and Loop then Autopilot on a PR of someone else, in the ${strip ? 'strip' : 'row'} menu`, async () => {
      const t = await items(false, undefined, strip);
      expect(t.some((x) => /^Loop/.test(x))).toBe(false);
      expect(t.filter(both)).toEqual([]);
    });
  }
  it('shows only what the host lists as valid', async () => {
    const t = await items(true, ['review', 'loop']);
    expect(t.some((x) => /^Loop then Autopilot/.test(x))).toBe(false);
    expect(t.some((x) => /^LoopUses more tokens/.test(x))).toBe(true);
  });
});

/** @req FR:reactor/actions/loop.split */
describe('the split button of Review', () => {
  const rig = () => {
    const onPrimary = vi.fn(); const loop = vi.fn(); const both2 = vi.fn();
    render(<SplitAction group="Review options" more="More ways to review" label="Review" testId="sp" onPrimary={onPrimary}
      items={[{ id: 'loop', label: 'Loop', hint: 'Uses more tokens', onPick: loop }, { id: 'loop-autopilot', label: 'Loop then Autopilot', hint: 'Runs a loop. Adds Autopilot only if it ends clean.', onPick: both2 }]} />);
    return { onPrimary, loop, both2 };
  };
  it('is a group of a primary and a chevron, and the chevron always has a menu', async () => {
    rig();
    const g = screen.getByRole('group', { name: 'Review options' });
    expect(within(g).getAllByRole('button')).toHaveLength(2);
    await userEvent.setup().click(screen.getByRole('button', { name: 'More ways to review' }));
    const m = (await screen.findAllByRole('menuitem')).map((e) => e.textContent);
    expect(m).toEqual(['LoopUses more tokens', 'Loop then AutopilotRuns a loop. Adds Autopilot only if it ends clean.']);
    expect(m.filter((x) => both(x ?? ''))).toEqual([]);
  });
  it('runs Review on Enter and opens the menu on Alt+Down, and remembers nothing', async () => {
    const { onPrimary, loop } = rig();
    const user = userEvent.setup();
    screen.getByRole('button', { name: 'Review' }).focus();
    await user.keyboard('{Enter}');
    expect(onPrimary).toHaveBeenCalledTimes(1);
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    await user.click(await screen.findByRole('menuitem', { name: /^Loop Uses/ }));
    expect(loop).toHaveBeenCalledTimes(1);
    expect(onPrimary).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Review' })).toBeInTheDocument();
  });
});

/** @req FR:reactor/actions/loop.cost */
describe('the cost note of the first Loop', () => {
  it('says what a loop costs, starts on Start, and passes the Do not ask again choice', async () => {
    const onStart = vi.fn(); const onCancel = vi.fn();
    render(<LoopCostDialog onStart={onStart} onCancel={onCancel} />);
    const d = await screen.findByTestId('loop-cost');
    expect(d).toHaveTextContent(/uses more tokens/i);
    await userEvent.setup().click(within(d).getByLabelText("Don't ask again"));
    await userEvent.setup().click(within(d).getByRole('button', { name: 'Start' }));
    expect(onStart).toHaveBeenCalledWith(true);
    expect(loopConfirmed()).toBe(true);
  });
  it('cancels without confirming, and reads the host setting', async () => {
    const onStart = vi.fn(); const onCancel = vi.fn();
    render(<LoopCostDialog onStart={onStart} onCancel={onCancel} />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(onCancel).toHaveBeenCalled());
    expect(loopConfirmed()).toBe(false);
    expect(loopNoteOff({ 'queue.loop.confirm': 'false' })).toBe(true);
    expect(loopNoteOff({})).toBe(false);
  });
});

/** @req FR:reactor/actions/loop.menu */
describe('Loop in Focus More and in the activity feed', () => {
  it('puts Loop and Loop then Autopilot in More for a PR of the owner, after the alternatives, never as the primary, and not for others', async () => {
    const { cardActions } = await import('../src/focus/actions');
    const { mk } = await import('./rig');
    const mine = cardActions(mk(1, 'approval', { mine: true }, { action: 'approve', labelActions: ['autopilot'] }) as never, false);
    expect(mine.primary.id).not.toMatch(/^loop/);
    expect(mine.alternatives.slice(-2).map((a) => a.id)).toEqual(['loop', 'loop-autopilot']);
    expect([mine.primary, ...mine.alternatives].filter((a) => both(a.label))).toEqual([]);
    const others = cardActions(mk(2, 'approval', { mine: false }, { action: 'approve' }) as never, false);
    expect([others.primary, ...others.alternatives].some((a) => /loop/.test(a.id))).toBe(false);
    const listed = cardActions(mk(3, 'approval', { mine: true, validActions: ['review', 'loop'] } as never, { action: 'approve' }) as never, false);
    expect(listed.alternatives.some((a) => a.id === 'loop-autopilot')).toBe(false);
  });
  it('names the Loop of Loop then Autopilot a Loop in its first phase, and keeps host loop rows in the feed', async () => {
    const { visibleActivity } = await import('../src/chatActivity');
    const base = { ts: '2026-03-01T10:00:00Z', updated: '2026-03-01T10:00:00Z', actor: 'reactor', key: 'acme/app#1' };
    const rows = visibleActivity([{ ...base, id: 'a', kind: 'loop', text: 'Loop running', summary: 'Loop running', state: 'running' }, { ...base, id: 'b', kind: 'loop', text: 'Added Autopilot after a clean loop.', summary: 'Added Autopilot', state: 'done' }] as never, new Set());
    expect(rows.map((r) => r.summary)).toEqual(['Loop running', 'Added Autopilot']);
  });
});
