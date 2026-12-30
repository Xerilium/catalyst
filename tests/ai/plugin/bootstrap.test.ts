/**
 * Tests for the AI plugin bootstrap (src/ai/plugin/bootstrap.ts).
 *
 * Uses real temp directories for filesystem detection and an injected runner
 * so no package manager is ever spawned.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  PACKAGE_NAME,
  cacheRoot,
  runsDir,
  usesCatalyst,
  applicablePluginInstalls,
  bootstrap,
  declaredMinVersion,
  detectPackageManager,
  installedVersion,
  isAtLeast,
  isInstalled,
  main,
  planInstall,
  resolveProjectRoot,
  resolveStartDir,
  type Runner,
  type RunResult,
} from '../../../src/ai/plugin/bootstrap';

interface Call {
  command: string;
  args: string[];
  cwd: string;
}

/** Runner that records calls and returns scripted results (default: success). */
function fakeRunner(results: Array<Partial<RunResult>> = []): Runner & { calls: Call[] } {
  const calls: Call[] = [];
  const runner = ((command: string, args: string[], cwd: string): RunResult => {
    calls.push({ command, args, cwd });
    const r = results[calls.length - 1] ?? {};
    return { status: r.status ?? 0, stderr: r.stderr ?? '', stdout: r.stdout, error: r.error };
  }) as Runner & { calls: Call[] };
  runner.calls = calls;
  return runner;
}

function enoent(): NodeJS.ErrnoException {
  const e = new Error('spawn ENOENT') as NodeJS.ErrnoException;
  e.code = 'ENOENT';
  return e;
}

let tmp: string;

function write(rel: string, content = ''): string {
  const p = path.join(tmp, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  return p;
}

function mkdir(rel: string): string {
  const p = path.join(tmp, rel);
  fs.mkdirSync(p, { recursive: true });
  return p;
}

function pkg(rel: string, json: Record<string, unknown>): void {
  write(path.join(rel, 'package.json'), JSON.stringify(json));
}

function installCatalyst(rel = '.'): void {
  pkg(path.join(rel, 'node_modules', PACKAGE_NAME), { name: PACKAGE_NAME, version: '1.0.0' });
}

beforeEach(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'catalyst-bootstrap-')));
  mkdir('.git');
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('resolveStartDir', () => {
  // @req FR:ai-plugin/bootstrap.input
  it('prefers CLAUDE_PROJECT_DIR over the working directory', () => {
    expect(resolveStartDir({ CLAUDE_PROJECT_DIR: '/proj' }, '/cwd')).toBe('/proj');
    expect(resolveStartDir({}, '/cwd')).toBe('/cwd');
  });
});

describe('resolveProjectRoot', () => {
  // @req FR:ai-plugin/bootstrap.root
  it('resolves the outermost pnpm workspace root within the git root', () => {
    write('pnpm-workspace.yaml', 'packages:\n  - packages/*\n');
    pkg('.', { name: 'mono' });
    pkg('packages/app', { name: 'app' });
    expect(resolveProjectRoot(path.join(tmp, 'packages', 'app'))).toBe(tmp);
  });

  // @req FR:ai-plugin/bootstrap.root
  it('resolves a package.json workspaces root', () => {
    pkg('.', { name: 'mono', workspaces: ['packages/*'] });
    pkg('packages/app', { name: 'app' });
    const start = mkdir('packages/app/src');
    expect(resolveProjectRoot(start)).toBe(tmp);
  });

  // @req FR:ai-plugin/bootstrap.root.fallback
  it('falls back to the nearest package.json directory', () => {
    pkg('tools/cli', { name: 'cli' });
    const start = mkdir('tools/cli/src');
    expect(resolveProjectRoot(start)).toBe(path.join(tmp, 'tools', 'cli'));
  });

  // @req FR:ai-plugin/bootstrap.root.fallback
  it('falls back to the git root when no package.json exists', () => {
    const start = mkdir('docs/guides');
    expect(resolveProjectRoot(start)).toBe(tmp);
  });

  // @req FR:ai-plugin/bootstrap.root.fallback
  it('recognizes a worktree .git file as the git root', () => {
    fs.rmSync(path.join(tmp, '.git'), { recursive: true });
    write('.git', 'gitdir: /elsewhere/.git/worktrees/x\n');
    const start = mkdir('src');
    expect(resolveProjectRoot(start)).toBe(tmp);
  });

  // @req FR:ai-plugin/bootstrap.root.fallback
  it('falls back to the start directory outside a git repository', () => {
    fs.rmSync(path.join(tmp, '.git'), { recursive: true });
    const start = mkdir('scratch');
    expect(resolveProjectRoot(start)).toBe(start);
  });
});

describe('isInstalled', () => {
  // @req FR:ai-plugin/bootstrap.installed
  it('detects the package in the project node_modules', () => {
    expect(isInstalled(tmp)).toBe(false);
    installCatalyst();
    expect(isInstalled(tmp)).toBe(true);
  });
});

describe('installedVersion', () => {
  // @req FR:ai-plugin/bootstrap.min-version
  it('reads the installed package version', () => {
    installCatalyst();
    expect(installedVersion(tmp)).toBe('1.0.0');
  });

  // @req FR:ai-plugin/bootstrap.min-version
  it('is undefined when the package is absent', () => {
    expect(installedVersion(tmp)).toBeUndefined();
  });
});

