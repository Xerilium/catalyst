/**
 * @req FR:devops-build/build.local-install
 * @req FR:devops-build/ci.test
 */

import { execFileSync, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { fileURLToPath as toFilePath } from 'url';
const TEST_DIR = toFilePath(new URL('.', import.meta.url)).replace(/[\\/]$/, '');

const script = path.resolve(TEST_DIR, '../../scripts/install-local.js');

function run(cwd: string, ...args: string[]) {
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });
}

describe('local install of the built tarball (no package manager, nothing saved)', () => {
  let dir: string;
  const manifest = JSON.stringify({ name: 'host', version: '1.0.0' });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'install-local-'));
    fs.writeFileSync(path.join(dir, 'package.json'), manifest);
    fs.mkdirSync(path.join(dir, 'node_modules', '.bin'), { recursive: true });

    // A tarball shaped like `npm pack` output: everything under package/
    const pkg = path.join(dir, 'stage', 'package');
    fs.mkdirSync(path.join(pkg, 'launchers'), { recursive: true });
    fs.writeFileSync(
      path.join(pkg, 'package.json'),
      JSON.stringify({ name: '@xerilium/catalyst', version: '9.9.9', bin: { catalyst: './launchers/catalyst.js' } }),
    );
    fs.writeFileSync(path.join(pkg, 'launchers', 'catalyst.js'), '#!/usr/bin/env node\nconsole.log("fresh");\n');
    fs.mkdirSync(path.join(dir, 'dist'));
    execFileSync('tar', ['-czf', path.join(dir, 'dist', 'catalyst-latest.tgz'), '-C', path.join(dir, 'stage'), 'package']);
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('unpacks the tarball into node_modules/@xerilium/catalyst, replacing what was there', () => {
    const target = path.join(dir, 'node_modules', '@xerilium', 'catalyst');
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(path.join(target, 'stale.js'), '');

    const r = run(dir);

    expect(r.status).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(target, 'package.json'), 'utf8')).version).toBe('9.9.9');
    expect(fs.existsSync(path.join(target, 'stale.js'))).toBe(false);
  });

  it('links the package bins so the fresh CLI runs', () => {
    expect(run(dir).status).toBe(0);
    const out = execFileSync(path.join(dir, 'node_modules', '.bin', 'catalyst'), { encoding: 'utf8' });
    expect(out.trim()).toBe('fresh');
  });

  it('leaves package.json alone and writes no lockfile', () => {
    expect(run(dir).status).toBe(0);
    expect(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).toBe(manifest);
    expect(fs.existsSync(path.join(dir, 'pnpm-lock.yaml'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'package-lock.json'))).toBe(false);
  });

  it('fails when the tarball is missing', () => {
    fs.rmSync(path.join(dir, 'dist'), { recursive: true });
    const r = run(dir);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('pnpm run build');
  });

  it('fails when dependencies are not installed', () => {
    fs.rmSync(path.join(dir, 'node_modules'), { recursive: true });
    const r = run(dir);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('pnpm install --frozen-lockfile');
  });
});
