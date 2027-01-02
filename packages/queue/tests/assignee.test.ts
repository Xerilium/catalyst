import { describe, expect, it } from 'vitest';
import { buildQueue } from '../src/queue';
import type { SavedActions } from '../src/schema';
import { ctx, pr } from './helpers';

const none: SavedActions = { actions: [], comments: [] };
const row = (p: ReturnType<typeof pr>, c = ctx()) => buildQueue([p], c, none).rows[0] ?? ({} as { group?: string; detail?: Record<string, unknown> });

const handed = (p: ReturnType<typeof pr>, login = 'dev') => ctx({ handedOff: new Map([[`${p.repo}#${p.number}`.toLowerCase(), login]]) });

// @req FR:reactor/queue/groups.handoff
describe('a GitHub assignee', () => {
  // @req FR:reactor/queue/rows.assignee
  it('asks for attention: it moves no PR, and shows on the row', () => {
    for (const p of [pr(), pr({ author: 'dev', requested: ['owner'] }), pr({ labels: ['Status: 🚧 WIP'] })]) {
      const assigned = row({ ...p, assignees: ['dev'] });
      expect(assigned.group).toBe(row(p).group);
      expect(assigned.detail).toMatchObject({ assignee: 'dev' });
      expect(assigned.detail?.handedOff).toBeUndefined();
    }
  });
  it('shows no name when the owner is among the assignees', () => {
    const r = row(pr({ assignees: ['dev', 'owner'] }));
    expect(r.detail?.assignee).toBeUndefined();
    expect(r.detail?.assignedToMe).toBe(true);
  });
  // @req FR:reactor/queue/groups.handoff.review
  it('puts a handed-off PR that waits on a review in Needs review, and in Waiting for the author once changes are asked', () => {
    const asked = pr({ requested: ['dev'] });
    expect(row(asked, handed(asked)).group).toBe('waiting-review');
    const changes = pr({ requested: ['dev'], reviews: [{ author: 'dev', state: 'CHANGES_REQUESTED' }] });
    expect(row(changes, handed(changes)).group).toBe('changes');
  });
  it('leaves a paused PR paused', () => {
    const p = pr({ labels: ['Status: ⏸️ Paused'] });
    expect(row(p, handed(p)).group).toBe('paused');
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
  it('holds whatever GitHub says the assignee is, until Assign back', () => {
    const p = pr({ author: 'dev2', requested: ['owner'], assignees: ['owner'] });
    expect(row(p, mark(p)).group).toBe('changes');
    expect(row(p, mark(p)).detail?.handedOff).toBe(true);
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
  it('keeps an adopted PR the owner own when another person is assigned', () => {
    expect(row(bot({ assignees: ['dev'] }), ctx({ policy: { owners: ['acme'], adoptBots: true } })).group).toBe('autopilot');
  });
});
