/**
 * Tests for the ui.* check rules.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getRule } from '../../../src/check/registry';
import { loadCanonical } from '../../../src/check/canonical';
import { runChecks } from '../../../src/check/runner';
import type { Document } from '../../../src/check/types';

const run = (id: string, file: string, content: string, extra: Partial<Document> = {}) => {
  const rule = getRule(id);
  if (!rule) {throw new Error('no rule ' + id);}
  return rule.check({ path: file, content, ...extra });
};

describe('ui.hardcoded-color', () => {
  // @req FR:cli-check/ui.color
  // @req FR:cli-check/ui.output
  it('flags hex, rgb, and hsl literals, at the line', () => {
    const css = '.a {\n  color: #fff;\n  background: rgba(0, 0, 0, 0.5);\n  border-color: hsl(10 20% 30%);\n}\n';
    expect(run('ui.hardcoded-color', 'src/a.css', css).map((f) => f.line)).toEqual([2, 3, 4]);
    expect(getRule('ui.hardcoded-color')?.documents).toBe('code');
  });

  // @req FR:cli-check/ui.color
  it('flags literals in markup and component files', () => {
    expect(run('ui.hardcoded-color', 'src/A.tsx', 'const x = <div style={{ color: "#12ab34" }} />;\n')).toHaveLength(1);
  });

  // @req FR:cli-check/ui.color
  it('leaves tokens, color-mix, and non-color hashes alone', () => {
    const css = '.a { color: var(--text); background: color-mix(in srgb, var(--a) 12%, var(--b)); fill: url(#grad); }\n<a href="#fee">x</a>\n#header { }\n';
    expect(run('ui.hardcoded-color', 'src/a.css', css)).toEqual([]);
  });

  // @req FR:cli-check/ui.color
  it('ignores digit-only issue references like #123', () => {
    expect(run('ui.hardcoded-color', 'src/a.css', '/* x */\nSee #123 and #404\n')).toEqual([]);
  });

  // @req FR:cli-check/ui.color.tokens
  it('allows literals in a custom property definition and in token or theme files', () => {
    expect(run('ui.hardcoded-color', 'src/a.css', ':root {\n  --brand: #0f6cbd;\n}\n')).toEqual([]);
    expect(run('ui.hardcoded-color', 'src/tokens.css', '.a { color: #fff; }\n')).toEqual([]);
    expect(run('ui.hardcoded-color', 'src/dark-theme.scss', '.a { color: #fff; }\n')).toEqual([]);
  });

  // @req FR:cli-check/ui.color.severity
  it('declares error as its default severity', () => {
    expect(getRule('ui.hardcoded-color')?.defaultSeverity).toBe('error');
  });

  // @req FR:cli-check/ui.input
  it('ignores files that are not style or markup', () => {
    expect(run('ui.hardcoded-color', 'src/a.ts', 'const c = "#fff";\n')).toEqual([]);
  });

  // @req FR:cli-check/ui.tests
  it('skips test files', () => {
    expect(run('ui.hardcoded-color', 'tests/a.test.tsx', 'x = "#fff"\n')).toEqual([]);
    expect(run('ui.hardcoded-color', 'src/__tests__/a.css', 'a{color:#fff}\n')).toEqual([]);
  });

  // @req FR:cli-check/ui.allow
  it('skips a line that carries ui-allow', () => {
    expect(run('ui.hardcoded-color', 'src/a.css', '.a { color: #fff; } /* ui-allow */\n')).toEqual([]);
  });
});

describe('ui.glyph-icon', () => {
  // @req FR:cli-check/ui.glyph
  it('flags a lone glyph in a string, an element, or CSS content', () => {
    const src = 'const a = "▾";\nconst b = <span>⚠</span>;\n.c::after { content: "✓"; }\nconst d = <b>×</b>;\n';
    expect(run('ui.glyph-icon', 'src/A.tsx', src).map((f) => f.line)).toEqual([1, 2, 3, 4]);
  });

  // @req FR:cli-check/ui.glyph
  it('flags a lone emoji', () => {
    expect(run('ui.glyph-icon', 'src/A.tsx', 'const a = <i>🔔</i>;\n')).toHaveLength(1);
  });

  // @req FR:cli-check/ui.glyph
  it('leaves words, icon components, and ordinary punctuation alone', () => {
    expect(run('ui.glyph-icon', 'src/A.tsx', 'const a = <b>Warning</b>; const c = "a → b"; <Icon name="warn" />\n')).toEqual([]);
  });

  // @req FR:cli-check/ui.allow
  // @req FR:cli-check/ui.tests
  it('honors ui-allow and skips tests', () => {
    expect(run('ui.glyph-icon', 'src/A.tsx', 'const a = "▾"; // ui-allow\n')).toEqual([]);
    expect(run('ui.glyph-icon', 'src/A.test.tsx', 'const a = "▾";\n')).toEqual([]);
  });
});

