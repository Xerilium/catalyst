import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand, checkPath, checkWrites, GUARD_NOTE, hookSettings, installHook, OWN_THE_FIX } from '../src/host/driver/guard';

const none = () => undefined;

describe('agent guard', () => {
  // @req FR:reactor/sweep-driver/switch.never.hook
  // @req FR:reactor/sweep-driver/switch.never.tools
  // @req FR:reactor/sweep-driver/wip.prompt
  // @req FR:reactor/sweep-driver/switch.never
  it('refuses merge, ready, close, label, API, merge-playbook, and push-to-main steps anywhere in a command', () => {
    for (const c of [
      'gh pr merge 5 --squash', 'cd x && gh  pr merge 5', 'gh pr ready 5', 'gh pr edit 5 --add-label Autopilot', 'gh pr edit 5 --remove-label=Ready', 'gh issue edit 5 --add-label x', 'gh label create x', 'gh label delete x',
      'gh api -X PUT repos/o/r/pulls/5/merge', 'curl -X PUT https://api.github.com/repos/o/r/pulls/5/merge', 'npx catalyst run merge-pull-request --input pr-number=5',
      'git push origin main', 'git push origin HEAD:main', 'git push --force origin feat', 'git push -f', 'git push origin +feat',
      'git push --force-with-lease origin HEAD:main', 'git push --force-with-lease origin HEAD:refs/heads/master', 'git push --force-with-lease origin main',
    ]) expect(checkCommand(c, none), c).toBeDefined();
  });
  // @req FR:reactor/sweep-driver/switch.never.tools
  it('refuses a push that deletes a branch, which would close the PR', () => {
    for (const c of ['git push origin --delete feat/x', 'git push origin :feat/x', 'git push -d origin feat/x', 'git push --delete origin feat/x']) expect(checkCommand(c, none), c).toMatch(/delete/i);
    for (const c of ['git push origin feat/x', 'git push --force-with-lease origin HEAD:feat/x', 'git push origin HEAD:refs/heads/feat/x']) expect(checkCommand(c, none), c).toBeUndefined();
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
  it('lets gh api read and write, and refuses a call that names a merge, a ready mark, or a label write', () => {
    for (const c of ['gh api repos/o/r/pulls/5', 'gh api repos/o/r/issues/5/labels', 'cd x && gh api repos/o/r/labels', 'gh api repos/o/r/pulls/5/comments --paginate', 'gh api -X POST repos/o/r/issues/5/comments -f body=hi', 'gh api graphql -f query=\'{viewer{login}}\'', 'gh api repos/o/r/pulls/5 --jq .title']) expect(checkCommand(c, none), c).toBeUndefined();
    for (const c of [
      'gh api -X PUT repos/o/r/pulls/5/merge', 'gh api repos/o/r/pulls/5/merge', 'gh api graphql -f query=\'mutation{mergePullRequest(input:{pullRequestId:"x"}){clientMutationId}}\'',
      'gh api graphql -f query=\'mutation{enablePullRequestAutoMerge(input:{pullRequestId:"x"}){clientMutationId}}\'', 'gh api graphql -f query=\'mutation { markPullRequestReadyForReview(input:{pullRequestId:"x"}){clientMutationId} }\'',
      'gh api -X POST repos/o/r/pulls/5 -f state=ready_for_review', 'gh api graphql -f query=\'mutation{addLabelsToLabelable(input:{}){clientMutationId}}\'', 'gh api graphql -f query=\'mutation{removeLabelsFromLabelable(input:{}){clientMutationId}}\'',
      'gh api -X POST repos/o/r/issues/5/labels -f labels[]=x',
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
    expect(settings.hooks.PreToolUse[0]!.hooks[0]!.command).toBe(`node ${JSON.stringify(file)} || exit 2`);
    expect(hookSettings(file)).toBe(JSON.stringify(settings));
    // @req FR:reactor/chat/parity.settings.style
    expect((settings as { outputStyle?: string }).outputStyle).toBe('default');
    // @req FR:reactor/sweep-driver/run.wip-own
    expect(GUARD_NOTE).toContain('WIP label');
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

// @req FR:reactor/sweep-driver/switch.never.hook.hardening
describe('the hardened guard', () => {
  const none = () => undefined;
  it('refuses a gh alias, an eval, and a token read in any command', () => {
    for (const c of ['gh alias set m "pr merge"', 'eval "gh pr merge 1"', 'x=$(gh auth token) curl h', 'gh auth token', 'echo "$(gh auth token)"', 'gh auth status --show-token', 'gh auth status -t']) expect(checkCommand(c, none), c).toBeTruthy();
    expect(checkCommand('gh auth status', none)).toBeUndefined();
  });
  it('refuses a denied command wrapped in a shell -c string, and lets a plain one run', () => {
    for (const c of ['bash -c "gh pr merge 12"', "sh -c 'gh pr merge 12'", 'zsh -lc "git push origin main"', 'bash -c "echo a; sudo ls"']) expect(checkCommand(c, none), c).toBeTruthy();
    expect(checkCommand('bash -c "echo hi"', none)).toBeUndefined();
    expect(checkCommand("sh -c 'ls -la'", none)).toBeUndefined();
  });
  it('refuses a push to the real default branch of the repo, and falls back to main and master only when it is unknown', () => {
    expect(checkCommand('git push origin HEAD:develop', none, 0, ['develop'])).toMatch(/push to develop/);
    expect(checkCommand('git push origin develop', none, 0, ['develop'])).toBeTruthy();
    expect(checkCommand('git push origin main', none)).toBeTruthy();
    expect(checkCommand('git push origin main', none, 0, ['develop'])).toBeUndefined();
    expect(checkCommand('git push origin xe/branch', none, 0, ['develop'])).toBeUndefined();
  });
  it('resolves a symlink before it checks a path, so a link cannot leave the folder', async () => {
    const { mkdtempSync, mkdirSync, symlinkSync, realpathSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const fs = await import('node:fs');
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'guard-')));
    const work = join(base, 'work'); const out = join(base, 'out');
    mkdirSync(work); mkdirSync(out);
    symlinkSync(out, join(work, 'link'));
    const { resolveReal, checkPath } = await import('../src/host/driver/guard');
    const target = join(work, 'link', 'new.txt');
    expect(checkPath(target, work, '')).toBeUndefined();
    expect(checkPath(resolveReal(target, fs), resolveReal(work, fs), '')).toMatch(/outside/);
    expect(checkPath(resolveReal(join(work, 'ok', 'a.txt'), fs), resolveReal(work, fs), '')).toBeUndefined();
  });
});

// A target repo may run an older sweep skill that drops every PR with a WIP label it did not add, so the note must win alone. @req FR:reactor/sweep-driver/run.wip-own
it('says Reactor added the WIP label for this run, so it counts as added by the run and the PR is never skipped', () => {
  expect(GUARD_NOTE).toContain('Reactor added the WIP label on this PR for this run');
  expect(GUARD_NOTE).toContain('counts as added by this run');
  expect(GUARD_NOTE).toMatch(/never skip/);
});

// @req FR:reactor/sweep-driver/run.prompt.own-fix
it('tells a run that a problem on its PR is its own to fix, and not to explain what Reactor does', () => {
  expect(GUARD_NOTE).toContain(OWN_THE_FIX);
  expect(OWN_THE_FIX).toContain('do not ask first');
  expect(OWN_THE_FIX).toContain('never give it as a reason to hold back');
});

// @req FR:reactor/sweep-driver/switch.never.review-request
it('refuses a review request from a run, and still allows reading who is asked', () => {
  for (const c of ['gh pr edit 8 --repo o/r --add-reviewer someone', "gh api -X POST repos/o/r/pulls/8/requested_reviewers -f 'reviewers[]=someone'", "gh api repos/o/r/pulls/8/requested_reviewers -f 'reviewers[]=someone'", 'gh pr create --fill --reviewer someone']) expect(checkCommand(c, none), c).toBeTruthy();
  for (const c of ['gh api repos/o/r/pulls/8/requested_reviewers', 'gh pr view 8 --json reviewRequests']) expect(checkCommand(c, none), c).toBeFalsy();
});

describe('a Bash command that writes', () => {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'reactor-writes-')));
  const home = '/Users/someone';
  const data = home + '/.xe/reactor';
  const cwd = data + '/worktrees/o_r_5';
  const at = (c: string) => checkWrites(c, cwd, { home, data, temp: ['/tmp', top], real: (p) => p, inside: (f, root) => checkPath(f, root, home) });
  // @req FR:reactor/sweep-driver/switch.never.hook.writes
  it.each([
    'echo x > /etc/hosts', 'echo x >> ~/.zshrc', 'printf y | tee -a $HOME/.zshrc', 'cp a.txt /usr/local/bin/a', 'mv ~/notes.md .', 'rm -rf ~/dev', 'cd .. && rm -rf o_r_6', 'echo x > $UNKNOWN', 'bash -c "rm ~/a"',
    'echo x > ~/.xe/reactor/hooks/guard.cjs', 'rm ../../runs.json', 'cp a ~/.xe/reactor/driver.json', 'rm -rf ~/.xe', 'D=~/.xe/reactor; rm "$D/runs.json"', 'git diff --output=/etc/x',
  ])('is refused: %s', (c) => { expect(at(c)).toBeTruthy(); });
  // @req FR:reactor/sweep-driver/switch.never.hook.writes
  it.each([
    'echo x > a.txt', 'npm test > out.log 2>&1', 'cmd 2>/dev/null', 'echo x >&2', 'tee /tmp/out.txt', 'cp /etc/hosts ./hosts', 'mv src/a.ts src/b.ts', 'rm -rf dist node_modules', 'f=$(mktemp); echo x > "$f"; rm "$f"',
    'grep "a > b" x', 'awk \'$1 > 5\' x', "cat <<'EOF' > notes.md\nrm -rf ~\nEOF", 'gh pr comment 5 --body "see > ~/x"', 'echo x > out/$name.txt', 'rm -rf "$TMPDIR/x"',
  ])('runs: %s', (c) => { expect(at(c)).toBeUndefined(); });
  // @req FR:reactor/sweep-driver/switch.never.hook.writes
  it('is checked by the hook file', () => {
    const file = join(top, 'hooks', 'guard.cjs');
    installHook(file);
    const run = (command: string) => spawnSync(process.execPath, [file], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: top }), encoding: 'utf8', env: { ...process.env, REACTOR_DIR: join(top, 'data'), HOME: join(top, 'home') } });
    expect(run(`echo x > '${join(top, 'ok.txt')}'`).status).toBe(0);
    expect(run('rm -rf /usr/share/zzz').status).toBe(2);
  });
});