describe('declaredMinVersion', () => {
  // @req FR:ai-plugin/bootstrap.min-version
  // @req FR:ai-plugin/plugin.min-version
  it('reads the minimum from the plugin manifest beside the script', () => {
    mkdir('.claude-plugin');
    write('.claude-plugin/plugin.json', JSON.stringify({ metadata: { minCatalystVersion: '0.3.0' } }));
    expect(declaredMinVersion(mkdir('scripts'))).toBe('0.3.0');
  });

  // @req FR:ai-plugin/bootstrap.min-version
  it('is undefined when there is no plugin manifest', () => {
    expect(declaredMinVersion(mkdir('scripts'))).toBeUndefined();
  });

  // @req FR:ai-plugin/bootstrap.min-version
  it('is undefined when the manifest declares no minimum', () => {
    mkdir('.claude-plugin');
    write('.claude-plugin/plugin.json', JSON.stringify({ version: '0.3.0' }));
    expect(declaredMinVersion(mkdir('scripts'))).toBeUndefined();
  });
});

describe('isAtLeast', () => {
  // @req FR:ai-plugin/bootstrap.min-version
  it.each([
    ['0.3.0', '0.3.0', true],
    ['0.3.1', '0.3.0', true],
    ['0.4.0', '0.3.0', true],
    ['1.0.0', '0.9.9', true],
    ['0.2.9', '0.3.0', false],
    ['0.3.0', '0.3.1', false],
    ['0.9.9', '1.0.0', false],
  ])('%s >= %s is %s', (have, want, expected) => {
    expect(isAtLeast(have, want)).toBe(expected);
  });

  // @req FR:ai-plugin/bootstrap.min-version.prerelease
  it('ignores prerelease suffixes so a local -dev build satisfies its own version', () => {
    expect(isAtLeast('0.3.0-dev', '0.3.0')).toBe(true);
    expect(isAtLeast('0.2.9-dev', '0.3.0')).toBe(false);
  });

  // @req FR:ai-plugin/bootstrap.min-version
  it('passes an unparseable version rather than blocking the user', () => {
    expect(isAtLeast('next', '0.3.0')).toBe(true);
  });
});

describe('detectPackageManager', () => {
  // @req FR:ai-plugin/bootstrap.package-manager
  it('honors the packageManager field over lockfiles', () => {
    pkg('.', { packageManager: 'pnpm@9.12.0' });
    write('package-lock.json', '{}');
    expect(detectPackageManager(tmp)).toEqual({ name: 'pnpm', version: '9.12.0' });
  });

  // @req FR:ai-plugin/bootstrap.package-manager
  it('ignores unknown packageManager values', () => {
    pkg('.', { packageManager: 'deno@2.0.0' });
    write('yarn.lock', '');
    expect(detectPackageManager(tmp).name).toBe('yarn');
  });

  // @req FR:ai-plugin/bootstrap.package-manager.lockfile
  it.each([
    ['pnpm-lock.yaml', 'pnpm'],
    ['yarn.lock', 'yarn'],
    ['bun.lock', 'bun'],
    ['bun.lockb', 'bun'],
    ['package-lock.json', 'npm'],
    ['npm-shrinkwrap.json', 'npm'],
  ])('infers from %s', (lockfile, expected) => {
    write(lockfile, '');
    expect(detectPackageManager(tmp).name).toBe(expected);
  });

  // @req FR:ai-plugin/bootstrap.package-manager.default
  it('defaults to npm', () => {
    expect(detectPackageManager(tmp).name).toBe('npm');
  });
});

describe('planInstall', () => {
  // @req FR:ai-plugin/bootstrap.restore
  it.each([
    ['package-lock.json', 'npm', ['install']],
    ['pnpm-lock.yaml', 'pnpm', ['install']],
    ['yarn.lock', 'yarn', ['install']],
    ['bun.lock', 'bun', ['install']],
  ])('restores dependencies when package.json declares the package (%s)', (lockfile, pm, args) => {
    pkg('.', { devDependencies: { [PACKAGE_NAME]: '^0.2.0' } });
    write(lockfile, '');
    expect(planInstall(tmp)).toMatchObject({ action: 'restore', pm, args });
  });

  // @req FR:ai-plugin/bootstrap.adopt
  it.each([
    ['package-lock.json', 'npm', ['install', '--save-dev', PACKAGE_NAME]],
    ['pnpm-lock.yaml', 'pnpm', ['add', '-D', PACKAGE_NAME]],
    ['yarn.lock', 'yarn', ['add', '-D', PACKAGE_NAME]],
    ['bun.lock', 'bun', ['add', '-d', PACKAGE_NAME]],
  ])('adds the package as a dev dependency when undeclared (%s)', (lockfile, pm, args) => {
    pkg('.', { name: 'app' });
    write(lockfile, '');
    expect(planInstall(tmp)).toMatchObject({ action: 'add', pm, args });
  });

  // @req FR:ai-plugin/bootstrap.adopt
  it('adds with npm in a project without package.json', () => {
    expect(planInstall(tmp)).toMatchObject({
      action: 'add',
      pm: 'npm',
      args: ['install', '--save-dev', PACKAGE_NAME],
    });
  });

  // @req FR:ai-plugin/bootstrap.adopt.workspace-root
  it('passes -w when adding at a pnpm workspace root', () => {
    pkg('.', { name: 'mono' });
    write('pnpm-workspace.yaml', 'packages: []\n');
    write('pnpm-lock.yaml', '');
    expect(planInstall(tmp).args).toEqual(['add', '-D', '-w', PACKAGE_NAME]);
  });

  // @req FR:ai-plugin/bootstrap.adopt.workspace-root
  it('passes -W when adding at a Yarn classic workspace root', () => {
    pkg('.', { name: 'mono', workspaces: ['packages/*'], packageManager: 'yarn@1.22.22' });
    expect(planInstall(tmp).args).toEqual(['add', '-D', '-W', PACKAGE_NAME]);
  });

  // @req FR:ai-plugin/bootstrap.adopt.workspace-root
  it('omits the workspace flag for Yarn Berry', () => {
    pkg('.', { name: 'mono', workspaces: ['packages/*'] });
    write('yarn.lock', '');
    write('.yarnrc.yml', 'nodeLinker: node-modules\n');
    expect(planInstall(tmp).args).toEqual(['add', '-D', PACKAGE_NAME]);
  });
});

