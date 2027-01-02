import { describe, expect, it } from 'vitest';
import { causeOf, crashed, DETAIL_MAX, detailLine, errorLine, redact } from '../src/host/driver/errors';

/** The output of `catalyst pr` that ended on an uncaught exception, as Node.js prints it. */
const CRASH = [
  'Reading PR 1213...',
  '/home/u/.npm/_npx/1/node_modules/@xerilium/catalyst/dist/cli.js:812',
  '      throw new Error(`gh api failed: ${stderr}`);',
  '            ^',
  '',
  'Error: gh api failed: HTTP 502 Bad Gateway',
  '    at run (/home/u/.npm/_npx/1/node_modules/@xerilium/catalyst/dist/cli.js:812:13)',
  '    at process.processTicksAndRejections (node:internal/process/task_queues:105:5) {',
  '  code: 1,',
  "  stderr: 'HTTP 502 Bad Gateway'",
  '}',
  '',
  'Node.js v22.17.0',
].join('\n');

describe('errorLine', () => {
  // @req FR:reactor/sweep-driver/status.history.plain
  it('says the first line that names the error, with no stack frames, no Node.js footer, and no stray braces', () => {
    expect(errorLine(CRASH)).toBe('Error: gh api failed: HTTP 502 Bad Gateway.');
    expect(crashed(CRASH)).toBe(true);
  });
  // @req FR:reactor/sweep-driver/status.history.plain
  it('says nothing for the tail that the old notice showed, so the notice falls back to the exit code', () => {
    expect(errorLine('}\nNode.js v22.17.0')).toBeUndefined();
    expect(errorLine('}\n\nNode.js v22.17.0\n')).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/status.history.plain
  it('names a JSON parse crash and a plain error line, and keeps the last plain line when no line names an error', () => {
    expect(errorLine('undefined:1\n{"a":\n     ^\n\nSyntaxError: Unexpected end of JSON input\n    at JSON.parse (<anonymous>)\n\nNode.js v22.17.0')).toBe('SyntaxError: Unexpected end of JSON input.');
    expect(errorLine('Checking PR 7\nerror: PR 7 is closed')).toBe('error: PR 7 is closed.');
    expect(errorLine('Checking PR 7\nThe base branch moved.\n')).toBe('The base branch moved.');
    expect(crashed('The base branch moved.')).toBe(false);
  });
  it('cuts a long line', () => {
    expect(errorLine(`Error: ${'x'.repeat(400)}`)!.length).toBe(200);
  });
});

describe('redact', () => {
  // @req FR:reactor/sweep-driver/status.details.keep
  it('hides tokens and secret values, writes each home folder as ~, and keeps the last 8 KB', () => {
    const out = [
      'at run (/home/dev/.npm/_npx/1/node_modules/cli.js:1:1)',
      'cwd /Users/someone/dev/repo',
      'GH_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789',
      'Authorization: Bearer abc.def.ghi',
      'key github_pat_11ABCDEFG0123456789_abcdefghijklmnop',
      '"api_key": "sk-ant-api03-secretvalue"',
    ].join('\n');
    const r = redact(out, '/home/dev')!;
    expect(r).toContain('at run (~/.npm/_npx/1/node_modules/cli.js:1:1)');
    expect(r).toContain('cwd ~/dev/repo');
    expect(r).not.toMatch(/ghp_|github_pat_|sk-ant-|abc\.def\.ghi|someone/);
    expect(r).toContain('Authorization: Bearer [redacted]');
    expect(redact('x'.repeat(DETAIL_MAX + 10))!.length).toBe(DETAIL_MAX);
    expect(redact('')).toBeUndefined();
  });
});

describe('the cause of a failed package or catalyst command', () => {
  // @req FR:reactor/sweep-driver/cause
  it.each([
    ['npm error code ENOTFOUND\nnpm error network request to https://registry.npmjs.org/x failed', 'Reactor could not reach the package registry. Check your network.'],
    ['npm ERR! code ETIMEDOUT', 'Reactor could not reach the package registry. Check your network.'],
    ['npm error code ECONNRESET', 'Reactor could not reach the package registry. Check your network.'],
    ['npm error code E401\nnpm error Unable to authenticate', 'The package registry denied access. Check your token.'],
    ['npm error code E403\nnpm error 403 Forbidden - GET https://npm.pkg.github.com/x', 'The package registry npm.pkg.github.com denied access.'],
    ['npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/@x%2fy', 'The package @x/y was not found in the registry.'],
    // GitHub Packages answers 404 for a missing version and for a package it will not give: neither is claimed, and the package is named.
    [' ERR_PNPM_FETCH_404  GET https://npm.pkg.github.com/download/@acme/catalog/2.0.0/71f4a0c3: Not Found - 404', 'The package @acme/catalog 2.0.0 is missing from npm.pkg.github.com, or access to it is denied.'],
    ['npm error 404 Not Found - GET https://npm.pkg.github.com/@acme%2fcatalog', 'The package @acme/catalog is missing from npm.pkg.github.com, or access to it is denied.'],
    ['npm error 403 Forbidden - GET https://npm.pkg.github.com/download/@acme/catalog/2.0.0/abc', 'The package registry npm.pkg.github.com denied access to @acme/catalog 2.0.0.'],
    ['npm error code ETARGET\nnpm error notarget No matching version found for @xerilium/catalyst@9.9.9', 'A package version is not in the registry. Update the PR.'],
    ['npm error code ERESOLVE\nnpm error ERESOLVE unable to resolve dependency tree', 'Fix the conflicting dependencies in this repo.'],
    ['npm error code ENOTEMPTY\nnpm error syscall rename', 'A folder blocked the install. Try again.'],
    ['npm error code ENOSPC\nnpm error nospc no space left on device', 'The disk is full. Free some space.'],
    ['npm error code EACCES\nnpm error syscall mkdir', 'Reactor cannot write to a folder in the repo. Check its permissions.'],
    ['zsh: pnpm: command not found', 'pnpm is not installed. Install it, then try again.'],
    ['Error: spawn yarn ENOENT', 'yarn is not installed. Install it, then try again.'],
    // The reason `catalyst` itself prints is the cause, with its code.
    ['ERROR: CLI.Main: Playbook "x/pr.yaml" failed: GitHub resource not found (PlaybookExecutionFailed)\n  ↳ GitHub resource not found (GitHubPRGetNotFound)\n\nCheck that the repository, issue, or PR exists', 'Catalyst stopped: GitHub resource not found. Open the log.'],
    ['npm error could not determine executable to run', 'Catalyst is not installed in the repo.'],
  ])('names the cause of %s', (out, cause) => {
    expect(causeOf(out)).toBe(cause);
  });
  // @req FR:reactor/sweep-driver/cause
  it('names no cause when the output does not show one, and keeps the first error line, redacted and short, for the details', () => {
    expect(causeOf('Error: gh api failed: HTTP 502 Bad Gateway')).toBeUndefined();
    expect(causeOf('')).toBeUndefined();
    expect(detailLine('added 3 packages\nnpm error code E401\nnpm error token ghp_abcdefghijklmnopqrstuvwxyz0123')).toBe('npm error code E401');
    expect(detailLine(`npm error ${'x'.repeat(400)}`)!.length).toBe(300);
    expect(detailLine('npm error auth token=ghp_abcdefghijklmnopqrstuvwxyz0123')).not.toContain('ghp_');
  });
});
