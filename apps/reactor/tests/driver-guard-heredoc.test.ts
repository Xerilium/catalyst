import { describe, expect, it } from 'vitest';
import { checkCommand, EDIT_WITH_TOOLS, GUARD_NOTE } from '../src/host/driver/guard';
import { bridgeEnv } from '../src/host/agents-bridge';
import { runEnv } from '../src/host/driver/safety';

const check = (c: string) => checkCommand(c, () => undefined);
const doc = (run: string, body: string, end = 'E') => `${run} <<'${end}'\n${body}\n${end}`;

describe('the body of a quoted heredoc is data for a program that is no shell', () => {
  // @req FR:reactor/sweep-driver/switch.never.hook.heredoc
  it.each([
    ['python data that names a function', doc('python3 -', "s.index('  function Get-TargetApiVersion {')\neval(x)")],
    ['node source that declares a function', doc('node', 'function f() {\n  return 1;\n}')],
    ['a file written by cat', doc('cat > notes.ps1', '  function Get-Thing {\n  gh pr merge 5\n  }')],
    ['a comment body for gh', doc('gh pr comment 5 --body-file -', 'alias g=git\neval this')],
    ['a commit message', 'git commit -m "$(cat <<\'E\'\nfix: Drop eval\n\nfunction names stay\nE\n)"'],
    ['a pipe into a sink', `${doc('cat', 'function f {').replace("<<'E'", "<<'E' | tee out.txt")}`],
  ])('allows %s', (_n, command) => {
    expect(check(command)).toBeUndefined();
  });

  // @req FR:reactor/sweep-driver/switch.never.hook.heredoc
  it.each([
    ['bash', doc('bash', 'gh pr merge 5')],
    ['sh with a function', doc('sh -s', 'function f {\n:\n}')],
    ['a shell with an alias on a later line', doc('zsh', 'ls\nalias g=git')],
    ['cat piped to a shell', `cat <<'E' | bash\ngh pr merge 5\nE`],
    ['a file a shell then runs', `${doc('cat > x.sh', 'gh pr merge 5')}\nbash x.sh`],
    ['source of a written file', `${doc('cat > x.sh', 'alias g=git')}; true\nsource x.sh`],
    ['an unquoted heredoc', 'cat <<E\n$(gh pr merge 5)\nE'],
    ['a substitution that runs its output', `$(cat <<'E'\ngh pr merge 5\nE\n)`],
    ['a heredoc marker inside quotes', `cat "<<'E'"\ngh pr merge 5\nE`],
    ['no end line', `cat <<'E'\ngh pr merge 5`],
    ['a command after the heredoc', `${doc('cat', 'text')}\ngh pr merge 5`],
    ['a command an interpreter body names', doc('node', "execSync('gh pr merge 5')")],
    ['an unknown program', doc('mystery', 'gh pr merge 5')],
    ['a real function', 'function f { :; }'],
    ['a real alias after a heredoc', `${doc('cat', 'x')}\nalias g=git`],
    ['eval', 'eval "$x"'],
  ])('still refuses %s', (_n, command) => {
    expect(check(command)).toBeDefined();
  });
});

describe('the instructions of a run', () => {
  // @req FR:reactor/sweep-driver/run.prompt.edit
  it('say to edit files with the edit tools', () => {
    expect(EDIT_WITH_TOOLS).toBe('Edit files with the edit tools, not with scripts.');
    expect(GUARD_NOTE).toContain(EDIT_WITH_TOOLS);
  });
  // @req FR:reactor/sweep-driver/run.prompt.instructions
  it('keep the folders that hold the user settings of the owner', () => {
    const env = { HOME: '/h', CLAUDE_CONFIG_DIR: '/h/cfg', PATH: '/bin' };
    expect(runEnv(env)).toMatchObject(env);
    expect(bridgeEnv(env)).toMatchObject(env);
  });
});