describe('bootstrap in the Catalyst repo itself', () => {
  // @req FR:ai-plugin/bootstrap.self
  it('does not add the package as its own dependency', () => {
    pkg('.', { name: PACKAGE_NAME });
    const runner = fakeRunner();
    const result = bootstrap({ start: tmp, runner });
    expect(runner.calls).toHaveLength(0);
    expect(result.exitCode).toBe(1);
    expect(result.message).toContain('Catalyst repo');
  });

  // @req FR:ai-plugin/bootstrap.self.stale
  it('gives a self-specific remedy for a stale install', () => {
    pkg('.', { name: PACKAGE_NAME });
    pkg(path.join('node_modules', PACKAGE_NAME), { name: PACKAGE_NAME, version: '0.2.9-dev' });
    const result = bootstrap({ start: tmp, minVersion: '0.4.0', runner: fakeRunner() });
    expect(result.exitCode).toBe(1);
    expect(result.message).toContain('0.2.9-dev');
    expect(result.message).toContain('Catalyst repo');
    expect(result.message).not.toMatch(/add -D|--save-dev/);
  });
});

describe('bootstrap', () => {
  // @req FR:ai-plugin/bootstrap.installed
  it('takes no action and prints nothing when already installed', () => {
    mkdir('.xe');
    installCatalyst();
    const runner = fakeRunner();
    expect(bootstrap({ start: tmp, runner })).toEqual({ exitCode: 0 });
    expect(runner.calls).toHaveLength(0);
  });

  // @req FR:ai-plugin/bootstrap.installed
  it('installs in any project, Catalyst or not', () => {
    pkg('.', { name: 'new-app' });
    const runner = fakeRunner();
    const result = bootstrap({ start: tmp, runner });
    expect(result.exitCode).toBe(0);
    expect(runner.calls).toEqual([
      { command: 'npm', args: ['install', '--save-dev', PACKAGE_NAME], cwd: tmp },
    ]);
  });

  // @req FR:ai-plugin/bootstrap.restore
  // @req FR:ai-plugin/bootstrap.output
  it('restores a fresh clone in hook mode and reports one line', () => {
    mkdir('.xe');
    pkg('.', { devDependencies: { [PACKAGE_NAME]: '^0.2.0' } });
    write('pnpm-lock.yaml', '');
    const runner = fakeRunner();
    const result = bootstrap({ start: path.join(tmp), runner });
    expect(runner.calls).toEqual([{ command: 'pnpm', args: ['install'], cwd: tmp }]);
    expect(result.exitCode).toBe(0);
    expect(result.message).toMatch(/^Catalyst: .*pnpm/);
    expect(result.message).not.toContain('\n');
  });

  // @req FR:ai-plugin/bootstrap.root
  it('installs at the workspace root when started in a subpackage', () => {
    mkdir('.xe');
    pkg('.', { name: 'mono', workspaces: ['packages/*'] });
    write('package-lock.json', '{}');
    const start = mkdir('packages/app');
    const runner = fakeRunner();
    bootstrap({ start, runner });
    expect(runner.calls[0].cwd).toBe(tmp);
  });

  // @req FR:ai-plugin/bootstrap.corepack
  it('retries pnpm through Corepack when pnpm is not on PATH', () => {
    mkdir('.xe');
    pkg('.', { packageManager: 'pnpm@9.12.0' });
    const runner = fakeRunner([{ error: enoent(), status: null }, { status: 0 }]);
    const result = bootstrap({ start: tmp, runner });
    expect(runner.calls.map((c) => [c.command, ...c.args])).toEqual([
      ['pnpm', 'add', '-D', PACKAGE_NAME],
      ['corepack', 'pnpm', 'add', '-D', PACKAGE_NAME],
    ]);
    expect(result.exitCode).toBe(0);
  });

  // @req FR:ai-plugin/bootstrap.corepack
  it('does not use Corepack for npm or bun', () => {
    mkdir('.xe');
    write('bun.lock', '');
    const runner = fakeRunner([{ error: enoent(), status: null }]);
    bootstrap({ start: tmp, runner });
    expect(runner.calls).toHaveLength(1);
  });

  // @req FR:ai-plugin/bootstrap.pnp
  it('skips Yarn Plug\'n\'Play projects with the remedy', () => {
    mkdir('.xe');
    pkg('.', { packageManager: 'yarn@4.5.0' });
    write('.pnp.cjs', '');
    const runner = fakeRunner();
    const result = bootstrap({ start: tmp, runner });
    expect(runner.calls).toHaveLength(0);
    expect(result.exitCode).not.toBe(0);
    expect(result.message).toContain('nodeLinker: node-modules');
  });

  // @req FR:ai-plugin/bootstrap.failure
  // @req FR:ai-plugin/bootstrap.output
  it('exits non-zero when installation fails and names the remedy', () => {
    mkdir('.xe');
    const runner = fakeRunner([{ status: 1, stderr: 'npm ERR! network timeout' }]);
    const result = bootstrap({ start: tmp, runner });
    expect(result.exitCode).not.toBe(0);
    expect(result.message).toContain('network timeout');
    expect(result.message).toContain(`npm install --save-dev ${PACKAGE_NAME}`);
  });

  // @req FR:ai-plugin/bootstrap.failure
  it('exits non-zero when the runner throws', () => {
    mkdir('.xe');
    const runner = (() => {
      throw new Error('boom');
    }) as Runner;
    expect(bootstrap({ start: tmp, runner }).exitCode).not.toBe(0);
  });

  // @req FR:ai-plugin/bootstrap.failure
  it('exits non-zero when the package manager is missing', () => {
    write('bun.lock', '');
    const runner = fakeRunner([{ error: enoent(), status: null }]);
    const result = bootstrap({ start: tmp, runner });
    expect(result.exitCode).not.toBe(0);
    expect(result.message).toMatch(/bun/);
  });

  // @req FR:ai-plugin/bootstrap.failure
  it('exits non-zero when skipping Plug\'n\'Play', () => {
    write('.pnp.cjs', '');
    const result = bootstrap({ start: tmp, runner: fakeRunner() });
    expect(result.exitCode).not.toBe(0);
  });

  // @req FR:ai-plugin/bootstrap.failure
  // @req FR:ai-plugin/bootstrap.output
  it('succeeds when the package is installed despite a non-zero exit, and reports why', () => {
    // pnpm exits 1 with ERR_PNPM_IGNORED_BUILDS after installing when it blocks build scripts
    const runner = ((): RunResult => {
      installCatalyst();
      return { status: 1, stderr: '', stdout: '[ERR_PNPM_IGNORED_BUILDS] Ignored build scripts: x' };
    }) as Runner;
    const result = bootstrap({ start: tmp, runner });
    expect(result.exitCode).toBe(0);
    expect(result.message).toContain('ERR_PNPM_IGNORED_BUILDS');
  });

  // @req FR:ai-plugin/bootstrap.output
  it('reports only error lines when the output has them', () => {
    const stdout = 'Progress: resolved 1\nPackages: +1\n[ERR_PNPM_X] Something broke\nRun "pnpm fix"';
    const runner = fakeRunner([{ status: 1, stderr: '', stdout }]);
    const { message } = bootstrap({ start: tmp, runner });
    expect(message).toContain('[ERR_PNPM_X] Something broke');
    expect(message).not.toContain('Progress');
  });

  // @req FR:ai-plugin/bootstrap.output
  it('reports stdout when the package manager writes errors there', () => {
    const runner = fakeRunner([{ status: 1, stderr: '', stdout: 'ERR_PNPM_FETCH_404 not found' }]);
    expect(bootstrap({ start: tmp, runner }).message).toContain('ERR_PNPM_FETCH_404');
  });

  // @req FR:ai-plugin/bootstrap.min-version
  it('fails an installed package older than the declared minimum, with the upgrade command', () => {
    pkg('.', { name: 'app' });
    pkg('node_modules/' + PACKAGE_NAME, { name: PACKAGE_NAME, version: '0.2.9' });
    const runner = fakeRunner();
    const result = bootstrap({ start: tmp, minVersion: '0.3.0', runner });
    expect(result.exitCode).not.toBe(0);
    expect(result.message).toContain('0.2.9');
    expect(result.message).toContain(`npm install --save-dev ${PACKAGE_NAME}@^0.3.0`);
    expect(runner.calls).toHaveLength(0); // never reinstalls behind the user's back
  });

  // @req FR:ai-plugin/bootstrap.min-version
  it('names the project package manager in the upgrade command', () => {
    write('pnpm-lock.yaml', '');
    pkg('node_modules/' + PACKAGE_NAME, { name: PACKAGE_NAME, version: '0.2.9' });
    expect(bootstrap({ start: tmp, minVersion: '0.3.0', runner: fakeRunner() }).message)
      .toContain(`pnpm add -D ${PACKAGE_NAME}@^0.3.0`);
  });

  // @req FR:ai-plugin/bootstrap.min-version
  it('passes an installed package at or above the declared minimum', () => {
    installCatalyst(); // version 1.0.0
    expect(bootstrap({ start: tmp, minVersion: '0.3.0', runner: fakeRunner() })).toEqual({ exitCode: 0 });
  });

  // @req FR:ai-plugin/bootstrap.min-version
  it('checks the version after a fresh install too', () => {
    pkg('.', { name: 'app' });
    const runner = ((): RunResult => {
      pkg('node_modules/' + PACKAGE_NAME, { name: PACKAGE_NAME, version: '0.2.0' });
      return { status: 0, stderr: '' };
    }) as Runner;
    const result = bootstrap({ start: tmp, minVersion: '0.3.0', runner });
    expect(result.exitCode).not.toBe(0);
    expect(result.message).toContain('0.3.0 or later');
  });

  // @req FR:ai-plugin/bootstrap.output
  it('truncates long package manager errors to a single line', () => {
    mkdir('.xe');
    const stderr = Array.from({ length: 200 }, (_, i) => `line ${i} ${'x'.repeat(40)}`).join('\n');
    const runner = fakeRunner([{ status: 1, stderr }]);
    const { message } = bootstrap({ start: tmp, runner });
    expect(message).not.toContain('\n');
    expect(message!.length).toBeLessThan(600);
  });
});

