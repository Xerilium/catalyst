/**
 * Enforces the CLI preview-flag rule: `--dry-run`, never `--what-if`.
 */

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath as toFilePath } from 'url';
const TEST_DIR = toFilePath(new URL('.', import.meta.url)).replace(/[\\/]$/, '');

const ROOT = path.resolve(TEST_DIR, '../../..');

/** Files that may name the deprecated alias, deprecated FR IDs, or PowerShell's `-WhatIf` */
const ALLOWED = new Set([
  'src/cli/commands/run.ts',
  'src/cli/commands/dynamic.ts',
  'src/cli/index.ts',
  'src/cli/types.ts',
  '.xe/features/cli-engine/spec.md',
  '.xe/features/cli-engine/design-decisions.md',
  '.xe/features/devops-release/spec.md',
  'tests/unit/cli/commands/dynamic.test.ts',
  'tests/unit/standards/preview-flag.test.ts',
]);

const BANNED = /what[-_ ]?if|whatif|\brehearsal\b|\brehearse\b/i;

function trackedFiles(): string[] {
  return execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter((f) => /\.(ts|md|ya?ml|json|sh|ps1)$/.test(f) && !f.startsWith('.claude/') && fs.existsSync(path.join(ROOT, f)));
}

describe('preview flag rule', () => {
  // @req FR:cli-engine/cli.preview-flag
  it('names no preview flag other than --dry-run outside the deprecated alias', () => {
    const offenders = trackedFiles()
      .filter((f) => !ALLOWED.has(f) && !f.endsWith('.ps1'))
      .filter((f) => BANNED.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));

    expect(offenders).toEqual([]);
  });
});
