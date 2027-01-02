#!/usr/bin/env node

/**
 * Installs the project's @xerilium/catalyst package with the project's package
 * manager when it's missing. Portable plugin skills run it via
 * `npx -y -p @xerilium/catalyst catalyst-bootstrap`.
 *
 * @req FR:ai-plugin/bootstrap.@cli
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const here = fileURLToPath(new URL('.', import.meta.url));

// 1. Installed package: ../ai/plugin/bootstrap.js
// 2. Local dev build: ../dist/ai/plugin/bootstrap.js
// 3. Development with tsx: ../src/ai/plugin/bootstrap.ts
const installedPath = path.join(here, '..', 'ai', 'plugin', 'bootstrap.js');
const distPath = path.join(here, '..', 'dist', 'ai', 'plugin', 'bootstrap.js');
const srcPath = path.join(here, '..', 'src', 'ai', 'plugin', 'bootstrap.ts');

let modulePath;
if (fs.existsSync(installedPath)) {
  modulePath = installedPath;
} else if (fs.existsSync(distPath)) {
  modulePath = distPath;
} else if (fs.existsSync(srcPath)) {
  try {
    const { register } = await import('tsx/esm/api');
    register();
    modulePath = srcPath;
  } catch {
    console.error('Error: TypeScript source found but tsx not available. Run: pnpm run build');
    process.exit(1);
  }
} else {
  console.error('Error: Catalyst bootstrap not found. Run: pnpm run build');
  process.exit(1);
}

const { main } = await import(pathToFileURL(modulePath).href);
process.exitCode = main(process.argv.slice(2));
