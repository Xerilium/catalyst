import { describe, expect, it } from 'vitest';
import { buildQueue } from '../src/queue';
import type { SavedActions } from '../src/schema';
import { ctx, pr } from './helpers';

const none: SavedActions = { actions: [], comments: [] };
const row = (p: ReturnType<typeof pr>, c = ctx()) => buildQueue([p], c, none).rows[0] ?? ({} as { group?: string; detail?: Record<string, unknown> });

// @req FR:reactor/queue/groups.assignee
describe('whose turn it is', () => {
  it('keeps a PR of the owner where it was when it is assigned to the owner, or to no one', () => {
    expect(row(pr({ assignees: ['owner'] })).group).toBe('autopilot');
    expect(row(pr()).group).toBe('autopilot');
  });
  // @req FR:reactor/queue/rows.assignee
  it('puts a PR with another person in Waiting, with the assignee on the row, whoever wrote it', () => {
    const mine = row(pr({ assignees: ['dev'] }));
    expect(mine.group).toBe('changes');
    expect(mine.detail).toMatchObject({ assignee: 'dev' });
    expect(mine.detail?.assignedToMe).toBeUndefined();
    expect(row(pr({ author: 'dev', requested: ['owner'], assignees: ['dev'] })).group).toBe('changes');
  });
  // @req FR:reactor/queue/groups.assignee.review
  it('puts a held PR that waits on a review in Needs review, and in Pending changes once changes are asked', () => {
    const asked = row(pr({ assignees: ['dev'], requested: ['dev'] }));
    expect(asked.group).toBe('waiting-review');
    expect(asked.detail?.assignee).toBe('dev');
    expect(row(pr({ assignees: ['dev'], requested: ['dev'], reviews: [{ author: 'dev', state: 'CHANGES_REQUESTED' }] })).group).toBe('changes');
  });
  it('takes the turn back when the owner is among the assignees', () => {
    const r = row(pr({ author: 'dev', requested: ['owner'], assignees: ['dev', 'owner'] }));
    expect(r.group).not.toBe('changes');
    expect(r.detail?.assignee).toBeUndefined();
    expect(r.detail?.assignedToMe).toBe(true);
  });
  it('leaves a paused PR paused', () => {
    expect(row(pr({ labels: ['Status: ⏸️ Paused'], assignees: ['dev'] })).group).toBe('paused');
  });
});

// @req FR:reactor/queue/groups.assignee.mark
describe('a hand-off mark', () => {
  const mark = (p: ReturnType<typeof pr>, login = 'dev') => ctx({ handedOff: new Map([[`${p.repo}#${p.number}`.toLowerCase(), login]]) });
  it('keeps the PR with the person when catalyst pr reset the assignee to the owner, and shows the person and the hand-off', () => {
    const p = pr();
    const r = row(p, mark(p));
    expect(r.group).toBe('changes');
    expect(r.detail).toMatchObject({ assignee: 'dev', handedOff: true });
  });
  it('ends when a human assigned a PR of another person to the owner and no longer to that person', () => {
    const p = pr({ author: 'dev2', requested: ['owner'], assignees: ['owner'] });
    expect(row(p, mark(p)).group).not.toBe('changes');
    expect(row(p, mark(p)).detail?.handedOff).toBeUndefined();
    const still = pr({ author: 'dev2', requested: ['owner'], assignees: ['owner', 'dev'] });
    expect(row(still, mark(still)).group).toBe('changes');
  });
  it('stays on a PR of the owner even when the assignee is the owner', () => {
    const p = pr({ assignees: ['owner'] });
    expect(row(p, mark(p)).detail?.handedOff).toBe(true);
  });
});

// @req FR:reactor/queue/rows.adopted
describe('adopted PRs', () => {
  const bot = (o = {}) => pr({ author: 'dependabot[bot]', requested: [], ...o });
  it('treats a bot PR in a repo of the owner as the owner own, and tags it', () => {
    const r = row(bot(), ctx({ policy: { owners: ['acme'], adoptBots: true } }));
    expect(r.group).toBe('autopilot');
    expect(r.detail).toMatchObject({ adopted: 'bot', mine: true });
  });
  it('does not adopt a bot PR when the policy says no, in a repo of someone else, or for a bot that is not listed', () => {
    expect(row(bot(), ctx({ policy: { owners: ['acme'], adoptBots: false } })).detail?.adopted).toBeUndefined();
    expect(row(bot({ repo: 'other/app' }), ctx({ policy: { owners: ['acme'], adoptBots: true } })).detail?.adopted).toBeUndefined();
    expect(row(bot({ author: 'some-bot[bot]' }), ctx({ policy: { owners: ['acme'], adoptBots: true } })).detail?.adopted).toBeUndefined();
  });
  // @req FR:reactor/queue/rows.adopted.fork
  it('does not adopt a bot PR from a fork, and matches a bot login with or without the suffix', () => {
    expect(row(bot({ fork: true }), ctx({ policy: { owners: ['acme'], adoptBots: true } })).detail?.adopted).toBeUndefined();
    expect(row(bot({ author: 'dependabot' }), ctx({ policy: { owners: ['acme'], adoptBots: true } })).detail?.adopted).toBe('bot');
  });
  it('adopts the PR of a person only when the owner marked it, never by policy', () => {
    const p = pr({ author: 'dev' });
    expect(row(p, ctx({ policy: { owners: ['acme'], adoptBots: true } })).detail?.adopted).toBeUndefined();
    const marked = row(p, ctx({ policy: { owners: ['acme'] }, adopted: new Set([`${p.repo}#${p.number}`.toLowerCase()]) }));
    expect(marked.detail?.adopted).toBe('bot');
  });
  it('lets an assignee that is another person take an adopted PR out of the owner turn', () => {
    expect(row(bot({ assignees: ['dev'] }), ctx({ policy: { owners: ['acme'], adoptBots: true } })).group).toBe('changes');
  });
});
