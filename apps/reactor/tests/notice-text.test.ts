import { describe, expect, it } from 'vitest';
import { noticeProblem, prNotice, plainNotice } from '../src/host/driver/notice-text';
import { checkPath } from '../src/host/driver/guard';

// @req FR:reactor/board-page/notify.pr.short
describe('notice text rules', () => {
  it('prefixes a PR notice with the emoji and the PR', () => {
    expect(prNotice('attention', 'FH 1228', 'Rebase failed. AI was refused a step.')).toBe('⚠️ FH 1228: Rebase failed. AI was refused a step.');
    expect(prNotice('failed', ['FH 640', 'FH 641'], 'Rebase failed.')).toBe('❌ FH 640, FH 641: Rebase failed.');
    expect(prNotice('failed', ['A 1', 'B 2', 'C 3'], 'Rebase failed.')).toBe('❌ 3 PRs: Rebase failed.');
  });
  it('drops paths and cuts long text at a word', () => {
    expect(plainNotice('Write /Users/me/.claude/projects/x was refused.')).not.toMatch(/\//);
    expect(noticeProblem(plainNotice('one two three four five six seven eight nine ten eleven twelve thirteen fourteen'))).toBeUndefined();
  });
  it('flags a path or a long text', () => {
    expect(noticeProblem('⚠️ FH 1: Failed in /Users/me/x.')).toMatch(/path/);
    expect(noticeProblem('⚠️ FH 1: a b c d e f g h i j k l m.')).toMatch(/words/);
    expect(noticeProblem('⚠️ FH 1: Rebase failed. AI was refused a step.')).toBeUndefined();
  });
  it('holds every host notice template to the rules', () => {
    const texts = ['Cloud run stopped.', 'Status update failed.', 'Catalyst is not ready.', 'Rebase failed.', 'Rebase failed. AI was refused a step.', 'Review failed.', 'Answer failed.', 'Update failed.', 'Cloud session left no result.', 'Sign in expired. AI actions wait for sign-in.', 'Not signed in. AI actions wait for sign-in.', 'Runs are on hold.', 'AI actions cannot run.', 'The AI test failed.'];
    for (const t of texts) expect(noticeProblem(prNotice('failed', 'FH 1', t)), t).toBeUndefined();
    for (const t of texts) expect(noticeProblem(t), t).toBeUndefined();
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
