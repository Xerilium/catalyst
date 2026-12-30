/**
 * Tests for the github-pr-local-ci action
 */

// @req FR:playbook-actions-git/github-pr-local-ci.@action
// @req FR:playbook-actions-git/github-pr-local-ci.no-shell
// @req FR:playbook-actions-git/github-pr-local-ci.output
// @req FR:playbook-actions-git/$pr-local-ci-result

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { GitHubPRLocalCIAction } from '@playbooks/actions/git/pr-local-ci-action';
import { readPullRequest } from '@playbooks/actions/git/pr-get-action';
import type { PRSnapshot } from '@playbooks/actions/git/types';

jest.mock('child_process', () => ({ execSync: jest.fn(), execFileSync: jest.fn() }));
jest.mock('@playbooks/actions/git/pr-get-action', () => ({
  ...jest.requireActual('@playbooks/actions/git/pr-get-action'),
  readPullRequest: jest.fn(),
}));

const exec = execFileSync as jest.MockedFunction<typeof execFileSync>;
const read = readPullRequest as jest.MockedFunction<typeof readPullRequest>;

const SHA = 'abcdef0123456789abcdef0123456789abcdef01';

const snapshot = (over: Partial<PRSnapshot> = {}): PRSnapshot => ({
  number: 7, headSha: SHA, headRef: 'feat', baseRef: 'main', changedFiles: ['a.ts'],
  checkSource: 'local', checksPassed: false, checks: [{ name: 'Local CI', state: 'pending' }],
  authoredByViewer: true, sameRepository: true, ...over,
} as PRSnapshot);

const CI = `
name: CI
on:
  pull_request:
    branches: [main]
env:
  TOP: top
jobs:
  build:
    env:
      JOB: job
    steps:
      - uses: actions/checkout@v4
      - name: install
        run: pnpm install
      - name: test
        working-directory: sub
        env:
          STEP: step
        run: pnpm test
`;

let commands: { cmd: string; args: string[]; cwd?: string; env?: NodeJS.ProcessEnv }[];
let worktree: string;

/** Answer git, gh, and bash; `workflows` are written into the worktree when it is added */
function setup(opts: { workflows?: Record<string, string>; failOn?: string; headNow?: string; fetched?: string } = {}) {
  commands = [];
  exec.mockReset();
  read.mockReset().mockReturnValue(snapshot());
  exec.mockImplementation(((cmd: string, args: string[], o?: { cwd?: string; env?: NodeJS.ProcessEnv }) => {
    commands.push({ cmd, args, cwd: o?.cwd, env: o?.env });
    const a = args.join(' ');
    if (cmd === 'git') {
      if (a.startsWith('rev-parse')) { return `${opts.fetched ?? SHA}\n`; }
      if (args[0] === 'worktree' && args[1] === 'add') {
        worktree = args[3];
        fs.mkdirSync(path.join(worktree, '.github', 'workflows'), { recursive: true });
        fs.mkdirSync(path.join(worktree, 'sub'), { recursive: true });
        for (const [name, text] of Object.entries(opts.workflows ?? { 'ci.yml': CI })) {
          fs.writeFileSync(path.join(worktree, '.github', 'workflows', name), text);
        }
      }
      return '';
    }
    if (cmd === 'bash') {
      if (opts.failOn && args[2].includes(opts.failOn)) {
        throw Object.assign(new Error('Command failed'), { status: 1, stdout: 'out line\n', stderr: 'boom\n' });
      }
      return '';
    }
    if (a.startsWith('pr view')) { return JSON.stringify({ headRefOid: opts.headNow ?? SHA }); }
    if (a.startsWith('pr comment')) { return 'https://github.com/o/r/pull/7#issuecomment-1\n'; }
    return '';
  }) as never);
}

const run = (extra: object = {}) => new GitHubPRLocalCIAction().execute({ pr: 7, repository: 'o/r', ...extra });
const bashed = () => commands.filter((c) => c.cmd === 'bash').map((c) => c.args[2]);
const comments = () => commands.filter((c) => c.cmd === 'gh' && c.args[0] === 'pr' && c.args[1] === 'comment');
const gitCalls = () => commands.filter((c) => c.cmd === 'git').map((c) => c.args.join(' '));

