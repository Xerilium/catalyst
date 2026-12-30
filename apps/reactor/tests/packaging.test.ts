import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { builderConfig } from '../electron/release';
import { bundledCatalyst } from '../src/host/driver/deps';
// @ts-expect-error A build script in plain JavaScript.
import { stageCatalyst } from '../scripts/stage-catalyst.mjs';
// @ts-expect-error A build script in plain JavaScript.
import { stageSdk } from '../scripts/stage-sdk.mjs';

const temp = () => mkdtempSync(join(tmpdir(), 'reactor-pack-'));
const file = (path: string, text: string, mode = 0o644) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, text); chmodSync(path, mode); return path; };
const load = (dir: string) => import(/* @vite-ignore */ pathToFileURL(join(dir, 'reactor.mjs')).href);

describe('the Claude Agent SDK in the package', () => {
  // @req FR:reactor/release/proof.sdk
  it('ships outside the app archive', () => {
    expect(builderConfig({}).asarUnpack).toContain('dist/node_modules/@anthropic-ai/claude-agent-sdk/**');
  });

  // @req FR:reactor/release/proof.sdk
  it('is staged by the build as a package that loads on its own, with no program in it', async () => {
    expect(readFileSync('scripts/build-electron.mjs', 'utf8')).toContain('stageSdk(');
    const root = temp();
    const out = stageSdk(join(root, 'node_modules'));
    expect(out).toBe(join(root, 'node_modules', '@anthropic-ai', 'claude-agent-sdk'));
    expect(JSON.parse(readFileSync(join(out, 'package.json'), 'utf8')).exports['.']).toBe('./reactor.mjs');
    expect(existsSync(join(out, 'node_modules'))).toBe(false);
    const sdk = await load(out);
    for (const name of ['query', 'createSdkMcpServer', 'tool', 'getSessionMessages']) expect(typeof sdk[name]).toBe('function');
  });

  // @req FR:reactor/release/proof.sdk
  it('starts the claude command of the owner, and says so when there is none', async () => {
    const from = temp();
    file(join(from, 'package.json'), JSON.stringify({ name: 'x', version: '1.0.0' }));
    file(join(from, 'sdk.mjs'), 'export const query = (a) => a; export const other = 1;');
    const sdk = await load(stageSdk(join(temp(), 'node_modules'), from));
    const bin = temp();
    const claude = file(join(bin, 'claude'), '#!/bin/sh\n', 0o755);
    const env = { PATH: [temp(), bin].join(process.platform === 'win32' ? ';' : ':') };
    if (process.platform !== 'win32') expect(sdk.query({ prompt: 'p', options: { env, cwd: '/w' } }).options).toEqual({ env, cwd: '/w', pathToClaudeCodeExecutable: claude });
    expect(sdk.query({ options: { env, pathToClaudeCodeExecutable: '/my/claude' } }).options.pathToClaudeCodeExecutable).toBe('/my/claude');
    expect(() => sdk.query({ options: { env: { PATH: temp() } } })).toThrow('Claude Code is not installed.');
    expect(sdk.other).toBe(1);
  });
});

describe('the hardened runtime', () => {
  // @req FR:reactor/release/trust.runtime
  it('has the JIT entitlement only', () => {
    const keys = [...readFileSync('build/entitlements.mac.plist', 'utf8').matchAll(/<key>(.*?)<\/key>/g)].map((m) => m[1]);
    expect(keys).toEqual(['com.apple.security.cs.allow-jit']);
  });
});

describe('Catalyst in the package', () => {
  const pkg = (dir: string, json: object, files: Record<string, string> = {}) => {
    file(join(dir, 'package.json'), JSON.stringify(json));
    for (const [f, text] of Object.entries(files)) file(join(dir, f), text);
  };
  /** A built Catalyst whose dependencies live beside it, two versions of one included. */
  const built = () => {
    const root = temp();
    const dist = join(root, 'dist');
    pkg(dist, { name: '@xerilium/catalyst', version: '1.2.3', bin: { catalyst: './launchers/catalyst.js' }, files: ['cli', 'launchers', 'absent'], dependencies: { a: '^2', b: '^1' } },
      { 'launchers/catalyst.js': 'console.log([require("a"), require("b")].join(" "));', 'cli/index.js': '', 'catalyst-latest.tgz': 'x' });
    pkg(join(root, 'node_modules', 'a'), { name: 'a', version: '2.0.0' }, { 'index.js': 'module.exports = "a2";' });
    pkg(join(root, 'node_modules', 'b'), { name: 'b', version: '1.0.0', dependencies: { a: '^1' }, optionalDependencies: { gone: '1' } }, { 'index.js': 'module.exports = require("a");' });
    pkg(join(root, 'node_modules', 'b', 'node_modules', 'a'), { name: 'a', version: '1.0.0' }, { 'index.js': 'module.exports = "a1";' });
    return dist;
  };

  // @req FR:reactor/release/alone.shipped
  it('is staged with each dependency at its own version, and its command starts from there', () => {
    const out = stageCatalyst(join(temp(), 'node_modules'), built());
    expect(existsSync(join(out, 'catalyst-latest.tgz'))).toBe(false);
    expect(execFileSync(process.execPath, [join(out, 'launchers', 'catalyst.js')], { encoding: 'utf8', env: {} }).trim()).toBe('a2 a1');
  });

  // @req FR:reactor/release/alone.shipped
  it('fails when a dependency is not installed', () => {
    const dist = temp();
    pkg(dist, { name: '@xerilium/catalyst', version: '1.0.0', files: [], dependencies: { 'not-there': '1' } });
    expect(() => stageCatalyst(join(temp(), 'node_modules'), dist)).toThrow('not-there');
  });

  // @req FR:reactor/release/alone.shipped
  it('is built and staged by the package command, and ships outside the app archive', () => {
    const script = readFileSync('scripts/package.ts', 'utf8');
    expect(script).toMatch(/'build', '--skip-install'/);
    expect(script).toContain('stageCatalyst(');
    expect(builderConfig({}).asarUnpack).toContain('dist/node_modules/@xerilium/catalyst/**');
  });

  // @req FR:reactor/release/alone.shipped
  // @req FR:reactor/sweep-driver/merge.bundled
  it('is found by the installed app, outside the archive', () => {
    const resources = temp();
    const modules = join(resources, 'app.asar.unpacked', 'dist', 'node_modules');
    const out = stageCatalyst(modules, built());
    expect(bundledCatalyst(join(resources, 'app.asar', 'dist', 'electron'))).toEqual({ bin: join(out, 'launchers', 'catalyst.js') });
  });
});
