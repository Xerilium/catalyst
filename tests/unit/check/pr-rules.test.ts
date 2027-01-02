/**
 * Tests for the pr.* check rules and pull request title loading.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadFeatureIds, loadPullRequest } from '../../../src/check/documents.js';
import { getRule } from '../../../src/check/registry.js';
import { runChecks } from '../../../src/check/runner.js';
import type { Document } from '../../../src/check/types.js';

const FEATURES = ['cli-check', 'feature-context', 'group/nested'];

function run(id: string, title: string, scopes: string[] = FEATURES) {
  const rule = getRule(id);
  if (!rule) throw new Error('no rule ' + id);
  return rule.check({ path: 'pull-request', content: title, scopes });
}
const texts = (id: string, title: string, scopes?: string[]) => run(id, title, scopes).map((f) => f.text);
const IDS = ['pr.title-format', 'pr.title-subject', 'pr.title-clean', 'pr.title-scope'];

describe('pr.title-* rules', () => {
  // @req FR:cli-check/pr-title.output
  it('accepts a conventional title with a feature scope and sentence-case subject under every rule', () => {
    for (const id of IDS) {
      expect(run(id, 'feat(cli-check): Add a PR title rule')).toEqual([]);
      expect(run(id, 'ci(group/nested): Pin the runner')).toEqual([]);
      expect(getRule(id)?.documents).toBe('pull-request');
    }
  });

  // @req FR:cli-check/pr-title.format
  it.each(['Add a rule', 'feat: Add a rule', 'feat(cli-check) Add a rule', 'wip(cli-check): Add a rule', ''])(
    'flags a title that is not type(scope): subject: "%s"',
    (title) => {
      const found = run('pr.title-format', title);
      expect(found).toHaveLength(1);
      expect(found[0].line).toBe(1);
      expect(found[0].text).toContain('type(scope): Subject');
      for (const id of ['pr.title-subject', 'pr.title-scope']) {expect(run(id, title)).toEqual([]);}
    }
  );

  // @req FR:cli-check/pr-title.scope
  it('flags a scope that is not a feature ID (PR 394 case)', () => {
    expect(texts('pr.title-scope', 'fix(unknown-area): Do not crash planning')).toEqual(['scope "unknown-area" is not a feature ID']);
    expect(texts('pr.title-scope', 'fix(devops-build): Drop the pnpm cache')).toEqual(['scope "devops-build" is not a feature ID']);
    expect(run('pr.title-format', 'fix(unknown-area): Do not crash planning')).toEqual([]);
  });

  // @req FR:cli-check/pr-title.scope.strict
  it('allows no scope outside the feature IDs by default, so ci, deps, and docs are types only', () => {
    for (const scope of ['ci', 'deps', 'docs', 'release']) {
      expect(texts('pr.title-scope', `chore(${scope}): Bump things`)).toEqual([`scope "${scope}" is not a feature ID`]);
    }
  });

  // @req FR:cli-check/pr-title.scope.allow
  it('accepts a scope the repo allows beyond the feature IDs', () => {
    expect(run('pr.title-scope', 'chore(deps): Bump things', [...FEATURES, 'deps'])).toEqual([]);
    expect(texts('pr.title-scope', 'chore(ci): Bump things', [...FEATURES, 'deps'])).toEqual(['scope "ci" is not a feature ID']);
  });

  // @req FR:cli-check/pr-title.subject
  it('flags a subject that is not sentence case', () => {
    expect(texts('pr.title-subject', 'feat(cli-check): add a rule')).toEqual(['subject not sentence case: add a rule']);
    expect(run('pr.title-scope', 'feat(cli-check): add a rule')).toEqual([]);
  });

  // @req FR:cli-check/pr-title.clean
  it('flags an emoji', () => {
    expect(texts('pr.title-clean', 'feat(cli-check): Add a rule ✨')).toEqual(['emoji: feat(cli-check): Add a rule ✨']);
  });

  // @req FR:cli-check/pr-title.clean
  it.each(['🤖 [AI] feat(cli-check): Add a rule', '[AI] feat(cli-check): Add a rule', '[Catalyst] feat(cli-check): Add a rule'])(
    'flags an AI prefix once, and leaves the shape to the format rule: %s',
    (title) => {
      expect(texts('pr.title-clean', title).some((t) => t.startsWith('AI prefix'))).toBe(true);
      expect(run('pr.title-format', title)).toEqual([]);
    }
  );

  // @req FR:cli-check/registry.pure
  it('does not throw without scopes and skips the scope check', () => {
    expect(getRule('pr.title-scope')?.check({ path: 'pull-request', content: 'feat(x): Add' })).toEqual([]);
  });
});

describe('loadPullRequest', () => {
  let dir: string;
  let noEvent: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-pr-'));
    fs.mkdirSync(path.join(dir, '.xe', 'features', 'a'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.xe', 'features', 'a', 'spec.md'), '# a');
    fs.mkdirSync(path.join(dir, 'bin'));
    noEvent = path.join(dir, 'no-event.json');
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const fakeGh = (body: string): string => {
    const file = path.join(dir, 'bin', 'gh');
    fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return file;
  };
  const ghJson = (pr: object): string => fakeGh(`echo '${JSON.stringify(pr)}'`);
  const event = (payload: object): string => {
    const file = path.join(dir, 'event.json');
    fs.writeFileSync(file, JSON.stringify(payload));
    return file;
  };
  const posix = process.platform === 'win32' ? it.skip : it;

  // @req FR:cli-check/pr-title.input
  // @req FR:cli-check/rollout.input
  posix('reads the title, ready state, and feature IDs from gh', () => {
    const gh = ghJson({ title: 'feat(a): Add thing', isDraft: false, state: 'OPEN' });
    expect(loadPullRequest(dir, { gh, eventPath: noEvent })).toEqual({
      path: 'pull-request',
      content: 'feat(a): Add thing',
      scopes: ['a'],
      pullRequestReady: true,
    });
    expect(loadFeatureIds(dir)).toEqual(['a']);
  });

  // @req FR:cli-check/rollout.input
  posix('reports a draft or closed pull request as not ready', () => {
    expect(loadPullRequest(dir, { gh: ghJson({ title: 't', isDraft: true, state: 'OPEN' }), eventPath: noEvent })?.pullRequestReady).toBe(false);
    expect(loadPullRequest(dir, { gh: ghJson({ title: 't', isDraft: false, state: 'MERGED' }), eventPath: noEvent })?.pullRequestReady).toBe(false);
  });

  // @req FR:cli-check/pr-title.input
  // @req FR:cli-check/rollout.input
  it('prefers the GitHub Actions event payload over gh', () => {
    const eventPath = event({ pull_request: { title: 'fix(a): Payload', draft: false, state: 'open' } });
    expect(loadPullRequest(dir, { gh: path.join(dir, 'bin', 'missing'), eventPath })).toEqual({
      path: 'pull-request',
      content: 'fix(a): Payload',
      scopes: ['a'],
      pullRequestReady: true,
    });
    const draftPath = event({ pull_request: { title: 't', draft: true, state: 'open' } });
    expect(loadPullRequest(dir, { gh: path.join(dir, 'bin', 'missing'), eventPath: draftPath })?.pullRequestReady).toBe(false);
  });

  // @req FR:cli-check/pr-title.skip
  it('falls back to gh when the event payload has no pull request', () => {
    const eventPath = event({ ref: 'refs/heads/main' });
    expect(loadPullRequest(dir, { gh: path.join(dir, 'bin', 'missing'), eventPath })).toBeUndefined();
  });

  // @req FR:cli-check/pr-title.skip
  posix('skips when gh fails (no PR, unauthenticated, offline)', () => {
    const gh = fakeGh('echo "no pull requests found" >&2; exit 1');
    expect(loadPullRequest(dir, { gh, eventPath: noEvent })).toBeUndefined();
  });

  // @req FR:cli-check/pr-title.skip
  it('skips when gh is not installed', () => {
    expect(loadPullRequest(dir, { gh: path.join(dir, 'bin', 'gh'), eventPath: noEvent })).toBeUndefined();
  });

  // @req FR:cli-check/pr-title.skip
  posix('skips when gh prints nothing or no title', () => {
    expect(loadPullRequest(dir, { gh: fakeGh('exit 0'), eventPath: noEvent })).toBeUndefined();
    expect(loadPullRequest(dir, { gh: ghJson({ title: '', isDraft: false, state: 'OPEN' }), eventPath: noEvent })).toBeUndefined();
  });
});

describe('runChecks with a pull request', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-pr-run-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pr: Document = { path: 'pull-request', content: 'fix(unknown-area): Do not crash', scopes: ['cli-check'] };

  // @req FR:cli-check/pr-title.output
  it('reports the finding against pull-request at line 1 with the default warning severity', async () => {
    const { findings } = await runChecks({ root: dir, patterns: ['pr.*'], loadPullRequest: () => pr });
    expect(findings).toEqual([
      { file: 'pull-request', line: 1, rule: 'pr.title-scope', severity: 'warning', text: 'scope "unknown-area" is not a feature ID' },
    ]);
  });

  // @req FR:cli-check/pr-title.scope.allow
  it('accepts a scope listed in check.prTitleScopes', async () => {
    fs.mkdirSync(path.join(dir, '.xe', 'config'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.xe', 'config', 'catalyst.json'), JSON.stringify({ check: { prTitleScopes: ['unknown-area'] } }));
    const { findings } = await runChecks({ root: dir, patterns: ['pr.*'], loadPullRequest: () => pr });
    expect(findings).toEqual([]);
  });

  // @req FR:cli-check/pr-title.skip
  it('reports nothing when there is no pull request', async () => {
    const { findings } = await runChecks({ root: dir, patterns: ['pr.*'], loadPullRequest: () => undefined });
    expect(findings).toEqual([]);
  });

  // @req FR:cli-check/pr-title.filter
  it('leaves the pull request out of scope under a feature filter', async () => {
    const load = vi.fn(() => pr);
    const { findings } = await runChecks({ root: dir, feature: 'cli-check', patterns: ['pr.*'], loadPullRequest: load });
    expect(findings).toEqual([]);
    expect(load).not.toHaveBeenCalled();
  });

  // @req FR:cli-check/severity.disable
  it('does not look up the pull request when no pr rule is selected or enabled', async () => {
    const load = vi.fn(() => pr);
    await runChecks({ root: dir, patterns: ['spec.*'], loadPullRequest: load });
    fs.mkdirSync(path.join(dir, '.xe', 'config'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.xe', 'config', 'catalyst.json'), JSON.stringify({ check: { rules: { 'pr.*': 'disable' } } }));
    await runChecks({ root: dir, loadPullRequest: load });
    expect(load).not.toHaveBeenCalled();
  });
});
