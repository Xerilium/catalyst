import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import * as adapter from '../src/genesis';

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
  // @req FR:reactor/app/arch.adapter.standin
  it('holds a plain list row stand-in and nothing else', () => {
    expect(Object.keys(adapter)).toEqual(['ListRow']);
    const onSelect = vi.fn();
    render(<ul><adapter.ListRow selected onSelect={onSelect} label="Open PR 1" lead="1" title="Title" why="Why" trail="3 min" /></ul>);
    screen.getByRole('button', { name: 'Open PR 1' }).click();
    expect(onSelect).toHaveBeenCalledOnce();
  });
  // @req FR:reactor/ui/arch.words
  it('the page takes its words from the string table', () => {
    expect(read('QueuePage.tsx')).toMatch(/from '\.\/strings'/);
    expect(read('QueuePage.tsx')).not.toMatch(/>\s*(Refresh|Try again|Loading)/);
  });
});
