import { describe, expect, it } from 'vitest';
import { approveAgain, botPr } from '../src/rules';
import { boardGroupOf as groupOf } from '../src/board';
import { validActionsOf } from '../src/valid';
import type { QueueRow } from '../src/schema';
import { HEAD, ctx, policy, pr } from './helpers';

const bot = (over: Parameters<typeof pr>[0] = {}) => pr({ author: 'dependabot[bot]', ...over });
const me = ctx().user;
const review = (commitOid: string, state = 'APPROVED') => ({ author: me, state, commitOid }) as never;
const took = (p: ReturnType<typeof pr>) => ctx({ adopted: new Set([`${p.repo}#${p.number}`.toLowerCase()]) });
const autopilot = [policy().labels.autopilot];
const row = (detail: object): QueueRow => ({ repo: 'o/r', number: 1, detail }) as never;

describe('a bot PR', () => {
  // @req FR:reactor/queue/rows.bot
  it('is one a bot wrote, never one of a person', () => {
    expect(botPr(bot(), ctx())).toBe(true);
    expect(botPr(pr({ author: 'dependabot-fan' }), ctx())).toBe(false);
  });

  // @req FR:reactor/queue/valid.bot
  it('offers Approve and merge and Approve, never Autopilot, adopted or not', () => {
    for (const mine of [false, true]) {
      const v = validActionsOf(row({ bot: true, mine }));
      expect(v).toEqual(expect.arrayContaining(['approve', 'approve-merge']));
      expect(v).not.toContain('autopilot');
      expect(v).not.toContain('loop-autopilot');
    }
    expect(validActionsOf(row({ mine: false }))).not.toContain('approve-merge');
  });

  // @req FR:reactor/queue/rows.bot.approve-again
  it('asks to approve again after a push to a PR the owner took over', () => {
    const moved = bot({ labels: autopilot, reviews: [review('0000000')] });
    expect(approveAgain(moved, took(moved))).toBe(true);
    expect(groupOf(moved, took(moved), { snoozed: false })).toBe('approval');
    const current = bot({ labels: autopilot, reviews: [review(HEAD)] });
    expect(approveAgain(current, took(current))).toBe(false);
    expect(approveAgain(moved, ctx())).toBe(false);
  });
});