describe('ui.icon-button-label', () => {
  // @req FR:cli-check/ui.icon-label
  it('flags a self-closing button with an icon and no label', () => {
    const src = 'const a = (\n  <Button\n    icon={<Dismiss20Regular />}\n    onClick={close}\n  />\n);\n';
    expect(run('ui.icon-button-label', 'src/A.tsx', src)).toEqual([{ line: 2, text: '<Button' }]);
  });

  // @req FR:cli-check/ui.icon-label
  it('allows aria-label, title, or an enclosing tooltip', () => {
    expect(run('ui.icon-button-label', 'src/A.tsx', '<Button icon={<X />} aria-label="Close" />\n')).toEqual([]);
    expect(run('ui.icon-button-label', 'src/A.tsx', '<ToolbarButton icon={<X />} title="Close" />\n')).toEqual([]);
    expect(run('ui.icon-button-label', 'src/A.tsx', '<Tooltip content="Close" relationship="label">\n  <Button icon={<X />} onClick={f} />\n</Tooltip>\n')).toEqual([]);
  });

  // @req FR:cli-check/ui.icon-label
  it('leaves buttons with text children and buttons without an icon alone', () => {
    expect(run('ui.icon-button-label', 'src/A.tsx', '<Button icon={<X />}>Close</Button>\n<Button onClick={f} />\n')).toEqual([]);
  });

  // @req FR:cli-check/ui.icon-label
  it('flags a button after a closed tooltip', () => {
    const src = '<Tooltip content="a" relationship="label"><Button icon={<A />} /></Tooltip>\n<Button icon={<B />} />\n';
    expect(run('ui.icon-button-label', 'src/A.tsx', src).map((f) => f.line)).toEqual([2]);
  });
});

describe('ui.canonical', () => {
  const canonical = [
    { pattern: 'className="rx-gt"|\\brx-gh\\b', use: 'GroupSection', allow: ['**/rows.tsx'] },
    { pattern: 'style=\\{\\{[^}]*position:\\s*"fixed"', use: 'Popover', allow: [] as string[] },
  ];

  // @req FR:cli-check/ui.canonical
  // @req FR:cli-check/ui.canonical.message
  it('flags a match outside the allowed paths and names the shared component', () => {
    const f = run('ui.canonical', 'src/board.tsx', 'a\n<div className="rx-gt">x</div>\n', { canonical });
    expect(f).toHaveLength(1);
    expect(f[0].line).toBe(2);
    expect(f[0].text).toContain('GroupSection');
  });

  // @req FR:cli-check/ui.canonical
  it('allows the shared component file itself', () => {
    expect(run('ui.canonical', 'packages/ui/src/rows.tsx', '<div className="rx-gt" />\n', { canonical })).toEqual([]);
  });

  // @req FR:cli-check/ui.canonical
  // @req FR:cli-check/ui.tests
  it('applies to any code file but skips tests, and does nothing without entries', () => {
    expect(run('ui.canonical', 'src/b.ts', 'x = "rx-gh"\n', { canonical })).toHaveLength(1);
    expect(run('ui.canonical', 'tests/b.test.ts', 'x = "rx-gh"\n', { canonical })).toEqual([]);
    expect(run('ui.canonical', 'src/b.ts', 'x = "rx-gh"\n')).toEqual([]);
  });

  // @req FR:cli-check/ui.allow
  it('honors ui-allow', () => {
    expect(run('ui.canonical', 'src/b.ts', 'x = "rx-gh" // ui-allow\n', { canonical })).toEqual([]);
  });
});

describe('loadCanonical', () => {
  // @req FR:cli-check/ui.canonical.input
  it('accepts a component name or an object with use and allow', () => {
    expect(loadCanonical({ 'rx-toast': 'Toast', 'rx-fly': { use: 'Popover', allow: ['**/pop.tsx'] } })).toEqual([
      { pattern: 'rx-toast', use: 'Toast', allow: [] },
      { pattern: 'rx-fly', use: 'Popover', allow: ['**/pop.tsx'] },
    ]);
  });

  // @req FR:cli-check/ui.canonical.invalid
  it('fails with InvalidInput naming a bad entry', () => {
    expect(() => loadCanonical({ '(': 'Toast' })).toThrow(/"\("/);
    expect(() => loadCanonical({ a: 5 })).toThrow(/"a"/);
    expect(() => loadCanonical({ a: { use: 'X', allow: 'b' } })).toThrow(/"a"/);
    try {
      loadCanonical({ a: 5 });
    } catch (e) {
      expect((e as { code?: string }).code).toBe('InvalidInput');
    }
  });
});

describe('catalyst check ui rules', () => {
  // @req FR:cli-check/ui.canonical.input
  // @req FR:cli-check/ui.input
  it('runs ui rules over tracked code with canonical entries from config', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-check-'));
    const { execFileSync } = await import('child_process');
    fs.mkdirSync(path.join(root, 'src'));
    fs.mkdirSync(path.join(root, '.xe/config'), { recursive: true });
    fs.writeFileSync(path.join(root, '.xe/config/catalyst.json'), JSON.stringify({ check: { canonical: { 'rx-toast': 'Toast' } } }));
    fs.writeFileSync(path.join(root, 'src/a.css'), '.rx-toast { color: #fff; }\n');
    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['add', '-A'], { cwd: root });
    const result = await runChecks({ root, patterns: ['ui.*'] }).finally(() => fs.rmSync(root, { recursive: true, force: true }));
    expect(result.findings.map((f) => [f.rule, f.severity]).sort()).toEqual([
      ['ui.canonical', 'warning'],
      ['ui.hardcoded-color', 'error'],
    ]);
  });
});
