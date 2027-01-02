import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decide } from '../src/host/chat/guard';
import { realSdk } from '../src/host/chat/sdk';
import { createUiExecutor, type Work } from '../src/host/driver/executor';
import { checkCommand, checkPath, hookSettings, installHook } from '../src/host/driver/guard';
import { createPreflight } from '../src/host/driver/preflight';
import { checkPublish } from '../src/host/driver/publish';
import { cliRunner, type LaunchSpec, type RunHandle, type Runner } from '../src/host/driver/runner';
import { mergeStep, prOwned, refusalOf, DEFAULT_DENY, type MergeDeps } from '../src/host/driver/safety';
import { createWorktrees } from '../src/host/driver/worktree';
import { FIX } from '../src/host/driver/view';

const none = () => undefined;
const check = (c: string, untrusted = false) => checkCommand(c, none, 0, undefined, undefined, untrusted);

describe('owner-only steps', () => {
  // @req FR:reactor/sweep-driver/switch.never.owner-only
  it('refuses repo delete and visibility, secrets, releases, gists, publish, and pipe to a shell', () => {
    for (const c of [
      'gh repo delete o/r --yes', 'gh repo edit o/r --visibility public', 'gh -R o/r secret set X', 'gh "secret" list', 'gh release create v1', 'gh release delete v1', 'gh gist create --public f',
      'npm publish', 'pnpm -r publish', 'yarn npm publish', 'bun publish', 'bash -c "npm publish"',
      'echo Z2ggcHIgbWVyZ2U= | base64 -d | sh', 'cat x | bash', 'cat x | sh -s -- a', 'cat x | /bin/zsh', 'cat x | xargs sh', 'cat x | sudo -E bash\nls',
    ]) expect(check(c), c).toBeDefined();
    expect(checkCommand('npm run ship', (n) => (n === 'ship' ? 'npm publish' : undefined))).toBeDefined();
    for (const c of ['gh repo view o/r', 'gh repo edit o/r --description x', 'npm run publish-docs', 'ls || bash scripts/x.sh', 'grep -E "bash|sh" f', 'git log | grep sh', 'cat x | sh ./run.sh', 'gh pr comment 5 --body "do not npm publish | sh"']) expect(check(c), c).toBeUndefined();
    expect(DEFAULT_DENY).toEqual(expect.arrayContaining(['Bash(gh repo delete:*)', 'Bash(gh secret:*)', 'Bash(gh release create:*)', 'Bash(gh gist:*)', 'Bash(npm publish:*)']));
  });
  // @req FR:reactor/sweep-driver/switch.never.owner-only
  it('refuses them in a chat too, beside a catalyst command', () => {
    expect(decide('Bash', { command: 'gh secret set X' }, {})).toMatch(/chat MUST NOT/);
    expect(decide('Bash', { command: 'npx catalyst pr 5; echo x | sh' }, {})).toBeDefined();
  });
});

describe('untrusted PR guard', () => {
  // @req FR:reactor/sweep-driver/switch.untrusted.pm
  it('refuses every package manager, and only for an untrusted PR', () => {
    for (const c of ['npm install', 'pnpm test', 'yarn', 'npx --no catalyst pr 5', 'cd x && CI=1 bun install', 'bash -c "npm ci"', 'corepack enable']) {
      expect(check(c, true), c).toBeDefined();
      expect(check(c), c).toBeUndefined();
    }
    for (const c of ['git log --oneline', 'gh pr view 5', 'gh pr comment 5 --body "run npm test"', 'cat package.json']) expect(check(c, true), c).toBeUndefined();
    expect(decide('Bash', { command: 'pnpm install' }, { untrusted: true })).toBeDefined();
    expect(decide('Bash', { command: 'pnpm install' }, {})).toBeUndefined();
  });
});

