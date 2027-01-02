#!/usr/bin/env node

/**
 * CLI executable for catalyst-github commands
 *
 * This shim loads and executes the CLI parser from the TypeScript build output.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const here = fileURLToPath(new URL('.', import.meta.url));

// Check if running from built dist/ or source src/
const distPath = path.join(here, '..', 'dist', 'playbooks', 'scripts', 'github', 'cli.js');
const srcPath = path.join(here, '..', 'src', 'playbooks', 'scripts', 'github', 'cli.ts');

let cliPath;
if (fs.existsSync(distPath)) {
  // Production: use compiled JavaScript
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
  console.error('Error: catalyst-github CLI not found. Run: pnpm run build');
  process.exit(1);
}

// Load and execute CLI
const cli = await import(pathToFileURL(cliPath).href);
cli.main(process.argv.slice(2));
