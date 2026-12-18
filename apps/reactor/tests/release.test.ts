import { describe, expect, it } from 'vitest';
import { builderConfig, missingSigning, assertSigning, type Platform } from '../electron/release';
import { shouldOffer, updateEnabled, updateSkip } from '../electron/update';

const full: Record<Platform, NodeJS.ProcessEnv> = {
  mac: { CSC_LINK: 'x', CSC_KEY_PASSWORD: 'x', APPLE_ID: 'a', APPLE_APP_SPECIFIC_PASSWORD: 'p', APPLE_TEAM_ID: 't' },
  windows: { WIN_CSC_LINK: 'x', WIN_CSC_KEY_PASSWORD: 'x' },
  linux: {},
};

describe('installers', () => {
  /**
   * @req FR:reactor/app/install.@installer
   * @req FR:reactor/app/install.@installer.mac
   * @req FR:reactor/app/install.@installer.windows
   * @req FR:reactor/app/install.@installer.linux
   */
  it('builds a dmg, an NSIS installer, and a Linux package', () => {
    const c = builderConfig({});
    expect(c.mac?.target).toContain('dmg');
    expect(c.win?.target).toContain('nsis');
    expect(c.linux?.target).toEqual(expect.arrayContaining(['AppImage', 'deb']));
    expect(c.productName).toBe('Reactor');
  });

  // @req FR:reactor/app/host.icon
  it('ships the Reactor icon on every platform', () => {
    const c = builderConfig({});
    expect(c.mac?.icon).toBe('build/icon.icns');
    expect(c.win?.icon).toBe('build/icon.png');
    expect(c.linux?.icon).toBe('build/icon.png');
  });

  // @req FR:reactor/app/install.start
  it('registers a launcher entry on each platform', () => {
    const c = builderConfig({});
    expect(c.linux?.category).toBeTruthy();
    expect(c.linux?.desktop).toBeDefined();
    expect(c.nsis?.createStartMenuShortcut).toBe(true);
    expect(c.mac?.category).toBeTruthy();
  });

  // @req FR:reactor/app/install.standalone
  it('ships the bundled app and no node_modules', () => {
    const c = builderConfig({});
    expect(c.files).toEqual(expect.arrayContaining(['dist/**', 'package.json', '!node_modules/**']));
    expect(c.asar).toBe(true);
    expect(c.npmRebuild).toBe(false);
  });
  // @req FR:reactor/sweep-driver/cloud.setup.pack
  it('unpacks the node-pty prebuilds from the archive, so the terminal of the cloud setup runs', () => {
    expect(builderConfig({}).asarUnpack).toEqual(['dist/node_modules/node-pty/prebuilds/**']);
  });

  // @req FR:reactor/app/install.signed
  it('lists the missing signing inputs per platform', () => {
    expect(missingSigning('mac', {})).toEqual(expect.arrayContaining(['CSC_LINK', 'CSC_KEY_PASSWORD', 'APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID']));
    expect(missingSigning('windows', {})).toEqual(['WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD']);
    expect(missingSigning('mac', full.mac)).toEqual([]);
    expect(missingSigning('windows', full.windows)).toEqual([]);
    expect(missingSigning('mac', { ...full.mac, APPLE_ID: '  ' })).toEqual(['APPLE_ID']);
  });

  // @req FR:reactor/app/install.signed
  it('fails a release build when signing inputs are missing', () => {
    expect(() => assertSigning('mac', { RELEASE: '1' })).toThrow(/CSC_LINK/);
    expect(() => assertSigning('windows', { RELEASE: '1' })).toThrow(/WIN_CSC_LINK/);
    expect(() => assertSigning('mac', { RELEASE: '1', ...full.mac })).not.toThrow();
    expect(() => assertSigning('linux', { RELEASE: '1' })).not.toThrow();
  });

  // @req FR:reactor/app/install.signed
  it('allows an unsigned local build and turns notarization on only when signed', () => {
    expect(() => assertSigning('mac', {})).not.toThrow();
    expect(builderConfig({}).mac?.identity).toBeNull();
    expect(builderConfig({}).mac?.notarize).toBe(false);
    const rel = builderConfig({ RELEASE: '1', ...full.mac });
    expect(rel.mac?.hardenedRuntime).toBe(true);
    expect(rel.mac?.notarize).toBe(true);
    expect(rel.mac?.entitlements).toBe('build/entitlements.mac.plist');
  });
});

describe('update', () => {
  // @req FR:reactor/app/install.update
  it('publishes releases the updater can read', () => {
    expect(builderConfig({}).publish).toMatchObject({ provider: 'github' });
  });
  // @req FR:reactor/app/install.update.feed
  it('tags Reactor releases apart from the CLI and skips the check, with the reason, until a feed exists', () => {
    expect(builderConfig({}).publish).toMatchObject({ tagNamePrefix: 'reactor-v' });
    expect(updateSkip(true, {})).toMatch(/no release feed/);
    expect(updateSkip(true, {}, true)).toBeUndefined();
    expect(updateSkip(false, {}, true)).toBeDefined();
  });
  // @req FR:reactor/app/install.fuses
  it('turns off plain Node, NODE_OPTIONS, and inspect, and checks the app archive', () => {
    expect(builderConfig({}).electronFuses).toEqual({ runAsNode: false, enableNodeOptionsEnvironmentVariable: false, enableNodeCliInspectArguments: false, enableEmbeddedAsarIntegrityValidation: true, onlyLoadAppFromAsar: true, enableCookieEncryption: true });
  });

  // @req FR:reactor/app/install.update
  it('offers only a newer version, and only in an installed app', () => {
    expect(shouldOffer('1.0.0', '1.1.0')).toBe(true);
    expect(shouldOffer('1.1.0', '1.1.0')).toBe(false);
    expect(shouldOffer('1.2.0', '1.1.0')).toBe(false);
    expect(shouldOffer('1.9.0', '1.10.0')).toBe(true);
    expect(shouldOffer('1.0.0', 'junk')).toBe(false);
    expect(updateEnabled(true, {}, true)).toBe(true);
    expect(updateEnabled(false, {}, true)).toBe(false);
    expect(updateEnabled(true, { REACTOR_NO_UPDATE: '1' }, true)).toBe(false);
  });
});
