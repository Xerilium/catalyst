import { describe, expect, it } from 'vitest';
import { fixRows, noteFix } from '../src/noteFix';

const note = (text: string, id = 'hist:1:merge', repo = 'acme/app') => ({ id, text, key: `${repo}#7`, state: 'info' as const });

// @req FR:reactor/chat/read.activity.fix
describe('the fix a note of the chat offers', () => {
  it.each([
    ['Not merged yet: Checks failed: CI / Test.', 'Fix checks', 'CI / Test'],
    ['Not merged yet: 2 review threads are still open.', 'Sweep', '/catalyst:pr-sweep 7'],
    ['Not merged yet: A reviewer asked for changes.', 'Sweep', '/catalyst:pr-sweep 7'],
    ['Not merged yet: It needs a clean PR loop on the latest commit.', 'Loop', '/catalyst:pr-loop 7'],
    ['Not merged yet: GitHub is blocking it, likely a missing required check or review.', 'Find blocker', 'blocks the merge'],
    ['Not merged yet: It has merge conflicts.', 'Rebase', 'Rebase'],
    ['Reactor kept the worktree of acme/app#7: it has uncommitted changes.', 'Commit and push', 'uncommitted'],
    ['Reactor kept the worktree of acme/app#7: it has commits that are not pushed. This run works in a new one.', 'Push commits', 'not pushed'],
  ])('%s', (text, label, part) => {
    expect(noteFix(note(text))).toMatchObject({ label, prompt: expect.stringContaining(part) });
  });
  it('adds a missing WIP label with no agent', () => {
    expect(noteFix(note('acme/app has no “Status: WIP” label to warn other agents off a PR. Reactor works without it.'))).toEqual({ label: 'Add label', post: '/api/driver/wip-label/acme/app' });
  });
  it('offers nothing for what only a person or time can settle', () => {
    for (const t of ["Not merged yet: It needs a code owner's approval.", 'Not merged yet: It needs more approvals.', 'Not merged yet: Waiting for checks to finish: CI / Test.', 'Merge waits: PR is still being worked on.', 'Refresh', 'Held: You have a draft review, so no AI action runs until you publish or delete it']) expect(noteFix(note(t)), t).toBeUndefined();
  });
  it('marks Loop, so it asks what a Loop costs', () => {
    expect(noteFix(note('Not merged yet: It needs a clean PR loop on the latest commit.'))).toMatchObject({ label: 'Loop', loop: true });
  });
  const threads = 'Not merged yet: 2 review threads are still open.';
  it('takes a merge button from the newest merge note only', () => {
    expect(fixRows([note(threads, 'a'), note("Not merged yet: It needs a code owner's approval.", 'b')]).size).toBe(0);
    expect([...fixRows([note(threads, 'a'), note('Not merged yet: Checks failed: CI.', 'b')]).keys()]).toEqual(['b']);
  });
  it.each(['Tried to merge it', 'Merged by Reactor'])('drops the merge button after "%s"', (text) => {
    expect(fixRows([note(threads, 'a'), note(text, 'b')]).size).toBe(0);
  });
  it('keeps a button that is not about the merge', () => {
    const label = 'acme/app has no “Status: WIP” label to warn other agents off a PR. Reactor works without it.';
    expect([...fixRows([note(label, 'a'), note(threads, 'b'), note('Tried to merge it', 'c')]).keys()]).toEqual(['a']);
  });
  it('puts one button on the newest note of each fix only', () => {
    const t = 'Not merged yet: A reviewer asked for changes.';
    expect([...fixRows([note(t, 'a'), note('Refresh', 'b'), note(t, 'c')]).keys()]).toEqual(['c']);
  });
});