describe('GitHubPRLocalCIAction', () => {
  // @req FR:playbook-actions-git/github-pr-local-ci.needed
  it.each([
    ['source is remote', { checkSource: 'remote' as const }],
    ['a pass comment exists', { checksPassed: true, checks: [{ name: 'Local CI', state: 'pass' as const }] }],
    ['remote-local with workflows awaited', { checkSource: 'remote-local' as const, checks: [] }],
    ['a real check is reported', { checks: [{ name: 'build', state: 'pending' as const }] }],
  ])('does nothing when %s', async (_n, over) => {
    setup();
    read.mockReturnValue(snapshot(over));
    const r = await run();
    expect(r.code).toBe('Success');
    expect((r.value as { ran: boolean }).ran).toBe(false);
    expect(gitCalls()).toEqual([]);
    expect(comments()).toEqual([]);
  });

  // @req FR:playbook-actions-git/github-pr-local-ci.author-only
  it('does nothing for a PR the signed-in user did not author', async () => {
    setup();
    read.mockReturnValue(snapshot({ authoredByViewer: false }));
    const r = await run();
    expect(r.value).toMatchObject({ ran: false });
    expect(gitCalls()).toEqual([]);
    expect(comments()).toEqual([]);
  });

  // @req FR:playbook-actions-git/github-pr-local-ci.same-repo
  it('never runs a fork', async () => {
    setup();
    read.mockReturnValue(snapshot({ sameRepository: false }));
    const r = await run();
    expect(r.value).toMatchObject({ ran: false });
    expect(gitCalls()).toEqual([]);
    expect(bashed()).toEqual([]);
  });

  // @req FR:playbook-actions-git/github-pr-local-ci.run
  // @req FR:playbook-actions-git/github-pr-local-ci.run.step
  // @req FR:playbook-actions-git/github-pr-local-ci.run.worktree
  it('runs steps in order, honors cwd and env, and removes the worktree', async () => {
    setup();
    await run();
    expect(bashed()).toEqual(['pnpm install', 'pnpm test']);
    const steps = commands.filter((c) => c.cmd === 'bash');
    expect(steps[0].args.slice(0, 2)).toEqual(['-e', '-c']);
    expect(steps[1].cwd).toBe(path.join(worktree, 'sub'));
    expect(steps[1].env).toMatchObject({ TOP: 'top', JOB: 'job', STEP: 'step', CI: 'true' });
    expect(gitCalls()[0]).toBe('fetch origin refs/pull/7/head');
    expect(gitCalls().some((g) => g.startsWith('worktree remove --force'))).toBe(true);
    expect(fs.existsSync(worktree)).toBe(false);
  });

  // @req FR:playbook-actions-git/github-pr-local-ci.pass-comment
  it('posts a comment that starts with the pass prefix and names the full head SHA', async () => {
    setup();
    const r = await run();
    expect(r.value).toMatchObject({ ran: true, passed: true, commentUrl: 'https://github.com/o/r/pull/7#issuecomment-1' });
    expect(comments()).toHaveLength(1);
    const body = comments()[0].args[comments()[0].args.indexOf('--body') + 1];
    expect(body.startsWith('🤖 [AI] local CI passed')).toBe(true);
    expect(body).toContain(SHA);
  });

  // @req FR:playbook-actions-git/github-pr-local-ci.no-comment-on-fail
  // @req FR:playbook-actions-git/github-pr-local-ci.run
  it('stops at the first failing step, posts nothing, and returns the output tail', async () => {
    setup({ failOn: 'pnpm install' });
    const r = await run();
    expect(bashed()).toEqual(['pnpm install']);
    expect(comments()).toEqual([]);
    expect(r.value).toMatchObject({ ran: true, passed: false });
    const v = r.value as { failedStep: string; outputTail: string };
    expect(v.failedStep).toContain('install');
    expect(v.outputTail).toContain('boom');
    expect(gitCalls().some((g) => g.startsWith('worktree remove'))).toBe(true);
  });

  // @req FR:playbook-actions-git/github-pr-local-ci.skipped
  // @req FR:playbook-actions-git/github-pr-local-ci.skipped.expression
  // @req FR:playbook-actions-git/github-pr-local-ci.run.own-workflow
  it('skips and reports uses and expression steps and the own workflow, and still posts the pass', async () => {
    setup({
      workflows: {
        'ci.yml': `
on: pull_request
jobs:
  main:
    steps:
      - uses: actions/checkout@v4
      - run: echo \${{ github.sha }}
      - run: echo ok
`,
        'catalyst-pr.yml': 'name: Catalyst PR\non: pull_request\njobs:\n  x:\n    steps:\n      - run: echo own\n',
        'deploy.yml': 'on:\n  push:\n    branches: [release]\njobs:\n  x:\n    steps:\n      - run: echo deploy\n',
      },
    });
    const r = await run();
    expect(bashed()).toEqual(['echo ok']);
    const skipped = (r.value as { skipped: string[] }).skipped.join('\n');
    expect(skipped).toMatch(/not a run step/);
    expect(skipped).toMatch(/GitHub expression/);
    expect(skipped).toMatch(/catalyst-pr\.yml/);
    expect(skipped).not.toMatch(/deploy/);
    // @req FR:playbook-actions-git/github-pr-local-ci.pass-comment
    expect(comments()).toHaveLength(1);
  });

  // @req FR:playbook-actions-git/github-pr-local-ci.skipped
  // @req FR:playbook-actions-git/github-pr-local-ci.skipped.job
  // @req FR:playbook-actions-git/github-pr-local-ci.skipped.job.report
  it('skips matrix, service, and conditional jobs, runs nothing, and posts no pass', async () => {
    setup({
      workflows: {
        'ci.yml': `
on: pull_request
jobs:
  matrix:
    strategy:
      matrix:
        node: [18, 20]
    steps:
      - run: echo matrix
  db:
    services:
      pg:
        image: postgres
    steps:
      - run: echo db
  deploy:
    if: github.event_name == 'push'
    steps:
      - run: echo deploy
  main:
    steps:
      - run: echo ok
`,
      },
    });
    const r = await run();
    expect(bashed()).toEqual([]);
    expect(comments()).toEqual([]);
    expect(r.value).toMatchObject({ ran: false });
    const v = r.value as { reason: string; skipped: string[] };
    expect(v.reason).toMatch(/job matrix.*job db.*job deploy/);
    const skipped = v.skipped.join('\n');
    expect(skipped).toMatch(/matrix: uses a matrix/);
    expect(skipped).toMatch(/db: uses services/);
    expect(skipped).toMatch(/deploy: has a condition/);
  });

  // @req FR:playbook-actions-git/github-pr-local-ci.skipped.job.empty
  it('treats a reusable-workflow job and a uses-only job as skipped, and posts no pass', async () => {
    setup({
      workflows: {
        'ci.yml': `
on: pull_request
jobs:
  tests:
    uses: ./.github/workflows/tests.yml
  action:
    steps:
      - uses: some/test-action@v1
  lint:
    steps:
      - run: echo lint
`,
      },
    });
    const r = await run();
    expect(bashed()).toEqual([]);
    expect(comments()).toEqual([]);
    const v = r.value as { ran: boolean; reason: string; skipped: string[] };
    expect(v.ran).toBe(false);
    expect(v.reason).toMatch(/job tests.*job action/);
    expect(v.skipped.join('\n')).toMatch(/tests: calls another workflow/);
    expect(v.skipped.join('\n')).toMatch(/action: runs no step locally/);
  });

  // @req FR:playbook-actions-git/github-pr-local-ci.skipped.none
  it('posts nothing when no step can run', async () => {
    setup({ workflows: { 'ci.yml': 'on: pull_request\njobs:\n  m:\n    strategy:\n      matrix:\n        a: [1]\n    steps:\n      - run: echo x\n' } });
    const r = await run();
    expect(r.value).toMatchObject({ ran: false });
    expect(comments()).toEqual([]);
  });

  // @req FR:playbook-actions-git/github-pr-local-ci.skipped
  it('skips container, Windows, and invalid-YAML jobs, and posts no pass', async () => {
    setup({
      workflows: {
        'ci.yml': 'on: pull_request\njobs:\n  c:\n    container: node:20\n    steps:\n      - run: echo c\n  w:\n    runs-on: windows-latest\n    steps:\n      - run: echo w\n',
        'bad.yml': 'on: [\n',
      },
    });
    const r = await run();
    expect(bashed()).toEqual([]);
    expect(comments()).toEqual([]);
    const v = r.value as { ran: boolean; skipped: string[] };
    expect(v.ran).toBe(false);
    expect(v.skipped.join('\n')).toMatch(/c: runs in a container/);
    expect(v.skipped.join('\n')).toMatch(/w: runs on Windows/);
    expect(v.skipped.join('\n')).toMatch(/bad\.yml: not valid YAML/);
  });

  // @req FR:playbook-actions-git/github-pr-local-ci.skipped.none.no-workflow
  it('posts a pass that says no CI workflow runs when none applies to the PR', async () => {
    setup({ workflows: { 'deploy.yml': 'on:\n  push:\n    branches: [release]\njobs:\n  x:\n    steps:\n      - run: echo deploy\n' } });
    const r = await run();
    expect(bashed()).toEqual([]);
    expect(comments()).toHaveLength(1);
    const body = comments()[0].args[comments()[0].args.indexOf('--body') + 1];
    expect(body.startsWith(`🤖 [AI] local CI passed for ${SHA}`)).toBe(true);
    expect(body).toContain('No CI workflow runs on this PR.');
    expect(r.value).toMatchObject({ ran: false, commentUrl: 'https://github.com/o/r/pull/7#issuecomment-1' });
  });

  // @req FR:playbook-actions-git/github-pr-local-ci.pass-comment.head-moved
  it('posts nothing when the head moved during the run', async () => {
    setup({ headNow: '1111111111111111111111111111111111111111' });
    const r = await run();
    expect(r.value).toMatchObject({ ran: true, passed: true });
    expect(comments()).toEqual([]);
  });

  // @req FR:playbook-actions-git/github-pr-local-ci.run
  it('stops when the fetched head differs from the one read', async () => {
    setup({ fetched: '2222222222222222222222222222222222222222' });
    const r = await run();
    expect(r.value).toMatchObject({ ran: false });
    expect(bashed()).toEqual([]);
    expect(gitCalls().some((g) => g.startsWith('worktree add'))).toBe(false);
  });

  // @req FR:playbook-actions-git/github-pr-local-ci.dry-run
  it('runs and posts nothing on a dry run', async () => {
    setup();
    const r = await run({ dryRun: true });
    expect(r.value).toMatchObject({ ran: false });
    expect(gitCalls()).toEqual([]);
    expect(bashed()).toEqual([]);
    expect(comments()).toEqual([]);
  });

  // @req FR:playbook-actions-git/github-pr-local-ci.input
  it('rejects an invalid PR number', async () => {
    setup();
    const r = await new GitHubPRLocalCIAction().execute({ pr: 0 } as never);
    expect(r.code).toBe('GitHubPRLocalCIConfigInvalid');
  });
});

describe('GitHubPRLocalCIAction run folder', () => {
  // @req FR:playbook-engine/state.runs-dir.private
  it('keeps the Catalyst run folder out of the repository CI steps', async () => {
    process.env.CATALYST_RUNS_DIR = '/private-runs';
    try {
      setup();
      await run();
      const steps = commands.filter((c) => c.cmd === 'bash');
      expect(steps.length).toBeGreaterThan(0);
      for (const step of steps) { expect(step.env).not.toHaveProperty('CATALYST_RUNS_DIR'); }
    } finally {
      delete process.env.CATALYST_RUNS_DIR;
    }
  });
});
