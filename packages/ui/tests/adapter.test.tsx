import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import * as adapter from '../src/genesis';

const src = join(__dirname, '..', 'src');
const read = (f: string) => readFileSync(join(src, f), 'utf8');

describe('package rules', () => {
  const files = readdirSync(src).filter((f) => /\.tsx?$/.test(f));
  it('only the adapter imports Genesis or Fluent UI', () => {
    for (const f of files.filter((x) => x !== 'genesis.tsx')) expect(read(f), f).not.toMatch(/@xerilium\/genesis-|@fluentui\//);
  });
  it('the adapter exports the Genesis and Fluent pieces the page uses', () => {
    for (const name of ['ThemeRegion', 'useTheme', 'ErrorBoundary', 'Config', 'initI18n', 'resolveString', 'Button', 'Link', 'MessageBar', 'ListRow']) {
      expect(adapter, name).toHaveProperty(name);
    }
  });
  // @req FR:reactor/app/host.genesis
  it('loads the Genesis values once, from the adapter', () => {
    expect(read('genesis.tsx')).toMatch(/import '@xerilium\/genesis-ui\/values\.css'/);
  });
  it('holds a list row composed of Fluent UI, because Genesis ships none', () => {
    const onSelect = vi.fn();
    render(<ul><adapter.ListRow selected onSelect={onSelect} label="Open PR 1" lead="1" title="Title" why="Why" trail="3 min" /></ul>);
    screen.getByRole('button', { name: 'Open PR 1' }).click();
    expect(onSelect).toHaveBeenCalledOnce();
  });
  it('the page takes its words from the string table', () => {
    expect(read('QueuePage.tsx')).toMatch(/from '\.\/strings'/);
    expect(read('QueuePage.tsx')).not.toMatch(/>\s*(Refresh|Try again|Loading)/);
  });
});
