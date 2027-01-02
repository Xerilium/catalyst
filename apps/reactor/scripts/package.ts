// Builds the installer for the current platform: `pnpm package` (local, may be unsigned) or `RELEASE=1 pnpm package` (must be signed).
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build, Platform as P } from 'electron-builder';
import { assertSigning, builderConfig, type Platform } from '../electron/release';
// @ts-expect-error A build script in plain JavaScript.
import { stageCatalyst } from './stage-catalyst.mjs';

const platform: Platform = process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'windows' : 'linux';
assertSigning(platform, process.env);
const dir = process.argv.includes('--dir');
const targets = { mac: P.MAC, windows: P.WINDOWS, linux: P.LINUX }[platform].createTarget(dir ? 'dir' : undefined);
// The package carries the Catalyst of this commit, built now, so it is never stale. @req FR:reactor/release/alone.shipped
const root = fileURLToPath(new URL('../../..', import.meta.url));
execFileSync('pnpm', ['run', 'build', '--skip-install'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
stageCatalyst('dist/node_modules', fileURLToPath(new URL('../../../dist', import.meta.url)));
await build({ targets, config: builderConfig(process.env), publish: process.env.RELEASE === '1' ? 'onTagOrDraft' : 'never' });
