import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = join(__dirname, '..', 'src');
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : /\.tsx?$/.test(f) ? [join(dir, f)] : []));

// @req FR:reactor/board-page/look.callout.shared
describe('every colored state block is the shared Callout', () => {
  const all = files(src).filter((f) => !/genesis(-icons)?\.tsx$/.test(f));
  it('draws no state block with a MessageBar, which is the old way', () => {
    const bad = all.filter((f) => /<MessageBar\b/.test(readFileSync(f, 'utf8')));
    expect(bad.map((f) => f.slice(src.length))).toEqual([]);
  });
  it('builds no callout by hand: the class names of its look stay in callout.tsx', () => {
    const bad = all.filter((f) => !f.endsWith('callout.tsx') && /className=\{?[`"'][^`"']*\brx-(capn|callout)\b/.test(readFileSync(f, 'utf8')));
    expect(bad.map((f) => f.slice(src.length))).toEqual([]);
  });
});
