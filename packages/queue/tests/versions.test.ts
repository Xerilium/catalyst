import { describe, expect, it } from 'vitest';
import { cleanVersion, compareVersions, installedVersion, isBehind } from '../src/versions';

const pkg = (range: string) => JSON.stringify({ devDependencies: { '@xerilium/catalyst': range } });

describe('installed Catalyst version', () => {
  // @req FR:reactor/app/host.catalyst.version
  it('prefers the npm lock file, then the pnpm lock file, then the package range', () => {
    const lock = JSON.stringify({ packages: { 'node_modules/@xerilium/catalyst': { version: '0.4.1' } } });
    expect(installedVersion({ packageJson: pkg('^0.3.0'), packageLock: lock })).toEqual({ version: '0.4.1', source: 'package-lock' });
    const pnpm = "importers:\n  .:\n    devDependencies:\n      '@xerilium/catalyst':\n        specifier: ^0.4.0\n        version: 0.4.0(typescript@5.9.3)\n";
    expect(installedVersion({ packageJson: pkg('^0.3.0'), pnpmLock: pnpm })).toEqual({ version: '0.4.0', source: 'pnpm-lock' });
    expect(installedVersion({ pnpmLock: "packages:\n  '@xerilium/catalyst@0.2.5':\n    resolution: {}" })).toEqual({ version: '0.2.5', source: 'pnpm-lock' });
    expect(installedVersion({ packageJson: pkg('^0.3.2') })).toEqual({ version: '0.3.2', source: 'package' });
  });
  it('answers nothing when no file names the package, or the files are broken', () => {
    expect(installedVersion({})).toBeUndefined();
    expect(installedVersion({ packageJson: '{"dependencies":{}}', packageLock: 'x', pnpmLock: 'y' })).toBeUndefined();
    expect(installedVersion({ packageJson: pkg('latest') })).toBeUndefined();
  });
  it('compares versions, drops a pre-release tag, and never calls an unknown version behind', () => {
    expect(cleanVersion('0.4.2-dev')).toBe('0.4.2');
    expect(compareVersions('0.4.1', '0.4.2-dev')).toBeLessThan(0);
    expect(compareVersions('1.0.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareVersions('x', '1.0.0')).toBe(0);
    expect(isBehind('0.4.1', '0.4.2-dev')).toBe(true);
    expect(isBehind('0.4.2', '0.4.2-dev')).toBe(false);
    expect(isBehind(undefined, '0.4.2')).toBe(false);
  });
  // @req FR:reactor/board-page/settings.catalyst.dev
  it('reads X.Y.Z-dev as in progress toward X.Y.Z, on either side', () => {
    expect(isBehind('0.4.2-dev', '0.4.2')).toBe(false);
    expect(isBehind('0.4.2-dev', '0.4.2-dev')).toBe(false);
    expect(isBehind('0.5.0-dev', '0.4.2')).toBe(false);
    expect(isBehind('0.4.1-dev', '0.4.2')).toBe(true);
  });
});
