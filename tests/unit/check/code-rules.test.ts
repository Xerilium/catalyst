/**
 * Tests for the code.* check rules.
 */

import { getRule } from '../../../src/check/registry.js';

const run = (id: string, path: string, content: string) => {
  const rule = getRule(id);
  if (!rule) throw new Error('no rule ' + id);
  return rule.check({ path, content });
};

const TOP_BLOCK = `/**
 * Types for the thing.
 * @req FR:feat/a
 */

import x from './x';
`;

describe('code.req-file-top', () => {
  // @req FR:cli-check/code.req-file-top
  it('flags an @req link in a block comment at the top of the file, at the link line', () => {
    expect(run('code.req-file-top', 'src/a.ts', TOP_BLOCK)).toEqual([{ line: 3, text: '* @req FR:feat/a' }]);
    expect(getRule('code.req-file-top')?.documents).toBe('code');
  });

  // @req FR:cli-check/code.req-file-top
  it('flags a line-comment header, one finding per link', () => {
    const src = '// @req FR:a/b\n// @req FR:a/c\n\nexport const x = 1;\n';
    expect(run('code.req-file-top', 'src/a.js', src).map((f) => f.line)).toEqual([1, 2]);
  });

  // @req FR:cli-check/code.req-file-top
  it('looks past a shebang, blank lines, and a license header', () => {
    const src = '#!/usr/bin/env node\n\n/* license */\n\n/** @req FR:a/b */\n\nimport x from "x";\n';
    expect(run('code.req-file-top', 'bin/a.js', src).map((f) => f.line)).toEqual([5]);
  });

  // @req FR:cli-check/code.req-file-top
  it('ignores a header without @req and links lower in the file', () => {
    const src = '/** Header only. */\n\nimport x from "x";\n\n/** @req FR:a/b */\nexport function f() {}\n';
    expect(run('code.req-file-top', 'src/a.ts', src)).toEqual([]);
  });

  // @req FR:cli-check/code.req-file-top
  it('flags a comment directly followed by an import', () => {
    expect(run('code.req-file-top', 'src/a.ts', '/** @req FR:a/b */\nimport x from "x";\n')).toHaveLength(1);
  });

  // @req FR:cli-check/code.req-file-top
  it('applies to any slash-comment language and leaves other comment syntax to the other rule', () => {
    expect(run('code.req-file-top', 'src/A.cs', '// @req FR:a/b\n\nnamespace X {}\n')).toHaveLength(1);
    expect(run('code.req-file-top', 'src/a.zig', '// @req FR:a/b\n')).toHaveLength(1);
    expect(run('code.req-file-top', 'src/a.py', '# @req FR:a/b\n')).toEqual([]);
  });

  // @req FR:cli-check/code.req-file-top.entity
  it('allows a link on a comment directly above a declaration', () => {
    for (const decl of [
      'export function f() {}',
      'export default class A {}',
      'export async function f() {}',
      'export const f = () => 1;',
      'export interface I {}',
      'public sealed class A {}',
    ]) {
      expect(run('code.req-file-top', 'src/a.ts', `/** @req FR:a/b */\n${decl}\n`)).toEqual([]);
    }
  });

  // @req FR:cli-check/code.req-file-top.entity
  it('allows a link above a decorated declaration', () => {
    expect(run('code.req-file-top', 'src/a.ts', '/** @req FR:a/b */\n@Injectable()\nexport class A {}\n')).toEqual([]);
  });

  // @req FR:cli-check/code.req-file-top.entity
  it('still flags a comment separated from the declaration by a blank line', () => {
    expect(run('code.req-file-top', 'src/a.ts', '/** @req FR:a/b */\n\nexport function f() {}\n')).toHaveLength(1);
  });
});

describe('code.req-file-top-other', () => {
  // @req FR:cli-check/code.req-file-top-other
  it('flags an @req link in the opening hash comment, after a shebang', () => {
    const src = '#!/usr/bin/env bash\n# Build script\n# @req FR:a/b\n\necho hi\n';
    expect(run('code.req-file-top-other', 'scripts/a.sh', src)).toEqual([{ line: 3, text: '# @req FR:a/b' }]);
    expect(getRule('code.req-file-top-other')?.documents).toBe('code');
  });

  // @req FR:cli-check/code.req-file-top-other
  it('covers python, powershell, and ruby, and skips slash-comment files', () => {
    for (const p of ['a.py', 'a.ps1', 'a.rb']) {
      expect(run('code.req-file-top-other', p, '# @req FR:a/b\n\nx = 1\n')).toHaveLength(1);
    }
    expect(run('code.req-file-top-other', 'a.ts', '// @req FR:a/b\n')).toEqual([]);
    for (const [p, body] of [['a.sql', '-- @req FR:a/b\nselect 1;\n'], ['a.lisp', '; @req FR:a/b\n(x)\n'], ['a.html', '<!-- @req FR:a/b -->\n<p></p>\n'], ['a.tex', '% @req FR:a/b\nx\n']]) {
      expect(run('code.req-file-top-other', p, body)).toHaveLength(1);
    }
  });

  // @req FR:cli-check/code.req-file-top-other
  it('ignores links lower in the file', () => {
    expect(run('code.req-file-top-other', 'a.py', 'import os\n\n# @req FR:a/b\ndef f(): pass\n')).toEqual([]);
  });

  // @req FR:cli-check/code.req-file-top-other.entity
  it('allows a link directly above a declaration', () => {
    expect(run('code.req-file-top-other', 'a.py', '# @req FR:a/b\ndef f():\n    pass\n')).toEqual([]);
    expect(run('code.req-file-top-other', 'a.ps1', '# @req FR:a/b\nfunction Get-X {}\n')).toEqual([]);
    expect(run('code.req-file-top-other', 'a.py', '# @req FR:a/b\n@cached\nclass A: pass\n')).toEqual([]);
  });
});
