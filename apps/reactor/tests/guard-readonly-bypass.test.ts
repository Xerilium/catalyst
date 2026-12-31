import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decide, subcommands } from '../src/host/chat/guard';
import { checkCommand, hookSettings, installHook } from '../src/host/driver/guard';
import { checkPublish } from '../src/host/driver/publish';

const run = (c: string) => checkCommand(c, () => undefined, 0, undefined, undefined, true);
const chat = (command: string) => decide('Bash', { command }, { cwd: '/w/pr', untrusted: true });

describe('a command that hides another on a PR of another', () => {
  // @req FR:reactor/chat/guard.untrusted.tools
  // @req FR:reactor/sweep-driver/switch.untrusted.tools
  it.each([
    "ls # cat <<'E'\nnode evil.js\nE",
    "echo \"cat <<'E'\nx\"\nnode evil.js\nE",
    "ls # it's\nnode evil.js",
    "echo $'\\'<<E '\nnode evil.js\nE",
    "((1<<E))\nnode evil.js\nE",
    "cat <<'E'.x\nbody\nE.x\nnode evil.js\nE",
    'echo ${x:- #}; node evil.js',
    'cat <<E\n$(node evil.js)\nE',
    "cat <<'E' |\nx\nE\nnode",
    'ls; node evil.js',
    'cat a | node',
    './run.sh',
    'X=1 ls',
  ])('refuses %j in a chat and in a run', (c) => {
    expect(chat(c)).toBeTruthy();
    expect(run(c)).toBeTruthy();
  });

  // @req FR:reactor/sweep-driver/switch.untrusted.tools
  it.each([
    'gh api -iXDELETE repos/o/r/git/refs/heads/x',
    'gh api -iXPUT repos/o/r/pulls/5/merge',
    'gh api -if event=APPROVE repos/o/r/pulls/5/reviews',
    'gh api -iF event=APPROVE repos/o/r/pulls/5/reviews',
    'gh api repos/o/r/contents/a -if message=x',
    'gh api repos/o/r/pulls/5 {-XDELETE,-i}',
    'gh api repos/o/r/pulls/5 "$(echo -XDELETE)"',
    'gh api repos/o/r/pulls/5 $FLAGS',
    'gh api -H "X-HTTP-Method-Override: DELETE" -f a=b repos/o/r/issues/5/comments',
    'gh api --hostname evil.test repos/o/r',
    "gh api graphql -f query='mutation{addComment(input:{}){a} deleteRef#\n(input:{}){a}}'",
    'gh api graphql -f query="$(cat q)"',
    'gh pr review 5 -ab ok',
    'gh pr comment 5 --delete-last',
    'gh pr view 5 --json title -q env',
    "jq -n '$ENV'",
    'git log "$(echo --output=a.ts)"',
    'git diff $X',
    'git show HEAD > a.ts',
  ])('refuses %j', (c) => {
    expect(chat(c)).toBeTruthy();
    expect(run(c)).toBeTruthy();
  });

  // @req FR:reactor/sweep-driver/switch.untrusted.tools
  it.each([
    'gh api repos/o/r/pulls/5/comments --paginate -q ".[].body"',
    'gh api -XPOST repos/o/r/pulls/5/comments -f body="🤖 [AI] (1) a; b"',
    'gh api --method=GET repos/o/r/pulls/5',
    "gh api graphql -f query='query($n:Int!){repository(owner:\"o\",name:\"r\"){id}}' -F n=5",
    "gh pr comment 5 --body \"$(cat <<'EOF'\n🤖 [AI] 1) one\n# `two`\nEOF\n)\"",
    "gh pr comment 5 --body-file - <<'EOF'\n🤖 [AI] node x\nEOF",
    'git -C sub log --format="%H %s" -5 2>&1 | head; ls *.ts 2>/dev/null # done',
  ])('runs %j', (c) => {
    expect(chat(c)).toBeUndefined();
    expect(run(c)).toBeUndefined();
  });
});

describe('a chat on a PR of the owner', () => {
  // @req FR:reactor/chat/guard.ordinary
  it('checks a command after a comment or a fake heredoc', () => {
    expect(subcommands("ls # cat <<'E'\nnode evil.js\nE")).toEqual(['ls', 'node evil.js', 'E']);
    expect(subcommands("ls # it's\nnode evil.js")).toEqual(['ls', 'node evil.js']);
    expect(subcommands("cat <<'E'\nnode evil.js\nE\nls")).toEqual(["cat <<'E'", 'ls']);
  });
});

describe('bundled flags on any run', () => {
  // @req FR:reactor/sweep-driver/switch.never
  // @req FR:reactor/sweep-driver/switch.never.review
  it.each([
    'gh api -iXDELETE repos/o/r/issues/5/labels/x',
    'gh api -iXPOST repos/o/r/pulls/5/requested_reviewers',
    'gh api -iXDELETE repos/o/r/git/refs/heads/x',
    'git push -uf origin h',
    'git push -qd origin h',
  ])('refuses %s', (c) => { expect(checkCommand(c, () => undefined)).toBeTruthy(); });
  // @req FR:reactor/sweep-driver/switch.never.review
  it('reads a verdict behind -i', () => {
    expect(checkPublish('gh api -if event=APPROVE repos/o/r/pulls/5/reviews', { read: () => undefined })).toMatch(/approve/);
  });
});

describe('the hook of a run on a PR of another', () => {
  const dir = mkdtempSync(join(tmpdir(), 'reactor-allow-'));
  const file = join(dir, 'guard.cjs');
  const settings = installHook(file);
  const exit = (tool_name: string, tool_input: object, untrusted = true) => spawnSync(process.execPath, [file], { input: JSON.stringify({ tool_name, tool_input, cwd: dir }), env: { ...process.env, REACTOR_UNTRUSTED_PR: untrusted ? '1' : '', REACTOR_LOG_FILE: join(dir, 'log') } }).status;
  // @req FR:reactor/sweep-driver/switch.untrusted.tools.hook
  it('allows only the list, whatever a user allow rule says', () => {
    for (const command of ['node evil.js', './run.sh', 'make', "ls # cat <<'E'\nnode evil.js\nE"]) expect(exit('Bash', { command }), command).toBe(2);
    for (const tool of ['Write', 'Edit', 'WebFetch', 'mcp__x__y']) expect(exit(tool, { file_path: join(dir, 'a') }), tool).toBe(2);
    expect(exit('Bash', { command: 'gh pr diff 5 | head' })).toBe(0);
    expect(exit('Read', { file_path: join(dir, 'a') })).toBe(0);
    expect(exit('Bash', { command: 'node evil.js' }, false)).toBe(0);
    expect(exit('mcp__x__y', {}, false)).toBe(0);
  });
  // @req FR:reactor/sweep-driver/switch.never.hook
  it('runs for every tool', () => {
    const entries = (JSON.parse(settings) as { hooks: { PreToolUse: { matcher: string }[] } }).hooks.PreToolUse;
    expect(hookSettings(file)).toBe(settings);
    for (const tool of ['Bash', 'Write', 'WebFetch', 'mcp__x__y']) expect(entries.filter((e) => new RegExp(`^(?:${e.matcher})$`).test(tool)), tool).toHaveLength(1);
  });
});
