#!/usr/bin/env node

/**
 * CLI executable for Catalyst commands
 * @req FR:cli.entry
 *
 * This shim loads and executes the CLI from the TypeScript build output.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const here = fileURLToPath(new URL('.', import.meta.url));

// Check possible CLI locations in order of priority:
// 1. Installed package: ../cli/index.js (when in node_modules/@xerilium/catalyst/bin/)
// 2. Local dev build: ../dist/cli/index.js (when running pnpm run cli from project root after build)
// 3. Development with tsx: ../src/cli/index.ts (when running from project root without build)
//
// Priority 2 is critical: without it, pnpm run cli falls back to tsx/src, which resolves
// cli-commands from src/resources/ but the playbook provider searches
// node_modules/@xerilium/catalyst/playbooks/ — a path mismatch causing PlaybookNotFound.
const installedPath = path.join(here, '..', 'cli', 'index.js');
const distPath = path.join(here, '..', 'dist', 'cli', 'index.js');
const srcPath = path.join(here, '..', 'src', 'cli', 'index.ts');

let cliPath;
if (fs.existsSync(installedPath)) {
  // Installed package: use compiled JavaScript
  cliPath = installedPath;
} else if (fs.existsSync(distPath)) {
  // Local dev build: use compiled dist output
  cliPath = distPath;
} else if (fs.existsSync(srcPath)) {
  // Development: use tsx if available
  try {
    const { register } = await import('tsx/esm/api');
    register();
    cliPath = srcPath;
  } catch {
    console.error('Error: TypeScript source found but tsx not available.');
    console.error('Run: pnpm run build or pnpm add tsx');
    process.exit(1);
  }
} else {
  console.error('Error: Catalyst CLI not found. Run: pnpm run build');
  process.exit(1);
}

// Load and execute CLI
const cli = await import(pathToFileURL(cliPath).href);
if (cli.main) {
  cli.main(process.argv.slice(2));
} else if (cli.default) {
  cli.default(process.argv.slice(2));
}
