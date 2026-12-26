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
