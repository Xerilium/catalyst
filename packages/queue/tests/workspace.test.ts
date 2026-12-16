import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const root = join(__dirname, '..', '..', '..');
const hook = createRequire(import.meta.url)('../../../.pnpmfile.cjs').hooks.readPackage as (p: Record<string, unknown>) => Record<string, Record<string, string>>;
const manifest = () => ({ dependencies: { '@xerilium/genesis-core': '0.1.0', react: '^19.0.0' } });

describe('Genesis link', () => {
  const saved = process.env.GENESIS_DIR;
  afterEach(() => { if (saved === undefined) delete process.env.GENESIS_DIR; else process.env.GENESIS_DIR = saved; });

  /** A folder that looks like a Genesis checkout: it holds packages/core. */
  const checkout = () => { const d = mkdtempSync(join(tmpdir(), 'genesis-')); mkdirSync(join(d, 'packages', 'core'), { recursive: true }); return d; };
  it('links each Genesis dependency under GENESIS_DIR', () => {
    const dir = checkout();
    process.env.GENESIS_DIR = dir;
    const deps = hook(manifest()).dependencies!;
    expect(deps['@xerilium/genesis-core']).toBe(`link:${join(dir, 'packages', 'core')}`);
    expect(deps.react).toBe('^19.0.0');
  });
  it('fails naming GENESIS_DIR when the checkout is not there', () => {
    process.env.GENESIS_DIR = join(tmpdir(), 'no-genesis-here');
    expect(() => hook(manifest())).toThrow(/GENESIS_DIR/);
  });
  it('leaves a manifest without Genesis alone with no GENESIS_DIR', () => {
    delete process.env.GENESIS_DIR;
    expect(() => hook({ dependencies: { react: '1' } })).not.toThrow();
  });
  it('manifests declare Genesis by version', () => {
    for (const f of ['packages/queue', 'packages/ui', 'apps/reactor']) {
      const pkg = JSON.parse(readFileSync(join(root, f, 'package.json'), 'utf8'));
      for (const [n, v] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) if (n.startsWith('@xerilium/genesis-')) expect(v, `${f} ${n}`).toMatch(/^\d/);
    }
  });
});

describe('layout', () => {
  const ws = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8');
  it('the workspace holds apps/* and packages/*', () => {
    expect(ws).toMatch(/-\s+packages\/\*/);
    expect(ws).toMatch(/-\s+apps\/\*/);
  });
  it('says how to install without the root collection', () => {
    expect(ws).toContain("pnpm install --filter './apps/*' --filter './packages/*'");
  });
});

describe('isolation', () => {
  it('root package does not declare the workspace, and lint skips it', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    expect(pkg.workspaces).toBeUndefined();
    expect(readFileSync(join(root, 'eslint.config.js'), 'utf8')).toMatch(/'apps\/\*\*'/);
  });
  it('tsconfig extends a Genesis preset', () => {
    expect(readFileSync(join(__dirname, '..', 'tsconfig.json'), 'utf8')).toMatch(/@xerilium\/genesis-tsconfig\//);
  });
});
