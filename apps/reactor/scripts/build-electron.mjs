// Bundles the Electron main and preload to CommonJS: the sources are TypeScript and import raw-TypeScript workspace packages.
import { chmodSync, copyFileSync, cpSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { build } from 'esbuild';
import { stageSdk } from './stage-sdk.mjs';

const common = { bundle: true, platform: 'node', format: 'cjs', target: 'node22', external: ['electron', 'node-pty', '@anthropic-ai/claude-agent-sdk'], logLevel: 'info', sourcemap: true };
await build({ ...common, entryPoints: ['electron/main.ts'], outfile: 'dist/electron/main.cjs' });
await build({ ...common, entryPoints: ['electron/preload.ts'], outfile: 'dist/electron/preload.cjs' });
// The host process of REACTOR_HOST=isolated. @req FR:reactor/app/host.isolated
await build({ ...common, entryPoints: ['electron/host-process.ts'], outfile: 'dist/electron/host-process.cjs' });
// The window, the About panel, and the dev Dock read the icon next to the main bundle. @req FR:reactor/app/host.icon
copyFileSync('build/icon.png', 'dist/electron/icon.png');

// The terminal of the cloud setup: node-pty loads at run time from dist/node_modules, with the prebuilds of this OS only.
// spawn-helper must be executable; some package managers drop the mode. @req FR:reactor/sweep-driver/cloud.setup.pack
const ptyRoot = dirname(createRequire(import.meta.url).resolve('node-pty/package.json'));
const ptyOut = 'dist/node_modules/node-pty';
rmSync(ptyOut, { recursive: true, force: true });
cpSync(join(ptyRoot, 'package.json'), join(ptyOut, 'package.json'));
cpSync(join(ptyRoot, 'lib'), join(ptyOut, 'lib'), { recursive: true, filter: (f) => !/\.test\.js$|\.map$/.test(f) });
for (const d of readdirSync(join(ptyRoot, 'prebuilds')).filter((x) => x.startsWith(`${process.platform}-`))) {
  cpSync(join(ptyRoot, 'prebuilds', d), join(ptyOut, 'prebuilds', d), { recursive: true, filter: (f) => !f.endsWith('.pdb') });
  const helper = join(ptyOut, 'prebuilds', d, 'spawn-helper');
  if (existsSync(helper)) chmodSync(helper, 0o755);
}
// The SDK of the chats loads at run time from dist/node_modules too. @req FR:reactor/release/proof.sdk
stageSdk('dist/node_modules');