describe('main', () => {
  let log: jest.SpyInstance;

  beforeEach(() => {
    log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    log.mockRestore();
  });

  // @req FR:ai-plugin/bootstrap.@cli
  // @req FR:ai-plugin/bootstrap.failure
  it('installs in any project and reports failure', () => {
    pkg('.', { name: 'plain' });
    const runner = fakeRunner([{ status: 1, stderr: 'nope' }]);
    expect(main([], { CLAUDE_PROJECT_DIR: tmp }, runner)).not.toBe(0);
    expect(runner.calls).toHaveLength(1);
  });

  // @req FR:ai-plugin/bootstrap.@cli
  // @req FR:ai-plugin/bootstrap.min-version
  it('takes the minimum from --min-version and fails an older install', () => {
    installCatalyst(); // version 1.0.0
    expect(main(['--min-version', '0.9.0'], { CLAUDE_PROJECT_DIR: tmp }, fakeRunner())).toBe(0);
    expect(main(['--min-version', '2.0.0'], { CLAUDE_PROJECT_DIR: tmp }, fakeRunner())).not.toBe(0);
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining('2.0.0 or later'));
  });

  // @req FR:ai-plugin/bootstrap.output
  it('prints the status line only when there is one', () => {
    mkdir('.xe');
    installCatalyst();
    main([], { CLAUDE_PROJECT_DIR: tmp }, fakeRunner());
    expect(log).not.toHaveBeenCalled();
    fs.rmSync(path.join(tmp, 'node_modules'), { recursive: true });
    main([], { CLAUDE_PROJECT_DIR: tmp }, fakeRunner());
    expect(log).toHaveBeenCalledTimes(1);
  });
});

