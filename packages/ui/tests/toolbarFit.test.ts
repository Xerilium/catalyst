import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, '../src/page.css'), 'utf8');
const rule = (sel: string) => [...css.matchAll(new RegExp(`^${sel.replace(/[.()]/g, '\\$&')} \\{([^}]*)\\}`, 'gm'))].map((m) => m[1]).join(' ');

describe('toolbar fit', () => {
  // @req FR:reactor/board-page/pane.toolbar.fit
  it('shrinks the crumb pill before the icons and never overlaps them', () => {
    expect(rule('.rx-tbr')).toMatch(/flex: none/);
    expect(rule('.rx-tb .rx-pill')).toMatch(/min-width: 0/);
    expect(rule('.rx-tb .rx-pill')).toMatch(/overflow: hidden/);
    expect(rule('.rx-cr-pr')).toMatch(/min-width: 0/);
    expect(rule('.rx-cr > span:not(.rx-em):not(.rx-fi)')).toMatch(/text-overflow: ellipsis/);
  });
});
