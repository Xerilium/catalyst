/**
 * Starts the built app with Electron. On macOS it runs a copy of Electron.app named Reactor, with the Reactor icon,
 * so the menu bar, the Dock, Activity Monitor, and `ps` read Reactor. The installed Electron stays as it is.
 * @req FR:reactor/app/host.name.dev
 * @req FR:reactor/app/host.name.dev.bundle
 */
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEV_APP, DEV_EXE, devBundle } from '../electron/devname';

const appDir = fileURLToPath(new URL('..', import.meta.url));
const electronDir = dirname(createRequire(import.meta.url).resolve('electron/package.json'));
const stock = createRequire(import.meta.url)('electron') as string;

/** Makes the copy when Electron or the icon changed since the last one; returns the program to run. */
function devCopy(): string {
  const app = join(appDir, DEV_APP);
  const exe = join(app, 'Contents', 'MacOS', DEV_EXE);
  const stamp = join(app, '..', 'stamp');
  const icon = join(appDir, 'build', 'icon.icns');
  const want = `${JSON.parse(readFileSync(join(electronDir, 'package.json'), 'utf8')).version} ${readFileSync(icon).length}`;
  if (existsSync(exe) && existsSync(stamp) && readFileSync(stamp, 'utf8') === want) return exe;
  rmSync(app, { recursive: true, force: true });
  cpSync(join(electronDir, 'dist', 'Electron.app'), app, { recursive: true, verbatimSymlinks: true });
  renameSync(join(app, 'Contents', 'MacOS', 'Electron'), exe);
  copyFileSync(icon, join(app, 'Contents', 'Resources', 'reactor.icns'));
  const plist = join(app, 'Contents', 'Info.plist');
  writeFileSync(plist, devBundle(readFileSync(plist, 'utf8')));
  // The edits break the bundle seal; an ad hoc signature makes it whole again.
  spawnSync('codesign', ['--force', '--sign', '-', app], { stdio: 'ignore' });
  writeFileSync(stamp, want);
  return exe;
}

let exe = stock;
if (process.platform === 'darwin') {
  try { exe = devCopy(); } catch (e) { console.warn(`Reactor: runs as Electron; the dev copy failed: ${(e as Error).message}`); }
}
const child = spawn(exe, ['.', ...process.argv.slice(2)], { cwd: appDir, stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 0));
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => child.kill(sig));