describe('non-functional requirements', () => {
  // @req NFR:ai-plugin/performance.noop
  it('finishes in under 100ms when already installed', () => {
    mkdir('.xe');
    pkg('.', { devDependencies: { [PACKAGE_NAME]: '^0.2.0' } });
    installCatalyst();
    const start = mkdir('a/b/c/d');
    const t0 = process.hrtime.bigint();
    bootstrap({ start, runner: fakeRunner() });
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    expect(ms).toBeLessThan(100);
  });

  // @req NFR:ai-plugin/portability.zero-deps
  it('imports only Node.js built-in modules', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '../../../src/ai/plugin/bootstrap.ts'),
      'utf8',
    );
    const specifiers = [...source.matchAll(/(?:from\s+|require\()\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
    expect(specifiers.length).toBeGreaterThan(0);
    const builtins = new Set(require('module').builtinModules as string[]);
    for (const spec of specifiers) {
      expect(builtins.has(spec.replace(/^node:/, ''))).toBe(true);
    }
  });
});

describe('plugin pin check', () => {
  const FIX_SETTINGS = '{"source":"github","repo":"xerilium/ai-plugins"}';
  let cfg: string;
  let scriptDir: string;

  const pluginAt = (version: string): void => {
    write('plugin/.claude-plugin/plugin.json', JSON.stringify({ name: 'catalyst', version }));
  };
  const lock = (version: string): void => {
    write(
      'package-lock.json',
      JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/@xerilium/catalyst': { version } } }),
    );
  };
  const pin = (range: string, section = 'devDependencies'): void => {
    pkg('.', { name: 'app', [section]: { [PACKAGE_NAME]: range } });
  };
  const run = (extra: Partial<Parameters<typeof bootstrap>[0]> = {}) =>
    bootstrap({
      start: tmp,
      scriptDir,
      env: { CLAUDE_CONFIG_DIR: cfg },
      runner: fakeRunner(),
      ...extra,
    });

  beforeEach(() => {
    cfg = path.join(tmp, 'cfg');
    scriptDir = path.join(tmp, 'plugin', 'scripts');
    installCatalyst();
  });

  // @req FR:ai-plugin/bootstrap.version
  // @req FR:ai-plugin/bootstrap.version.message
  it('fails a plugin older than the lockfile pin, with the exact fix', () => {
    pin('^0.4.1');
    lock('0.4.1');
    pluginAt('0.3.0-dev');
    const result = run();
    expect(result.exitCode).toBe(1);
    expect(result.message).toContain('0.3.0-dev');
    expect(result.message).toContain('0.4.1');
    expect(result.message).toContain('extraKnownMarketplaces.xerilium.source');
    expect(result.message).toContain(FIX_SETTINGS);
    expect(result.message).toContain(
      'claude plugin marketplace remove xerilium && claude plugin marketplace add xerilium/ai-plugins && claude plugin install catalyst@xerilium',
    );
    expect(result.message).toContain('restart the session');
    expect(result.message).toContain('--plugin-dir');
  });

  // @req FR:ai-plugin/bootstrap.version
  it('passes a plugin that matches the pin', () => {
    pin('^0.4.1');
    lock('0.4.1');
    pluginAt('0.4.1');
    expect(run()).toEqual({ exitCode: 0 });
  });

  // @req FR:ai-plugin/bootstrap.version.source
  it('prefers the lockfile version over the package.json range', () => {
    pin('^0.3.0');
    lock('0.4.1');
    pluginAt('0.4.0');
    expect(run().exitCode).toBe(1);
  });

  // @req FR:ai-plugin/bootstrap.version.source
  it('uses an exact package.json version when there is no lockfile', () => {
    pin('0.4.1');
    pluginAt('0.3.0');
    expect(run().exitCode).toBe(1);
  });

  // @req FR:ai-plugin/bootstrap.version.source
  it('reads the resolved version from pnpm and yarn lockfiles', () => {
    pin('^0.4.1');
    pluginAt('0.3.0');
    write('pnpm-lock.yaml', "importers:\n  .:\n    devDependencies:\n      '@xerilium/catalyst':\n        specifier: ^0.4.1\n        version: 0.4.1(typescript@5.0.0)\n");
    expect(run().message).toContain('0.4.1');
    fs.rmSync(path.join(tmp, 'pnpm-lock.yaml'));
    write('yarn.lock', '"@xerilium/catalyst@^0.4.1":\n  version "0.4.1"\n  resolved "https://x"\n');
    expect(run().message).toContain('0.4.1');
    // Yarn Berry
    write(
      'yarn.lock',
      '__metadata:\n  version: 8\n\n"@xerilium/catalyst@npm:^0.4.1":\n  version: 0.4.1\n  resolution: "@xerilium/catalyst@npm:0.4.1"\n',
    );
    expect(run().message).toContain('pins @xerilium/catalyst 0.4.1');
  });

  // @req FR:ai-plugin/bootstrap.version.none
  it('skips the check when the repo has no pin', () => {
    pkg('.', { name: 'app' });
    lock('0.4.1');
    pluginAt('0.1.0');
    expect(run()).toEqual({ exitCode: 0 });
  });

  // @req FR:ai-plugin/bootstrap.version.none
  it('skips the check when the pin is not a version', () => {
    pin('latest');
    pluginAt('0.1.0');
    expect(run()).toEqual({ exitCode: 0 });
  });

  // @req FR:ai-plugin/bootstrap.version.repo-wins
  // @req FR:ai-plugin/bootstrap.version.source
  it("reads the lockfile of the repo's package manager, not a stray one", () => {
    pin('^0.4.1');
    pluginAt('0.4.0');
    write('yarn.lock', '"@xerilium/catalyst@^0.4.1":\n  version "0.4.1"\n');
    lock('0.1.0'); // stray package-lock.json
    expect(run().exitCode).toBe(1);
  });

  // @req FR:ai-plugin/bootstrap.version.newer
  it('does not fail a plugin newer than the pin', () => {
    pin('0.4.1');
    pluginAt('0.5.0');
    expect(run().exitCode).toBe(0);
  });

  // @req FR:ai-plugin/bootstrap.version.newer.notify
  it('notifies that the pin is outdated, with the upgrade command', () => {
    pin('0.4.1');
    pluginAt('0.5.0');
    const result = run();
    expect(result.exitCode).toBe(0);
    expect(result.message).toContain('pins @xerilium/catalyst 0.4.1');
    expect(result.message).toContain('0.5.0');
    expect(result.message).toContain('npm install --save-dev @xerilium/catalyst@^0.5.0');
  });

  // @req FR:ai-plugin/bootstrap.version.newer.notify
  it('does not notify for a prerelease plugin newer than the pin', () => {
    pin('0.4.1');
    pluginAt('0.5.0-dev');
    expect(run()).toEqual({ exitCode: 0 });
  });

  // @req FR:ai-plugin/bootstrap.version.loaded
  it('reads the plugin version from CLAUDE_PLUGIN_ROOT when no manifest is beside the script', () => {
    pin('0.4.1');
    write('root/.claude-plugin/plugin.json', JSON.stringify({ version: '0.3.0' }));
    const result = run({
      scriptDir: path.join(tmp, 'elsewhere'),
      env: { CLAUDE_CONFIG_DIR: cfg, CLAUDE_PLUGIN_ROOT: path.join(tmp, 'root') },
    });
    expect(result.exitCode).toBe(1);
  });

  // @req FR:ai-plugin/bootstrap.version.loaded
  // @req FR:ai-plugin/bootstrap.version.loaded.record
  it('falls back to the newest applicable catalyst@xerilium install', () => {
    pin('0.4.1');
    const record = (entries: Array<Record<string, unknown>>) =>
      write('cfg/plugins/installed_plugins.json', JSON.stringify({ version: 2, plugins: { 'catalyst@xerilium': entries } }));
    const away = { scriptDir: path.join(tmp, 'elsewhere') };
    const localSettings = () =>
      write('cfg/settings.json', JSON.stringify({ extraKnownMarketplaces: { xerilium: { source: { source: 'directory', path: '/x' } } } }));
    // Record alone only warns: it shows what is installed, not what loaded
    record([{ scope: 'user', version: '0.3.0-dev' }]);
    const warned = run(away);
    expect(warned.exitCode).toBe(0);
    expect(warned.message).toContain('0.3.0-dev');
    // A local-directory marketplace confirms the stale copy is the one loaded
    localSettings();
    expect(run(away).exitCode).toBe(1);
    // Newer user install wins
    record([{ scope: 'user', version: '0.3.0-dev' }, { scope: 'user', version: '0.4.1' }]);
    expect(run(away).exitCode).toBe(0);
    expect(run(away).message).toContain('local directory');
    // Another project's install is ignored
    record([{ scope: 'user', version: '0.3.0-dev' }, { scope: 'project', projectPath: '/elsewhere/app', version: '0.4.1' }]);
    expect(run(away).exitCode).toBe(1);
    // This project's install counts
    record([{ scope: 'user', version: '0.3.0-dev' }, { scope: 'project', projectPath: tmp, version: '0.4.1' }]);
    expect(run(away).exitCode).toBe(0);
    // A symlinked project path still matches this project
    fs.symlinkSync(tmp, path.join(tmp, 'link'));
    record([{ scope: 'user', version: '0.3.0-dev' }, { scope: 'project', projectPath: path.join(tmp, 'link'), version: '0.4.1' }]);
    expect(run(away).exitCode).toBe(0);
  });

  // @req FR:ai-plugin/bootstrap.version.loaded
  it('shares the applicable-install filter with the CLI stale-plugin warning', () => {
    write(
      'cfg/plugins/installed_plugins.json',
      JSON.stringify({
        version: 2,
        plugins: {
          'catalyst@xerilium': [
            { scope: 'user', version: '0.3.0' },
            { scope: 'project', projectPath: '/elsewhere/app', version: '0.9.0' },
            { scope: 'local', projectPath: tmp, version: '0.4.1' },
            { scope: 'user', version: 'bogus' },
          ],
        },
      }),
    );
    expect(applicablePluginInstalls(cfg, tmp)).toEqual([
      { version: '0.3.0', scope: 'user' },
      { version: '0.4.1', scope: 'local' },
    ]);
    expect(applicablePluginInstalls(path.join(tmp, 'missing'), tmp)).toEqual([]);
  });

  // @req FR:ai-plugin/bootstrap.version.repo-wins
  it('ignores a parent repo pin and a newer installed package', () => {
    // Parent folder pins an older version; the project's own pin must win
    pkg('.', { name: 'parent', devDependencies: { [PACKAGE_NAME]: '0.1.0' } });
    pkg('app', { name: 'app', devDependencies: { [PACKAGE_NAME]: '0.4.1' } });
    // A newer installed package is not the pin either
    installCatalyst('app');
    pluginAt('0.4.0');
    const result = run({ start: path.join(tmp, 'app') });
    expect(result.exitCode).toBe(1);
    expect(result.message).toContain('pins @xerilium/catalyst 0.4.1');
  });

  // @req FR:ai-plugin/bootstrap.version.local-marketplace
  it('keeps the warning when the package step also reports', () => {
    pin('0.4.1');
    pluginAt('0.4.1');
    fs.rmSync(path.join(tmp, 'node_modules'), { recursive: true });
    write('cfg/settings.json', JSON.stringify({ extraKnownMarketplaces: { xerilium: { source: { source: 'directory', path: '/x' } } } }));
    const result = run();
    expect(result.exitCode).toBe(0);
    expect(result.message).toContain('local directory');
    expect(result.message).toContain('Installed project dependencies');
  });

  // @req FR:ai-plugin/bootstrap.version.local-marketplace
  it('warns, without failing, when the xerilium marketplace is a local directory', () => {
    pin('0.4.1');
    pluginAt('0.4.1');
    write(
      'cfg/settings.json',
      JSON.stringify({ extraKnownMarketplaces: { xerilium: { source: { source: 'directory', path: '/x/y' } } } }),
    );
    const result = run();
    expect(result.exitCode).toBe(0);
    expect(result.message).toContain('local directory');
    expect(result.message).toContain(FIX_SETTINGS);
  });

  // @req FR:ai-plugin/bootstrap.version.local-marketplace
  it('does not warn about a local marketplace when the repo has no pin', () => {
    pkg('.', { name: 'app' });
    pluginAt('0.4.1');
    write(
      'cfg/settings.json',
      JSON.stringify({ extraKnownMarketplaces: { xerilium: { source: { source: 'directory', path: '/x' } } } }),
    );
    expect(run()).toEqual({ exitCode: 0 });
  });

  // @req FR:ai-plugin/bootstrap.version.local-marketplace
  it('stays quiet for a github marketplace source', () => {
    pin('0.4.1');
    pluginAt('0.4.1');
    write(
      'cfg/settings.json',
      JSON.stringify({ extraKnownMarketplaces: { xerilium: { source: { source: 'github', repo: 'xerilium/ai-plugins' } } } }),
    );
    expect(run()).toEqual({ exitCode: 0 });
  });

  // @req FR:ai-plugin/bootstrap.version.unreadable
  it('skips the check on unreadable plugin version, record, or settings', () => {
    pin('0.4.1');
    write('plugin/.claude-plugin/plugin.json', '{not json');
    write('cfg/settings.json', '{not json');
    write('cfg/plugins/installed_plugins.json', '{not json');
    expect(run()).toEqual({ exitCode: 0 });
  });

  // @req FR:ai-plugin/bootstrap.version
  it('fails from main() with the message on stdout', () => {
    pin('0.4.1');
    pluginAt('0.3.0');
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    // main derives the manifest from its own directory, so use CLAUDE_PLUGIN_ROOT here
    write('root/.claude-plugin/plugin.json', JSON.stringify({ version: '0.3.0' }));
    const code = main([], { CLAUDE_PROJECT_DIR: tmp, CLAUDE_CONFIG_DIR: cfg, CLAUDE_PLUGIN_ROOT: path.join(tmp, 'root') }, fakeRunner());
    expect(code).toBe(1);
    expect(log).toHaveBeenCalledWith(expect.stringContaining(FIX_SETTINGS));
    log.mockRestore();
  });
});

