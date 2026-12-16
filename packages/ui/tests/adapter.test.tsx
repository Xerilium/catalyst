import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as adapter from '../src/genesis';

const src = join(__dirname, '..', 'src');
const read = (f: string) => readFileSync(join(src, f), 'utf8');

describe('package rules', () => {
  const files = readdirSync(src).filter((f) => /\.tsx?$/.test(f));
  it('only the adapter and its icon table import Genesis or Fluent UI', () => {
    for (const f of files.filter((x) => !/^genesis(-icons)?\.tsx$/.test(x))) expect(read(f), f).not.toMatch(/@xerilium\/genesis-|@fluentui\//);
  });
  it('the adapter exports the Genesis and Fluent pieces the page uses', () => {
    for (const name of ['ThemeRegion', 'useTheme', 'ErrorBoundary', 'Config', 'initI18n', 'resolveString', 'Button', 'Link', 'MessageBar', 'Select', 'Textarea', 'Input', 'ToggleButton', 'Menu', 'MenuItemCheckbox']) {
      expect(adapter, name).toHaveProperty(name);
    }
  });
  // @req FR:reactor/app/host.genesis
  it('loads the Genesis values once, from the adapter', () => {
    expect(read('genesis.tsx')).toMatch(/import '@xerilium\/genesis-ui\/values\.css'/);
  });
  it('the page takes its words from the string table', () => {
    expect(read('QueuePage.tsx')).toMatch(/from '\.\/strings'/);
    expect(read('QueuePage.tsx')).not.toMatch(/>\s*(Refresh|Try again|Loading)/);
  });
});
