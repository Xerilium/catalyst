// Bundles the Electron main and preload to CommonJS: the sources are TypeScript and import raw-TypeScript workspace packages.
import { copyFileSync } from 'node:fs';
import { build } from 'esbuild';

const common = { bundle: true, platform: 'node', format: 'cjs', target: 'node22', external: ['electron'], logLevel: 'info', sourcemap: true };
await build({ ...common, entryPoints: ['electron/main.ts'], outfile: 'dist/electron/main.cjs' });
await build({ ...common, entryPoints: ['electron/preload.ts'], outfile: 'dist/electron/preload.cjs' });
// The window, the About panel, and the dev Dock read the icon next to the main bundle. @req FR:reactor/app/host.icon
copyFileSync('build/icon.png', 'dist/electron/icon.png');
