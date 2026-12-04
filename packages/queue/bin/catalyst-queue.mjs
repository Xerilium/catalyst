#!/usr/bin/env node
// Dev entry: runs the TypeScript source through tsx until the package ships a build.
import { register } from 'tsx/esm/api';

register();
const { main } = await import('../src/cli.ts');
process.exitCode = await main(process.argv.slice(2));
