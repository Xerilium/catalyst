#!/usr/bin/env tsx

import * as fs from 'fs';

// Bump the patch number while preserving any prerelease suffix (e.g. 0.2.8-dev -> 0.2.9-dev).
// `npm version patch` can't do this: it either strips the suffix (patch) or appends `.0` (prerelease).

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const match = pkg.version.match(/^(\d+)\.(\d+)\.(\d+)(-.+)?$/);
if (!match) {
  console.error(`❌ Unrecognized version format: ${pkg.version}`);
  process.exit(1);
}

const [, major, minor, patch, suffix = ''] = match;
const newVersion = `${major}.${minor}.${Number(patch) + 1}${suffix}`;

// package.json
pkg.version = newVersion;
fs.writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');

// pnpm-lock.yaml does not record this package's own version, so there is nothing else to update.

console.log(`📦 ${match[0]} → ${newVersion}`);
