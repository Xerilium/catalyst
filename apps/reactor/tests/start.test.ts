import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(join(__dirname, '..', f), 'utf8');

describe('start command', () => {
  const pkg = JSON.parse(read('package.json'));
  // @req FR:reactor/app/open.@command
  it('pnpm start builds and opens the desktop shell', () => expect(pkg.scripts.start).toMatch(/electron \./));
  // @req FR:reactor/app/open.window
  // @req FR:reactor/app/open.single
  it('the shell opens one window on its own host', () => {
    const main = read('electron/main.ts');
    expect(main).toContain('startHost');
    expect(main).toContain('new BrowserWindow');
    expect(main.match(/new BrowserWindow/g)).toHaveLength(1);
  });
});
