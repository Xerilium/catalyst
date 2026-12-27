import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Every source of the page, with its text. */
const sources = (dir = join(__dirname, '..', 'src')): [string, string][] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [[join(dir, e.name), readFileSync(join(dir, e.name), 'utf8')] as [string, string]] : []));

describe('a host answer that asks to confirm', () => {
  // @req FR:reactor/board-page/act.draft
  it('reaches the page through one path, the one that asks in the shared popover, so no surface shows it as a failed notice', () => {
    const calls = sources().flatMap(([file, text]) => text.split('\n').map((line, i) => ({ file, line, at: i })).filter((l) => /host\.setAction!?\(\w+, (?!null)/.test(l.line)));
    // The save call of an action sits in the page action, whose catch asks with askConfirm and repeats with confirm: true.
    const act = calls.filter((c) => /confirm: true/.test(c.line));
    expect(act).toHaveLength(1);
    const text = readFileSync(act[0]!.file, 'utf8');
    expect(text).toMatch(/confirm !== 'draft-review'\) throw e;[\s\S]{0,300}askConfirm\(ask\)[\s\S]{0,200}confirm: true/);
    // Every other save of an action is an undo, which never meets a confirm: it removes or flips what the owner just did.
    for (const c of calls.filter((x) => !/confirm: true|setAction\(key, body\)/.test(x.line))) expect(c.line).toMatch(/undo|op: |null|replaces|\{ kind: drop|setAction!\(key, \{ kind, op/);
  });
});
