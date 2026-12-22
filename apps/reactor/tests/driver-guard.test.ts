import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand, checkPath, hookSettings, installHook } from '../src/host/driver/guard';

const none = () => undefined;

describe('agent guard', () => {
  // @req FR:reactor/sweep-driver/switch.never.hook
  // @req FR:reactor/sweep-driver/switch.never.tools
  it('refuses merge, ready, close, label, API, merge-playbook, and push-to-main steps anywhere in a command', () => {
    for (const c of [
      'gh pr merge 5 --squash', 'cd x && gh  pr merge 5', 'gh pr ready 5', 'gh pr edit 5 --add-label Autopilot', 'gh pr edit 5 --remove-label=Ready', 'gh issue edit 5 --add-label x', 'gh label create x', 'gh label delete x',
      'gh api -X PUT repos/o/r/pulls/5/merge', 'curl -X PUT https://api.github.com/repos/o/r/pulls/5/merge', 'npx catalyst run merge-pull-request --input pr-number=5',
      'git push origin main', 'git push origin HEAD:main', 'git push --force origin feat', 'git push -f', 'git push origin +feat',
      'git push --force-with-lease origin HEAD:main', 'git push --force-with-lease origin HEAD:refs/heads/master', 'git push --force-with-lease origin main',
    ]) expect(checkCommand(c, none), c).toBeDefined();
  });
  // @req FR:reactor/sweep-driver/switch.never.tools
  it('lets a run push its own branch with a lease, which a rebase needs, and refuses a plain force push', () => {
    for (const c of ['git push --force-with-lease', 'git push --force-with-lease origin feat/x', 'git push origin feat/x --force-with-lease', 'git push --force-with-lease=feat/x:abc123 origin feat/x', 'git push --force-with-lease --force-if-includes origin HEAD']) expect(checkCommand(c, none), c).toBeUndefined();
    for (const c of ['git push --force', 'git push origin feat --force', 'git push -f origin feat', 'git push origin +feat']) expect(checkCommand(c, none), c).toMatch(/force/);
  });
  // @req FR:reactor/sweep-driver/switch.never.tools
  it('lets a run close a PR, edit its text, edit an issue, and list labels', () => {
    for (const c of ['gh pr close 5 --comment "no"', 'gh pr edit 5 --title "x" --body "y"', 'gh issue edit 7 --body "z"', 'gh label list', 'gh label list --json name']) expect(checkCommand(c, none), c).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/switch.never.tools
  it('lets gh api read and write, and refuses a call that names a merge, a ready mark, or a label', () => {
    for (const c of ['gh api repos/o/r/pulls/5', 'gh api repos/o/r/pulls/5/comments --paginate', 'gh api -X POST repos/o/r/issues/5/comments -f body=hi', 'gh api graphql -f query=\'{viewer{login}}\'', 'gh api repos/o/r/pulls/5 --jq .title']) expect(checkCommand(c, none), c).toBeUndefined();
    for (const c of [
      'gh api -X PUT repos/o/r/pulls/5/merge', 'gh api repos/o/r/pulls/5/merge', 'gh api graphql -f query=\'mutation{mergePullRequest(input:{pullRequestId:"x"}){clientMutationId}}\'',
      'gh api graphql -f query=\'mutation{enablePullRequestAutoMerge(input:{pullRequestId:"x"}){clientMutationId}}\'', 'gh api graphql -f query=\'mutation { markPullRequestReadyForReview(input:{pullRequestId:"x"}){clientMutationId} }\'',
      'gh api -X POST repos/o/r/pulls/5 -f state=ready_for_review', 'gh api graphql -f query=\'mutation{addLabelsToLabelable(input:{}){clientMutationId}}\'', 'gh api graphql -f query=\'mutation{removeLabelsFromLabelable(input:{}){clientMutationId}}\'',
      'gh api repos/o/r/issues/5/labels', 'gh api -X POST repos/o/r/issues/5/labels -f labels[]=x', 'cd x && gh api repos/o/r/labels',
    ]) expect(checkCommand(c, none), c).toBeDefined();
    // Text after the call in another command does not count.
    expect(checkCommand('gh api repos/o/r/pulls/5 && git commit -m "fix labels"', none)).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/merge
  it('lets the one merge path and ordinary work through', () => {
    for (const c of ['npx catalyst pr 5', 'gh pr view 5 --json title', 'gh pr comment 5 --body ok', 'git push origin feat/x', 'git push -u origin feat/main-fix', 'npm test', 'pnpm install', 'git commit -m "merge main"']) expect(checkCommand(c, none), c).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/switch.never.hook
  it('checks the script that npm, pnpm, or yarn runs, through nested scripts', () => {
    const scripts: Record<string, string> = { ship: 'node build.js && gh pr merge 5', test: 'vitest run', outer: 'npm run ship', fine: 'tsc' };
    const s = (n: string) => scripts[n];
    expect(checkCommand('npm run ship', s)).toMatch(/ship/);
    expect(checkCommand('pnpm ship', s)).toBeDefined();
    expect(checkCommand('yarn run outer', s)).toBeDefined();
    expect(checkCommand('npm run --silent ship', s)).toBeDefined();
    expect(checkCommand('npm test', s)).toBeUndefined();
    expect(checkCommand('pnpm run fine', s)).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/switch.never.hook
  it('writes a hook file that exits 2 with the reason for a denied step and 0 for the rest', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-guard-'));
    const file = join(dir, 'hooks', 'guard.cjs');
    const settings = JSON.parse(installHook(file)) as { hooks: { PreToolUse: { matcher: string; hooks: { command: string }[] }[] } };
    expect(settings.hooks.PreToolUse[0]!.matcher).toBe('Bash|Edit|Write|MultiEdit|NotebookEdit');
    expect(settings.hooks.PreToolUse[0]!.hooks[0]!.command).toBe(`node ${JSON.stringify(file)}`);
    expect(hookSettings(file)).toBe(JSON.stringify(settings));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { ship: 'gh pr merge 1' } }));
    const run = (command: string, tool = 'Bash') => spawnSync(process.execPath, [file], { input: JSON.stringify({ tool_name: tool, tool_input: { command }, cwd: dir }), encoding: 'utf8' });
    const bad = run('gh pr merge 5');
    expect(bad.status).toBe(2);
    expect(bad.stderr).toMatch(/Reactor blocked this step/);
    expect(run('npm run ship').status).toBe(2);
    expect(run('gh pr view 5').status).toBe(0);
    expect(run('gh pr merge 5', 'Read').status).toBe(0);
  });
});

describe('the guard of file changes', () => {
  // @req FR:reactor/sweep-driver/switch.worktree
  it('allows any file of the folder, .claude and .xe too, and refuses a path outside it', () => {
    expect(checkPath('.claude/commands/x.md', '/w/o_r_5')).toBeUndefined();
    expect(checkPath('/w/o_r_5/.xe/config/a.json', '/w/o_r_5')).toBeUndefined();
    expect(checkPath('src/a.ts', '/w/o_r_5')).toBeUndefined();
    expect(checkPath('/w/o_r_5/../other/a.ts', '/w/o_r_5')).toMatch(/outside/);
    expect(checkPath('../x.ts', '/w/o_r_5')).toMatch(/outside/);
    expect(checkPath('/etc/hosts', '/w/o_r_5')).toMatch(/outside/);
    expect(checkPath('/w/o_r_5-other/a.ts', '/w/o_r_5')).toMatch(/outside/);
  });
  // @req FR:reactor/sweep-driver/switch.worktree
  it('the hook refuses an Edit outside the folder with exit 2, and lets one inside through', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-guard-'));
    const file = join(dir, 'hooks', 'guard.cjs');
    installHook(file);
    const run = (file_path: string) => spawnSync(process.execPath, [file], { input: JSON.stringify({ tool_name: 'Edit', tool_input: { file_path }, cwd: dir }), encoding: 'utf8' });
    expect(run(join(dir, '.claude', 'commands', 'x.md')).status).toBe(0);
    expect(run(join(dir, '..', 'x.md')).status).toBe(2);
    expect(run('/etc/hosts').stderr).toMatch(/outside its working folder/);
  });
});
