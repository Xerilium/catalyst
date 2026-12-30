import { describe, expect, it } from 'vitest';
import { fixRows, noteFix } from '../src/noteFix';

const note = (text: string, id = 'hist:1:merge', repo = 'acme/app') => ({ id, text, key: `${repo}#7`, state: 'info' as const });

// @req FR:reactor/chat/read.activity.fix
describe('the fix a note of the chat offers', () => {
  it.each([
    ['Merge waits: PR has a failed or running check: CI / Test (failed).', 'Fix checks', 'CI / Test'],
    ['Merge waits: PR has 2 unresolved review threads.', 'Sweep', '/catalyst:pr-sweep 7'],
    ['Merge waits: PR has requested changes.', 'Sweep', '/catalyst:pr-sweep 7'],
    ['Merge waits: PR needs a clean pr-loop: no "passed" comment for abc1234.', 'Loop', '/catalyst:pr-loop 7'],
    ["Merge waits: PR can't merge yet (merge state: blocked).", 'Find blocker', 'blocks the merge'],
    ['Merge waits: PR can\'t merge yet (merge state: dirty).', 'Rebase', 'Rebase'],
    ['Reactor kept the worktree of acme/app#7: it has uncommitted changes.', 'Commit and push', 'uncommitted'],
    ['Reactor kept the worktree of acme/app#7: it has commits that are not pushed. This run works in a new one.', 'Push commits', 'not pushed'],
  ])('%s', (text, label, part) => {
    expect(noteFix(note(text))).toMatchObject({ label, prompt: expect.stringContaining(part) });
  });
  it('adds a missing WIP label with no agent', () => {
    expect(noteFix(note('acme/app has no Status: WIP label. Reactor works without it; the label keeps other agents off a PR.'))).toEqual({ label: 'Add label', post: '/api/driver/wip-label/acme/app' });
  });
  it('offers nothing for what only a person or time can settle', () => {
    for (const t of ["Merge waits: PR needs a code owner's approval.", 'Merge waits: PR needs more approvals.', 'Merge waits: PR has a failed or running check: CI / Test (running).', 'Merge waits: PR is still being worked on.', 'Refresh', 'Held: You have a draft review, so no AI action runs until you publish or delete it']) expect(noteFix(note(t)), t).toBeUndefined();
  });
  it('marks Loop, so it asks what a Loop costs', () => {
    expect(noteFix(note('Merge waits: PR needs a clean pr-loop: no "passed" comment.'))).toMatchObject({ label: 'Loop', loop: true });
  });
  const threads = 'Merge waits: PR has 2 unresolved review threads.';
  it('takes a merge button from the newest merge note only', () => {
    expect(fixRows([note(threads, 'a'), note("Merge waits: PR needs a code owner's approval.", 'b')]).size).toBe(0);
    expect([...fixRows([note(threads, 'a'), note('Merge waits: PR has a failed or running check: CI (failed).', 'b')]).keys()]).toEqual(['b']);
  });
  it.each(['Catalyst ran the merge step', 'Merged by Reactor'])('drops the merge button after "%s"', (text) => {
    expect(fixRows([note(threads, 'a'), note(text, 'b')]).size).toBe(0);
  });
  it('keeps a button that is not about the merge', () => {
    const label = 'acme/app has no Status: WIP label. Reactor works without it.';
    expect([...fixRows([note(label, 'a'), note(threads, 'b'), note('Catalyst ran the merge step', 'c')]).keys()]).toEqual(['a']);
  });
  it('puts one button on the newest note of each fix only', () => {
    const t = 'Merge waits: PR has requested changes.';
    expect([...fixRows([note(t, 'a'), note('Refresh', 'b'), note(t, 'c')]).keys()]).toEqual(['c']);
  });
});
