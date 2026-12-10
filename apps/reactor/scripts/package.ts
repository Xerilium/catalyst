// Builds the installer for the current platform: `pnpm package` (local, may be unsigned) or `RELEASE=1 pnpm package` (must be signed).
import { build, Platform as P } from 'electron-builder';
import { assertSigning, builderConfig, type Platform } from '../electron/release';

const platform: Platform = process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'windows' : 'linux';
assertSigning(platform, process.env);
const dir = process.argv.includes('--dir');
const targets = { mac: P.MAC, windows: P.WINDOWS, linux: P.LINUX }[platform].createTarget(dir ? 'dir' : undefined);
await build({ targets, config: builderConfig(process.env), publish: process.env.RELEASE === '1' ? 'onTagOrDraft' : 'never' });
