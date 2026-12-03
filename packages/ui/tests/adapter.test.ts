import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = join(__dirname, '..', 'src');
const read = (f: string) => readFileSync(join(src, f), 'utf8');

describe('package rules', () => {
  const files = readdirSync(src).filter((f) => /\.tsx?$/.test(f));
  // @req FR:reactor/app/arch.adapter
  it('only the adapter imports Genesis', () => {
    for (const f of files.filter((x) => x !== 'genesis.tsx')) expect(read(f), f).not.toMatch(/@xerilium\/genesis-/);
  });
  // @req FR:reactor/app/arch.adapter.ui
  it('no source imports genesis-ui', () => {
    for (const f of files) expect(read(f), f).not.toMatch(/genesis-ui/);
  });
  // @req FR:reactor/ui/arch.words
  it('the page takes its words from the string table', () => {
    expect(read('QueuePage.tsx')).toMatch(/from '\.\/strings'/);
    expect(read('QueuePage.tsx')).not.toMatch(/>\s*(Refresh|Try again|Loading)/);
  });
});
