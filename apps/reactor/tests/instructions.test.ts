import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_INSTRUCTIONS, ownerInstructions } from '../src/host/instructions';

const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });

function world() {
  const base = mkdtempSync(join(tmpdir(), 'rx-inst-'));
  made.push(base);
  const home = join(base, 'home');
  const clone = join(home, 'dev', 'group', 'r');
  mkdirSync(join(clone, '.git'), { recursive: true });
  writeFileSync(join(clone, '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/o/r.git\n');
  const put = (dir: string, text: string) => writeFileSync(join(dir, 'CLAUDE.md'), text);
  return { base, home, clone, put, read: (cwd?: string) => ownerInstructions('o/r', { checkouts: join(home, 'dev', 'group'), home, ...(cwd ? { cwd } : {}) }) };
}

describe('the instructions above the own clone of the owner', () => {
  // @req FR:reactor/sweep-driver/run.prompt.instructions.above
  it('reads each CLAUDE.md from the home folder down, and neither the one of the clone nor one above home', () => {
    const w = world();
    w.put(w.base, 'ABOVE-HOME');
    w.put(w.home, 'HOME-RULE');
    w.put(join(w.home, 'dev'), 'DEV-RULE');
    w.put(w.clone, 'REPO-RULE');
    writeFileSync(join(w.home, 'dev', 'other.md'), 'NOT-THIS');
    const text = w.read()!;
    expect(text).toMatch(/HOME-RULE\n\nDEV-RULE$/);
    expect(text).toContain('the repo wins');
    expect(text).not.toMatch(/ABOVE-HOME|REPO-RULE|NOT-THIS/);
  });
  // @req FR:reactor/sweep-driver/run.prompt.instructions.above
  it('gives nothing with no clone, and skips a file the session reads itself', () => {
    const w = world();
    w.put(join(w.home, 'dev'), 'DEV-RULE');
    expect(ownerInstructions('o/none', { checkouts: '', home: w.home })).toBeUndefined();
    expect(w.read(w.clone)).toBeUndefined();
    expect(w.read(join(w.base))).toContain('DEV-RULE');
  });
  // @req FR:reactor/sweep-driver/run.prompt.instructions.above
  it('keeps the nearest files under the size limit, and follows no link out of the home folder', () => {
    const w = world();
    w.put(w.home, 'x'.repeat(MAX_INSTRUCTIONS - 2));
    w.put(join(w.home, 'dev'), 'NEAR');
    expect(w.read()).not.toContain('xxx');
    expect(w.read()).toContain('NEAR');
    writeFileSync(join(w.base, 'secret'), 'OUTSIDE');
    symlinkSync(join(w.base, 'secret'), join(w.home, 'dev', 'group', 'CLAUDE.md'));
    expect(w.read()).not.toContain('OUTSIDE');
  });
});