describe('the hook file fails closed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'reactor-closed-'));
  const file = join(dir, 'guard.cjs');
  installHook(file);
  const command = (JSON.parse(hookSettings(file)) as { hooks: { PreToolUse: { hooks: { command: string }[] }[] } }).hooks.PreToolUse[0]!.hooks[0]!.command;
  const run = (input: string, env: NodeJS.ProcessEnv = process.env) => spawnSync('/bin/sh', ['-c', command], { input, encoding: 'utf8', env }).status;
  // @req FR:reactor/sweep-driver/switch.never.hook.closed
  it.skipIf(process.platform === 'win32')('blocks when node is missing, the input is bad, or the file is gone', () => {
    expect(run('{}', { PATH: '/nowhere' })).toBe(2);
    expect(run('not json')).toBe(2);
    expect(run('null')).toBe(2);
    expect(spawnSync('/bin/sh', ['-c', command.replace('guard.cjs', 'gone.cjs')], { input: '{}' }).status).toBe(2);
    expect(run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: dir }))).toBe(0);
  });
  // @req FR:reactor/sweep-driver/switch.untrusted.pm
  it('reads the untrusted mark from its environment', () => {
    const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'npm install' }, cwd: dir });
    expect(spawnSync(process.execPath, [file], { input, env: { ...process.env, REACTOR_UNTRUSTED_PR: '1', REACTOR_LOG_FILE: join(dir, 'log') } }).status).toBe(2);
    expect(spawnSync(process.execPath, [file], { input }).status).toBe(0);
  });
  // @req FR:reactor/sweep-driver/switch.never.hook.enabled
  it('keeps hooks on whatever the other settings say', () => {
    expect((JSON.parse(hookSettings(file)) as { disableAllHooks?: boolean }).disableAllHooks).toBe(false);
  });
  // @req FR:reactor/sweep-driver/preflight.check
  it('fails the check when node is missing', async () => {
    const p = await createPreflight({ proc: async (c, a) => (c === 'node' ? { code: 127, out: '' } : { code: 0, out: a[0] === 'auth' ? '{"loggedIn":true}' : '2.0.0' }), values: () => ({}) })();
    expect(p.ok).toBe(false);
    expect(p.checks.find((x) => x.id === 'node')).toMatchObject({ ok: false, reason: expect.stringContaining('Node.js') });
    expect(FIX.node).toBeDefined();
  });
});

const work: Work = { id: 'q1', key: 'o/r#5', kind: 'review', repoClass: 'catalyst', command: '/catalyst:pr-review 5', at: '2026-12-17T10:00:00Z' };

