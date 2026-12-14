import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(join(__dirname, '..', f), 'utf8');

describe('start command', () => {
  const pkg = JSON.parse(read('package.json'));
  it('pnpm start builds and opens the desktop shell', () => expect(pkg.scripts.start).toMatch(/electron \./));
  /**
   * @req FR:reactor/app/host.window
   * @req FR:reactor/app/host.single
   * @req FR:reactor/app/host.config
   */
  it('the shell gives the host its own folder to find the policy file', () => {
    expect(read('electron/main.ts')).toMatch(/hostStore\(__dirname[,)]/);
    expect(read('scripts/dev.ts')).toMatch(/hostStore\(/);
  });
  it('the shell opens one window on its own host', () => {
    const main = read('electron/main.ts');
    expect(main).toContain('startHost');
    expect(main).toContain('new BrowserWindow');
    expect(main.match(/new BrowserWindow/g)).toHaveLength(1);
  });
});
