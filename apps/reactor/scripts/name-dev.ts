/**
 * Patches the dev Electron.app so the macOS menu title reads Reactor. Does nothing off macOS or when Electron is not installed.
 * @req FR:reactor/app/host.name.dev
 */
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { nameBundle } from '../electron/devname';

if (process.platform === 'darwin') {
  try {
    const root = dirname(createRequire(import.meta.url).resolve('electron/package.json'));
    const file = join(root, 'dist', 'Electron.app', 'Contents', 'Info.plist');
    const before = readFileSync(file, 'utf8');
    const after = nameBundle(before);
    if (after !== before) writeFileSync(file, after);
  } catch { /* Electron is not installed */ }
}