describe('a run on a PR', () => {
  const go = async (author: string, fork: boolean, extra: Partial<Parameters<typeof createUiExecutor>[0]> = {}, w: Work = work) => {
    const specs: LaunchSpec[] = [];
    const calls: string[] = [];
    let ensured = 0;
    const runner: Runner = { name: 'cli', ownFolder: false, canLaunch: () => true, launch: async (s) => { specs.push(s); return { done: Promise.resolve({ ok: true }), cancel: none } as RunHandle; } };
    const out = await createUiExecutor({
      runners: [runner], lists: () => ({ allow: [], deny: [] }), worktrees: { prepare: async () => ({ dir: '/w/1', cleanup: async () => undefined }), base: async () => ({ dir: '/w/base', cleanup: async () => undefined }) }, env: {}, sessionKnown: () => true,
      deps: { ensure: async () => { ensured++; return { ok: true, cmd: (a: string[]) => ['npx', a] as [string, string[]] }; } } as never,
      bundled: () => ({ bin: '/reactor/cli.js' }),
      exec: async (c, a) => {
        calls.push([c, ...a].join(' '));
        if (a[0] === 'pr' && a[1] === 'view') return { code: 0, out: JSON.stringify({ headRefName: 'h', baseRefName: 'main', isCrossRepository: fork, author: { login: author } }) };
        return { code: 0, out: a[1] === 'user' ? 'me\n' : 'main\n' };
      },
      ...extra,
    }).run(w, { signal: new AbortController().signal, spawned: none });
    return { out, spec: specs[0], calls, ensured };
  };
  // @req FR:reactor/sweep-driver/switch.untrusted
  // @req FR:reactor/sweep-driver/switch.untrusted.install
  it('is untrusted for another author or a fork: no install, and the mark for the runner and the hook', async () => {
    for (const x of [await go('them', false), await go('me', true)]) {
      expect(x.spec!.untrusted).toBe(true);
      expect(x.spec!.env.REACTOR_UNTRUSTED_PR).toBe('1');
      expect(x.spec!.bypass).toBeUndefined();
      expect(x.ensured).toBe(0);
    }
  });
  // @req FR:reactor/sweep-driver/switch.untrusted
  it('stays as it was for a PR of the owner', async () => {
    const x = await go('me', false);
    expect(x.spec!.untrusted).toBeUndefined();
    expect(x.spec!.env.REACTOR_UNTRUSTED_PR).toBeUndefined();
    expect(x.spec!.bypass).toBe(true);
    expect(x.ensured).toBe(1);
  });
  // @req FR:reactor/sweep-driver/switch.untrusted.install
  it('updates the status of an untrusted PR with the Catalyst of Reactor only', async () => {
    const x = await go('them', false, {}, { ...work, kind: 'update-status' });
    expect(x.ensured).toBe(0);
    expect(x.calls).toContain('node /reactor/cli.js pr 5');
    const without = await go('them', false, { bundled: () => undefined }, { ...work, kind: 'update-status' });
    expect(without.out.status).toBe('failed');
    expect(without.ensured).toBe(0);
  });
  // @req FR:reactor/sweep-driver/run.worktree.checkout
  it('fails with the cause when the checkout fails', async () => {
    const x = await go('me', false, { worktrees: { prepare: async () => { throw new Error('Reactor could not check out o/r#5.'); } } });
    expect(x.out).toMatchObject({ status: 'failed', error: 'Reactor could not check out o/r#5.' });
    expect(x.spec).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/switch.untrusted
  it('says who owns a PR, and takes any doubt as not the owner', async () => {
    const gh = (author: string, fork: boolean) => async (_c: string, a: string[]) => (a[0] === 'api' ? 'me\n' : JSON.stringify({ author: { login: author }, isCrossRepository: fork }));
    expect(await prOwned(gh('me', false), 'o/r#5')).toBe(true);
    expect(await prOwned(gh('me', true), 'o/r#5')).toBe(false);
    expect(await prOwned(gh('them', false), 'o/r#5')).toBe(false);
    expect(await prOwned(gh('them', false), 'o/r#5', () => true)).toBe(true);
    expect(await prOwned(gh('them', true), 'o/r#5', () => true)).toBe(false);
    expect(await prOwned(async () => { throw new Error('offline'); }, 'o/r#5')).toBe(false);
  });
});

describe('the settings of an agent', () => {
  // @req FR:reactor/sweep-driver/switch.untrusted.settings
  it('loads the user settings only for an untrusted run', async () => {
    const seen: string[][] = [];
    const runner = cliRunner({ spawn: ((_c: string, args: string[]) => { seen.push(args); return { once: none, on: none } as never; }) as never });
    void runner.launch({ prompt: 'p', cwd: '/w', allow: [], deny: [], env: {}, work, untrusted: true });
    void runner.launch({ prompt: 'p', cwd: '/w', allow: [], deny: [], env: {}, work });
    expect(seen[0]!.join(' ')).toContain('--setting-sources user --strict-mcp-config');
    expect(seen[1]!.join(' ')).not.toMatch(/setting-sources|strict-mcp/);
  });
  // @req FR:reactor/chat/guard.untrusted
  it('does the same for a chat, and keeps hooks on', async () => {
    const options = async (untrusted: boolean) => {
      let seen: Record<string, unknown> = {};
      const sdk = realSdk(async () => ({ query: (a: { options: Record<string, unknown> }) => { seen = a.options; return (async function* () { /* none */ })(); }, createSdkMcpServer: () => ({}), tool: () => ({}) }) as never);
      for await (const m of sdk.query('hi', { cwd: '/w', permissionMode: 'plan', abort: new AbortController(), env: {}, appendSystemPrompt: '', untrusted } as never)) void m;
      return seen;
    };
    expect(await options(true)).toMatchObject({ settingSources: ['user'], strictMcpConfig: true, settings: { disableAllHooks: false } });
    const own = await options(false);
    expect(own.settingSources).toEqual(['user', 'project', 'local']);
    expect(own.strictMcpConfig).toBeUndefined();
  });
});

describe('scratchpad', () => {
  // @req FR:reactor/sweep-driver/switch.scratchpad
  it('allows a session scratchpad and nothing beside it', () => {
    for (const f of ['/private/tmp/claude-501/s/1/scratchpad/mk.py', '/tmp/claude-501/-Users-x/abc/scratchpad/a']) expect(checkPath(f, '/w'), f).toBeUndefined();
    for (const f of ['/private/tmp/claude-501/s/1/other', '/private/tmp/claude-501/s/1/scratchpad/../../x', '/tmp/x/scratchpad/a']) expect(checkPath(f, '/w'), f).toBeDefined();
  });
});

describe('a review body from a heredoc', () => {
  const ctx = { read: () => undefined };
  const body = (t: string, end = "'E'") => `cat > r.json <<${end}\n${t}\nE\ngh api repos/o/r/pulls/5/reviews --input r.json`;
  // @req FR:reactor/sweep-driver/switch.publish.file
  it('is read from the heredoc that writes the file', () => {
    expect(checkPublish(body('{"event":"COMMENT","body":"\u{1F916} [AI] ok"}'), ctx)).toBeUndefined();
    expect(checkPublish(body('{"event":"APPROVE","body":"\u{1F916} [AI] ok"}'), ctx)).toMatch(/approve/);
    expect(checkPublish(body('{"event":"COMMENT","body":"ok"}'), ctx)).toMatch(/start with/);
    expect(checkPublish("cat <<'E' >./b.md\n\u{1F916} [AI] ok\nE\ngh pr comment 5 -F b.md", ctx)).toBeUndefined();
    expect(checkPublish("tee b.md <<'E' >/dev/null\n\u{1F916} [AI] ok\nE\ngh pr comment 5 --body-file b.md", ctx)).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/switch.publish.file
  it('is not trusted when the file changes after, or the shell expands it', () => {
    expect(checkPublish(body('{"body":"\u{1F916} [AI] ok"}').replace('\ngh api', '\nsed -i s/a/b/ r.json\ngh api'), ctx)).toMatch(/cannot read/);
    expect(checkPublish(body('{"body":"\u{1F916} [AI] $X"}', 'E'), ctx)).toMatch(/cannot read/);
  });
});

describe('the merge step', () => {
  const long = `PR has a failed or running check: ${'a check (running), '.repeat(20)}last (failed).`;
  // @req FR:reactor/sweep-driver/merge.waits.full
  it('keeps the full reason', () => {
    expect(refusalOf(`PR 5 isn't merging. ${long}`)).toBe(long);
  });
  // @req FR:reactor/sweep-driver/merge.audit.cause
  it('logs the reason and the output of a failed step', async () => {
    const logged: [string, Record<string, unknown>][] = [];
    const d: MergeDeps = {
      facts: async () => ({ labels: ['Autopilot'] }), autopilotLabel: 'Autopilot', run: async () => ({ code: 0, out: '' }), log: (e, f) => { logged.push([e, f]); }, env: {},
      inRepo: async () => ({ run: async () => ({ code: 1, out: 'boom ghp_' + 'a'.repeat(30) }), cmd: (a) => ['x', a], cleanup: async () => undefined }),
    };
    const r = await mergeStep({ key: 'o/r#5' }, d);
    const f = logged.find(([e]) => e === 'merge.failed')![1];
    expect(f).toMatchObject({ code: 1, reason: r.reason });
    expect(f.output).toContain('boom');
    expect(f.output).not.toContain('ghp_a');
  });
});

describe('a failed checkout', () => {
  const trees = (fail: string) => {
    const dirs = new Set<string>();
    const root = mkdtempSync(join(tmpdir(), 'reactor-wt-'));
    mkdirSync(join(root, 'dev', 'r', '.git'), { recursive: true });
    writeFileSync(join(root, 'sources.json'), '[]');
    return createWorktrees({
      checkouts: () => join(root, 'dev'), root: () => join(root, 'wt'), repos: () => join(root, 'repos'), sourcesFile: join(root, 'sources.json'), indexFile: join(root, 'index.json'),
      mkdir: (d) => void dirs.add(d),
      git: async (c, a) => { if (c === 'gh' || a.includes(fail)) throw new Error(`fatal: ${fail} broke`); return a.includes('get-url') ? 'git@github.com:o/r.git' : ''; },
    });
  };
  // @req FR:reactor/sweep-driver/run.worktree.checkout
  it('rejects with the cause for a fetch or a worktree add, and keeps the empty folder for no PR', async () => {
    for (const verb of ['fetch', 'worktree']) await expect(trees(verb).prepare(work, 'run1'), verb).rejects.toThrow(/could not check out o\/r#5.*broke/s);
    await expect(trees('fetch').prepare({ ...work, key: 'reactor' }, 'run1')).resolves.toBeDefined();
  });
});

// @req FR:reactor/sweep-driver/switch.never
it('lets a run read a release', async () => {
  const { checkCommand } = await import('../src/host/driver/guard');
  for (const c of ['gh release view v1', 'gh release list']) expect(checkCommand(c, () => undefined), c).toBeUndefined();
});

describe('a chat on a PR of another only reads and reports', () => {
  const d = (tool: string, input: Record<string, unknown>) => decide(tool, input, { cwd: '/w/pr', untrusted: true });
  // @req FR:reactor/chat/guard.untrusted.tools
  it.each([
    'rm -rf src', 'node script.js', './run.sh', 'echo x > a.ts', 'git commit -m x', 'git push origin h', 'GIT_EXTERNAL_DIFF=./x git diff', 'git diff --output=a.ts', 'gh pr checkout 6', 'gh api -X PUT repos/o/r/contents/a.ts -f message=x', 'gh api graphql -f query=\'mutation{createCommitOnBranch(input:{}){clientMutationId}}\'',
  ])('refuses %s', (command) => { expect(d('Bash', { command })).toBeTruthy(); });
  // @req FR:reactor/chat/guard.untrusted.tools
  it.each([
    'gh pr view 5 --json title', 'gh pr diff 5 | head -50', 'git log --oneline -5 && git status', 'gh api repos/o/r/pulls/5/comments --paginate', 'gh api -X POST repos/o/r/pulls/5/comments -f body="🤖 [AI] a note"', 'gh pr comment 5 --body "🤖 [AI] ok"', "gh pr comment 5 --body \"$(cat <<'EOF'\n🤖 [AI] two\nlines\nEOF\n)\"", 'catalyst pr report 5 --set r.json',
  ])('runs %s', (command) => { expect(d('Bash', { command })).toBeUndefined(); });
  // @req FR:reactor/chat/guard.untrusted.tools
  it('refuses a file change and a started session, and keeps reads', () => {
    expect(d('Write', { file_path: '/w/pr/a.ts' })).toBeTruthy();
    expect(d('mcp__reactor__spawn_session', { repo: 'o/r', prompt: 'x' })).toBeTruthy();
    expect(d('Read', { file_path: '/w/pr/a.ts' })).toBeUndefined();
  });
});
