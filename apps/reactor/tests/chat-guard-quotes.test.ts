import { describe, expect, it } from 'vitest';

import { decide } from '../src/host/chat/guard';

const cwd = '/home/u/.xe/reactor/worktrees/o_r_36';
const run = (command: string) => decide('Bash', { command }, { cwd });

// @req FR:reactor/chat/guard.ordinary
describe('a redirect is a real redirect only', () => {
  it.each([
    `cd ${cwd}; gh api graphql -f query='query{repository(owner:"o",name:"r"){pullRequest(number:36){reviewThreads(first:5){nodes{id}}}}}' --jq '.data | map(.a -> .b)'`,
    `gh api graphql -f query='{ a { b } }' --jq '.[] | select(.n >= 3) | .x'`,
    `grep -E 'a=>b|c->d|x>y' src/a.ts`,
    `grep -E "foo>bar" src/a.ts`,
    `awk '$1 > 5 { print $2 }' file.txt`,
    `jq '.a > 1' data.json`,
    `echo "a > /etc/x"`,
    `cat <<'EOF'\nline > /etc/x\nEOF`,
    `ls 2>&1`,
    `ls >/dev/null`,
    `ls > /dev/null 2>&1`,
    `echo ok > out.txt`,
    `cd ${cwd} && git status`,
  ])('allows %s', (c) => { expect(run(c)).toBeUndefined(); });

  it.each([
    'ls > /etc/hosts',
    'echo x >> ~/.zshrc',
    'echo "q" > /etc/x',
    'echo x > "/etc/x"',
    "echo x >> '/etc/x'",
    `echo 'a > b' > /etc/x`,
    'cat <<EOF > /etc/x\nbody\nEOF',
  ])('still refuses %s', (c) => { expect(run(c)).toMatch(/outside/); });
});

// @req FR:reactor/chat/guard.ordinary
describe('a heredoc body is checked unless a known data reader takes it', () => {
  it.each([
    'cat <<EOF\nsome text > /etc/x\nEOF',
    "gh pr comment 7 --body-file - <<'EOF'\n🤖 [AI] notes > b\nEOF",
    'grep -c x <<EOF\na > b\nEOF',
    'jq . <<EOF\n{"a":1}\nEOF',
    'tee notes.txt <<EOF\nline\nEOF',
  ])('drops the body of %s', (c) => { expect(run(c)).toBeUndefined(); });

  it.each([
    'xargs -I{} sh -c {} <<EOF\ngh pr merge 7\nEOF',
    'sh <<EOF\ngh pr merge 7\nEOF',
    'bash -c "$(cat)" <<EOF\ngh pr merge 7\nEOF',
    'eval "$(cat <<EOF\ngh pr merge 7\nEOF\n)"',
    'source /dev/stdin <<EOF\ngh pr merge 7\nEOF',
    'cat <<EOF | sh\ngh pr merge 7\nEOF',
    'python3 - <<EOF\nrm -rf /\nEOF',
    'cat <<EOF | xargs -0 sh -c\nls > /etc/x\nEOF',
  ])('checks the body of %s', (c) => { expect(run(c)).toBeDefined(); });

  it('refuses tee to a path outside the folder', () => {
    expect(run('echo x | tee /etc/x')).toMatch(/outside/);
    expect(run('echo x | tee -a notes.txt')).toBeUndefined();
  });
});
