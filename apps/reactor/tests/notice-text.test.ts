import { describe, expect, it } from 'vitest';
import { noticeProblem, noticeRuleProblem, prNotice, plainNotice, noEcho } from '../src/host/driver/notice-text';
import { checkPath } from '../src/host/driver/guard';

// @req FR:reactor/board-page/notify.pr.short
describe('notice text rules', () => {
  it('prefixes a PR notice with the PR and no emoji', () => {
    expect(prNotice('FH 1228', 'Rebase failed. The AI needs your OK for one step.')).toBe('FH 1228: Rebase failed. The AI needs your OK for one step.');
    expect(prNotice(['FH 640', 'FH 641'], 'Rebase failed.')).toBe('FH 640, FH 641: Rebase failed.');
    expect(prNotice(['A 1', 'B 2', 'C 3'], 'Rebase failed.')).toBe('3 PRs: Rebase failed.');
  });
  it('shows a cut: a sentence that is too long ends with an ellipsis, never with a period', () => {
    const cut = plainNotice('one two three four five six seven eight nine ten eleven twelve thirteen fourteen');
    expect(cut).toBe('one two three four five six seven eight nine ten eleven twelve…');
    expect(noticeProblem(cut)).toBeUndefined();
  });
  it('drops paths and cuts long text at a word', () => {
    expect(plainNotice('Write /Users/me/.claude/projects/x was refused.')).not.toMatch(/\//);
    expect(noticeProblem(plainNotice('one two three four five six seven eight nine ten eleven twelve thirteen fourteen'))).toBeUndefined();
  });
  it('flags a path or a long text', () => {
    expect(noticeProblem('FH 1: Failed in /Users/me/x.')).toMatch(/path/);
    expect(noticeProblem('FH 1: a b c d e f g h i j k l m.')).toMatch(/words/);
    expect(noticeProblem('FH 1: Rebase failed. AI was refused a step.')).toBeUndefined();
  });
  it('holds every host notice template to the rules', () => {
    const texts = ['Cloud run stopped.', 'Status update failed.', 'Catalyst is not ready.', 'Rebase failed.', 'Rebase failed. The AI needs your OK for one step.', 'Review failed.', 'Answer failed.', 'Update failed.', 'Cloud session left no result.', 'Sign in expired. AI actions wait for sign-in.', 'Not signed in. AI actions wait for sign-in.', 'Runs are on hold.', 'AI actions cannot run.', 'The AI test failed.'];
    for (const t of texts) expect(noticeProblem(prNotice('FH 1', t)), t).toBeUndefined();
    for (const t of texts) expect(noticeProblem(t), t).toBeUndefined();
  });
});

// @req FR:reactor/board-page/notify.tone
// @req FR:reactor/board-page/notify.cta
describe('notice rules', () => {
  it('flags an emoji in the text', () => expect(noticeRuleProblem({ kind: 'info', text: '✅ FH 1: Done.', persistent: true })).toMatch(/emoji/));
  it('allows a warning or an error only with an action the owner can take', () => {
    expect(noticeRuleProblem({ kind: 'error', text: 'Sign in expired.' })).toMatch(/no action/);
    expect(noticeRuleProblem({ kind: 'warning', text: 'Disk nearly full.' })).toMatch(/no action/);
    expect(noticeRuleProblem({ kind: 'error', text: 'Sign in expired.', action: { label: 'Sign in' } })).toBeUndefined();
    expect(noticeRuleProblem({ kind: 'warning', text: 'A question.', details: { choices: [{}] } })).toBeUndefined();
  });
  it('asks an info notice for an action, or an end', () => {
    expect(noticeRuleProblem({ kind: 'info', text: 'No network.' })).toMatch(/no end/);
    expect(noticeRuleProblem({ kind: 'info', text: 'No network.', persistent: true })).toBeUndefined();
    expect(noticeRuleProblem({ kind: 'info', text: '5 suggested tasks from AI.', action: { label: 'Review in Focus' } })).toBeUndefined();
  });
});

// @req FR:reactor/sweep-driver/switch.memory
describe('guard: own session memory', () => {
  it('allows a write in the memory folder of its own folder, and nothing else outside', () => {
    const cwd = '/Users/me/dev/fino';
    const own = '/Users/me/.claude/projects/-Users-me-dev-fino/memory/a.md';
    expect(checkPath(own, cwd, '/Users/me')).toBeUndefined();
    expect(checkPath('/Users/me/.claude/projects/-Users-me-dev-other/a.md', cwd, '/Users/me')).toMatch(/outside/);
    expect(checkPath('/Users/me/.claude/settings.json', cwd, '/Users/me')).toMatch(/outside/);
  });
});

// Every notice passes through this on its way to the view, so it holds for each builder. @req FR:reactor/sweep-driver/notice.fix.once
describe('a notice says its fix once', () => {
  it('takes the fix out of the text, and keeps a text that is only the fix', () => {
    expect(noEcho('Cannot merge in o/r. Add Catalyst to the repo.', 'Add Catalyst to the repo.')).toBe('Cannot merge in o/r.');
    expect(noEcho('Sign in again.', 'Sign in again.')).toBe('Sign in again.');
    expect(noEcho('The check failed.', undefined)).toBe('The check failed.');
  });
});