describe('per-user cache', () => {
  let cache: string;
  let scripts: string;
  let env: NodeJS.ProcessEnv;
  const VERSION = '1.2.3';

  beforeEach(() => {
    cache = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'catalyst-cache-')));
    env = { CATALYST_CACHE_DIR: cache, CLAUDE_CONFIG_DIR: path.join(cache, 'claude') };
    // A plugin copy of the bootstrap, beside its manifest
    const plugin = path.join(cache, 'plugin');
    scripts = path.join(plugin, 'scripts');
    fs.mkdirSync(path.join(plugin, '.claude-plugin'), { recursive: true });
    fs.mkdirSync(scripts, { recursive: true });
    fs.writeFileSync(path.join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ version: VERSION }));
  });

  afterEach(() => fs.rmSync(cache, { recursive: true, force: true }));

  /** A package manager that "installs" into the folder it runs in */
  function installer(): Runner & { calls: Call[] } {
    const calls: Call[] = [];
    const runner = ((command: string, args: string[], cwd: string): RunResult => {
      calls.push({ command, args, cwd });
      const dir = path.join(cwd, 'node_modules', PACKAGE_NAME);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: PACKAGE_NAME, version: VERSION }));
      return { status: 0, stderr: '' };
    }) as Runner & { calls: Call[] };
    runner.calls = calls;
    return runner;
  }

  const cachedPackage = () => path.join(cache, 'packages', VERSION, 'node_modules', PACKAGE_NAME);
  const snapshot = () => fs.readdirSync(tmp, { recursive: true }).map(String).sort();
  const check = (runner: Runner) => bootstrap({ start: tmp, cache: true, runner, scriptDir: scripts, env });

  // @req FR:ai-plugin/bootstrap.cache
  // @req FR:ai-plugin/bootstrap.cache.no-write
  // @req FR:ai-plugin/bootstrap.cache.version
  it('installs the plugin version into the cache and writes nothing into the repo', () => {
    pkg('.', { name: 'app' });
    const before = snapshot();
    const runner = installer();
    expect(check(runner).exitCode).toBe(0);
    expect(snapshot()).toEqual(before);
    expect(runner.calls[0].args).toContain(`${PACKAGE_NAME}@${VERSION}`);
    expect(fs.existsSync(path.join(cachedPackage(), 'package.json'))).toBe(true);
  });

  // @req FR:ai-plugin/bootstrap.cache.isolation
  it('runs the package manager inside the cache', () => {
    const runner = installer();
    check(runner);
    expect(runner.calls[0].command).toBe('npm');
    expect(runner.calls[0].cwd.startsWith(cache)).toBe(true);
  });

  // @req FR:ai-plugin/bootstrap.cache.report
  it('reports the package, the CLI command, and the run folder', () => {
    const { message } = check(installer());
    expect(message).toContain(cachedPackage());
    expect(message).toContain(`node "${path.join(scripts, 'bootstrap.js')}" cli`);
    expect(message).toContain(runsDir(tmp, env));
  });

  // @req FR:ai-plugin/bootstrap.cache.concurrent
  it('reuses a filled cache and leaves no partial folder', () => {
    check(installer());
    const again = installer();
    check(again);
    expect(again.calls).toEqual([]);
    expect(fs.readdirSync(path.join(cache, 'packages'))).toEqual([VERSION]);
  });

  // @req FR:ai-plugin/bootstrap.cache
  it('fails without a partial folder when the install fails', () => {
    const result = check(fakeRunner([{ status: 1, stderr: 'npm ERR! E404' }]));
    expect(result.exitCode).toBe(1);
    expect(result.message).toContain('E404');
    expect(fs.readdirSync(path.join(cache, 'packages'))).toEqual([]);
  });

  // @req FR:ai-plugin/bootstrap.cache.detect
  it.each([
    ['.xe/', () => mkdir('.xe')],
    ['a declared package', () => pkg('.', { devDependencies: { [PACKAGE_NAME]: '1.0.0' } })],
    ['an installed package', () => installCatalyst()],
    ['the package itself', () => pkg('.', { name: PACKAGE_NAME })],
  ])('treats a repo with %s as using Catalyst, from a subfolder too', (_, set) => {
    set();
    expect(usesCatalyst(mkdir('src/deep'))).toBe(true);
  });

  // @req FR:ai-plugin/bootstrap.cache.detect
  // @req FR:ai-plugin/bootstrap.adopt
  it('installs into the repo as before without --cache or when it uses Catalyst', () => {
    expect(usesCatalyst(tmp)).toBe(false);
    mkdir('.xe');
    const runner = fakeRunner();
    check(runner);
    expect(runner.calls[0]).toMatchObject({ args: ['install', '--save-dev', PACKAGE_NAME], cwd: tmp });
  });

  // @req FR:ai-plugin/bootstrap.cache.location
  it.each([
    [{ CATALYST_CACHE_DIR: '/c' }, 'linux', '/c'],
    [{ XDG_CACHE_HOME: '/x' }, 'linux', path.join('/x', 'catalyst')],
    [{ LOCALAPPDATA: '/l' }, 'win32', path.join('/l', 'catalyst')],
    [{}, 'darwin', path.join(os.homedir(), '.cache', 'catalyst')],
  ])('locates the cache from %j on %s', (vars, platform, expected) => {
    expect(cacheRoot(vars, platform as NodeJS.Platform)).toBe(expected);
  });

  describe('cli', () => {
    const spawned: Array<{ args: string[]; env: NodeJS.ProcessEnv }> = [];
    const spawner = (args: string[], _cwd: string, vars: NodeJS.ProcessEnv): number => {
      spawned.push({ args, env: vars });
      return 7;
    };
    const cli = (args: string[], runner: Runner) =>
      main(['cli', ...args], env, runner, { cwd: tmp, scriptDir: scripts, spawner });

    beforeEach(() => { spawned.length = 0; });

    // @req FR:ai-plugin/bootstrap.run
    // @req FR:ai-plugin/bootstrap.run.cached
    // @req FR:ai-plugin/bootstrap.run.state
    it('runs the cached CLI with run files in the cache', () => {
      expect(cli(['pr', '5', '--skip-merge'], installer())).toBe(7);
      expect(spawned[0].args).toEqual([path.join(cachedPackage(), 'launchers', 'catalyst.js'), 'pr', '5', '--skip-merge']);
      expect(spawned[0].env.CATALYST_RUNS_DIR).toBe(runsDir(tmp, env));
      expect(runsDir(tmp, env).startsWith(path.join(cache, 'state'))).toBe(true);
    });

    // @req FR:ai-plugin/bootstrap.run.project
    it("runs the repo's own CLI when the repo uses Catalyst", () => {
      installCatalyst();
      const runner = installer();
      cli(['pr'], runner);
      expect(runner.calls).toEqual([]);
      expect(spawned[0].args[0]).toBe(path.join(tmp, 'node_modules', PACKAGE_NAME, 'launchers', 'catalyst.js'));
      expect(spawned[0].env.CATALYST_RUNS_DIR).toBeUndefined();
    });

    // @req FR:ai-plugin/bootstrap.run.project
    it('says how to install when a Catalyst repo has no CLI', () => {
      mkdir('.xe');
      const log = jest.spyOn(console, 'log').mockImplementation(() => {});
      expect(cli(['pr'], installer())).toBe(1);
      expect(log.mock.calls[0][0]).toContain('npm install');
      expect(spawned).toEqual([]);
      log.mockRestore();
    });
  });
});
