import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { host, list, mk, show } from './queueRig';

/**
 * A routine control shows no hover tooltip that repeats its label. A title is for an icon-only button, truncated text, or a reason the control does not work.
 * @req FR:reactor/board-page/look.consistency
 */
describe('hover hints', () => {
  it('adds no title that repeats the visible text of a control, except truncated text', async () => {
    await show(host(list([mk(1, 'approval'), mk(2, 'approval', {}, { pinned: true, pinnedFrom: 'approval' })])));
    const bad = [...document.querySelectorAll('[title]')].filter((e) => {
      const text = (e.textContent ?? '').trim();
      return text !== '' && !e.classList.contains('rx-ell') && text === e.getAttribute('title')!.trim();
    }).map((e) => e.textContent);
    expect(bad).toEqual([]);
  });
  it('shows a key only in a cheat sheet: no kbd, and no key in parentheses in a title, outside keys.tsx and the Focus sheet', () => {
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : /\.tsx$/.test(e.name) ? [join(d, e.name)] : []));
    const bad = walk('src').filter((f) => !/keys\.tsx$|FocusView\.tsx$/.test(f)).filter((f) => /<kbd/.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
    const strings = readFileSync('src/strings.ts', 'utf8');
    expect(strings.match(/'[^']*\((?:Cmd|Ctrl|⌘|⌃)[^']*'/g) ?? []).toEqual([]);
  });
});
