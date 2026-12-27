import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { cardActions } from '../src/focus/actions';
import { ActionMenu } from '../src/rows';
import { S } from '../src/strings';
import { mk } from './rig';
import './setup';

afterEach(cleanup);

const ALL = ['approve', 'request-changes', 'review', 'autopilot', 'sweep', 'assist', 'done', 'ready', 'comment', 'refresh', 'pin', 'blocker', 'priority', 'stretch', 'live', 'snooze', 'assign'] as never[];
const both = (t: string) => /approve/i.test(t) && /autopilot/i.test(t);
const labelsOf = (r: QueueRow, extra: Record<string, unknown> = {}) => {
  const c = cardActions({ ...r, detail: { ...r.detail, ...extra } } as QueueRow, false);
  return [c.primary, ...c.alternatives];
};

/** Approve is for the PR of someone else and Autopilot for the PR of the owner, never both. @req FR:reactor/focus/review.primary.exclusive */
describe('Approve and Autopilot never meet', () => {
  for (const verdict of ['Safe to approve', 'Approve', 'Request changes: breaks callers', undefined]) {
    for (const draft of [false, true]) {
      for (const [who, mine] of [['mine', true], ['others', false]] as const) {
        it(`on the Focus card of a ${who} ${draft ? 'draft ' : ''}PR with the verdict ${verdict ?? 'none'}`, () => {
          const r = mk(1, 'approval', { mine, draft, ...(verdict ? { verdict } : {}) }, { action: 'approve' });
          const ids = labelsOf(r).map((a) => a.id);
          expect(labelsOf(r).filter((a) => both(a.label)), 'a label with both words').toEqual([]);
          expect(labelsOf(r).every((a) => !('then' in a))).toBe(true);
          if (mine) { expect(ids).not.toContain('approve'); expect(ids).not.toContain('request-changes'); }
          else expect(ids).not.toContain('autopilot');
        });
      }
    }
  }
  it('follows the host list of valid actions, and never lets one card show both', () => {
    const r = mk(1, 'approval', { mine: false, verdict: 'Safe to approve' }, { action: 'approve', validActions: ['approve', 'autopilot', 'request-changes'] } as never);
    const a = labelsOf(r);
    expect(a[0]!.label).toBe('Approve');
    expect(a.filter((x) => both(x.label))).toEqual([]);
  });
  for (const [who, own] of [['mine', true], ['others', false]] as const) {
    for (const strip of [false, true]) {
      it(`in the ${strip ? 'strip' : 'row'} menu of a ${who} PR`, async () => {
        render(<ActionMenu labels={ALL} hasComment={false} onOpen={vi.fn()} onPick={vi.fn()} open own={own} canRequest strip={strip} />);
        if (strip) await userEvent.setup().click(screen.getAllByRole('button')[0]!);
        const texts = screen.queryAllByRole('menuitem').concat(screen.queryAllByRole('button')).map((e) => e.textContent ?? '');
        expect(texts.length, 'the menu shows').toBeGreaterThan(2);
        expect(texts.filter(both)).toEqual([]);
        if (own) expect(texts.some((t) => /^(Approve|Request changes)$/.test(t))).toBe(false);
        else expect(texts.some((t) => /^(Autopilot|Sweep)$/.test(t))).toBe(false);
      });
    }
  }
  it('has no string that names both', () => {
    expect(Object.entries(S).filter(([k, v]) => typeof v === 'string' && /^(act|focus|ask|chat).*/.test(k) && both(v) && !/^focusPlain|group|gdesc|needsMeTip/.test(k)).map(([k]) => k)).toEqual([]);
  });
});
