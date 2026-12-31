/**
 * Installer build rules. Pure, so a test can hold them.
 * A release build (`RELEASE=1`) must be signed. A local build may be unsigned.
 */
import type { Configuration } from 'electron-builder';

export type Platform = 'mac' | 'windows' | 'linux';

/** Where releases are published. */
export const FEED = { owner: 'Xerilium', repo: 'catalyst' };

/** Env inputs each platform needs to sign its installer. Linux packages are not signed. */
const SIGNING: Record<Platform, string[]> = {
  mac: ['CSC_LINK', 'CSC_KEY_PASSWORD', 'APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID'],
  windows: ['WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD'],
  linux: [],
};

export const isRelease = (env: NodeJS.ProcessEnv) => env.RELEASE === '1';

/**
 * Signing inputs that are unset or blank.
 * @req FR:reactor/app/install.signed
 */
export function missingSigning(platform: Platform, env: NodeJS.ProcessEnv): string[] {
  return SIGNING[platform].filter((k) => !env[k]?.trim());
}

/**
 * A release build throws when a signing input is missing.
 * @req FR:reactor/app/install.signed
 */
export function assertSigning(platform: Platform, env: NodeJS.ProcessEnv): void {
  if (!isRelease(env)) return;
  const missing = missingSigning(platform, env);
  if (missing.length) throw new Error(`Release build for ${platform} is missing signing inputs: ${missing.join(', ')}`);
}

/**
 * The electron-builder configuration.
 * The app is bundled by esbuild, so no node_modules ship with it, apart from the copies of `node-pty`, the Claude Agent SDK, and Catalyst the build puts in `dist/node_modules`.
 * @req FR:reactor/app/install.@installer
 * @req FR:reactor/app/install.standalone
 * @req FR:reactor/app/host.icon
 * @req FR:reactor/sweep-driver/cloud.setup.pack
 * @req FR:reactor/release/proof.sdk
 * @req FR:reactor/release/alone.shipped
 * @req FR:reactor/app/link.scheme
 */
export function builderConfig(env: NodeJS.ProcessEnv): Configuration {
  const signMac = isRelease(env);
  return {
    appId: 'com.xerilium.catalyst.reactor',
    productName: 'Reactor',
    directories: { output: 'release', buildResources: 'build' },
    files: ['dist/**', 'package.json', '!dist/**/*.map', '!node_modules/**'],
    asar: true,
    protocols: [{ name: 'Reactor link', schemes: ['reactor'] }],
    // A native module and its helper cannot run from the archive. @req FR:reactor/sweep-driver/cloud.setup.pack
    // The SDK and Catalyst ship as files too; `node` cannot read the archive. @req FR:reactor/release/proof.sdk @req FR:reactor/release/alone.shipped
    asarUnpack: ['dist/node_modules/node-pty/prebuilds/**', 'dist/node_modules/@anthropic-ai/claude-agent-sdk/**', 'dist/node_modules/@xerilium/catalyst/**'],
    npmRebuild: false,
    // Reactor tags never take a CLI tag. @req FR:reactor/app/install.update.feed
    publish: { provider: 'github', ...FEED, releaseType: 'release', tagNamePrefix: 'reactor-v' },
    // The app never runs as plain Node or takes Node flags, and loads only its checked archive. @req FR:reactor/app/install.fuses
    electronFuses: { runAsNode: false, enableNodeOptionsEnvironmentVariable: false, enableNodeCliInspectArguments: false, enableEmbeddedAsarIntegrityValidation: true, onlyLoadAppFromAsar: true, enableCookieEncryption: true },
    // @req FR:reactor/app/install.@installer.mac
    mac: {
      target: ['dmg', 'zip'],
      // @req FR:reactor/release/get.mac.min
      minimumSystemVersion: '14.0',
      icon: 'build/icon.icns',
      category: 'public.app-category.developer-tools',
      ...(signMac
        ? { hardenedRuntime: true, gatekeeperAssess: false, entitlements: 'build/entitlements.mac.plist', entitlementsInherit: 'build/entitlements.mac.plist', notarize: true }
        : { identity: null, notarize: false }),
    },
    // @req FR:reactor/app/install.@installer.windows
    win: { target: ['nsis'], icon: 'build/icon.png', ...(isRelease(env) ? {} : { signAndEditExecutable: false }) },
    // @req FR:reactor/app/install.start
    nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, createStartMenuShortcut: true, createDesktopShortcut: 'always' },
    // @req FR:reactor/app/install.@installer.linux
    linux: { target: ['AppImage', 'deb'], icon: 'build/icon.png', category: 'Development', desktop: { entry: { Name: 'Reactor', Comment: 'Catalyst pull request queue', Categories: 'Development;' } } },
  };
}
