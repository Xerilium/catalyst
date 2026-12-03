import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const root = join(__dirname, '..', '..', '..');
const hook = createRequire(import.meta.url)('../../../.pnpmfile.cjs').hooks.readPackage as (p: Record<string, unknown>) => Record<string, Record<string, string>>;
const manifest = () => ({ dependencies: { '@xerilium/genesis-core': '0.1.0', react: '^19.0.0' } });

describe('Genesis link', () => {
  const saved = process.env.GENESIS_DIR;
  afterEach(() => { if (saved === undefined) delete process.env.GENESIS_DIR; else process.env.GENESIS_DIR = saved; });

  // @req FR:reactor/app/arch.link
  // @req FR:reactor/app/arch.link.dir
  // @req FR:reactor/app/arch.link.rewrite
  it('links each Genesis dependency under GENESIS_DIR', () => {
    process.env.GENESIS_DIR = '/g';
    const deps = hook(manifest()).dependencies!;
    expect(deps['@xerilium/genesis-core']).toBe('link:/g/packages/core');
    expect(deps.react).toBe('^19.0.0');
  });
  // @req FR:reactor/app/arch.link.missing
  it('fails naming GENESIS_DIR when it is unset', () => {
    delete process.env.GENESIS_DIR;
    expect(() => hook(manifest())).toThrow(/GENESIS_DIR/);
  });
  it('leaves a manifest without Genesis alone with no GENESIS_DIR', () => {
    delete process.env.GENESIS_DIR;
    expect(() => hook({ dependencies: { react: '1' } })).not.toThrow();
  });
  it('manifests declare Genesis by version', () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8'));
    expect(pkg.dependencies['@xerilium/genesis-core']).toMatch(/^\d/);
  });
});

describe('layout', () => {
  const ws = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8');
  // @req FR:reactor/app/arch.layout
  it('the workspace holds apps/* and packages/*', () => {
    expect(ws).toMatch(/-\s+packages\/\*/);
    expect(ws).toMatch(/-\s+apps\/\*/);
  });
  it('says how to install without the root project', () => {
    expect(ws).toContain("pnpm install --filter './apps/*' --filter './packages/*'");
  });
});

describe('isolation', () => {
  // @req FR:reactor/app/arch.isolation
  it('root package does not declare the workspace, and lint skips it', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    expect(pkg.workspaces).toBeUndefined();
    expect(readFileSync(join(root, 'eslint.config.js'), 'utf8')).toMatch(/'apps\/\*\*'/);
  });
  it('tsconfig extends a Genesis preset', () => {
    expect(readFileSync(join(__dirname, '..', 'tsconfig.json'), 'utf8')).toMatch(/@xerilium\/genesis-tsconfig\//);
  });
});
