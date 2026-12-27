import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(join(__dirname, '..', f), 'utf8');

describe('start command', () => {
  const pkg = JSON.parse(read('package.json'));
  /** @req FR:reactor/app/host.name.dev.bundle */
  it('pnpm start builds and opens the desktop shell through the Reactor-named dev copy', () => {
    expect(pkg.scripts.start).toMatch(/^pnpm build && tsx scripts\/start-dev\.ts$/);
    expect(read('scripts/start-dev.ts')).toMatch(/spawn\(exe, \['\.'/);
  });
  /**
   * @req FR:reactor/app/host.window
   * @req FR:reactor/app/host.single
   * @req FR:reactor/app/host.config
   */
  it('the shell gives the host its own folder to find the policy file', () => {
    expect(read('electron/host-core.ts')).toMatch(/hostStore\(hooks.appDir[,)]/);
    expect(read('electron/main.ts')).toMatch(/appDir: __dirname/);
    expect(read('scripts/dev.ts')).toMatch(/hostStore\(/);
  });
  it('the shell opens one window on its own host', () => {
    const main = read('electron/main.ts');
    expect(read('electron/host-core.ts')).toContain('startHost');
    expect(main).toContain('new BrowserWindow');
    // One window: Settings is a view in it. @req FR:reactor/app/native.menu.settings
    expect(main.match(/new BrowserWindow/g)).toHaveLength(1);
  });
  /** @req FR:reactor/app/native.paths */
  it('builds every shell path with node:path, with no fixed separator and no home shortcut', () => {
    for (const f of ['electron/main.ts', 'electron/chrome.ts', 'electron/release.ts', 'scripts/dev.ts', 'scripts/package.ts']) {
      const src = read(f);
      expect(src, f).not.toMatch(/(?:__dirname|process\.cwd\(\)|homedir\(\))\s*\+\s*['"`]/);
      expect(src, f).not.toMatch(/['"`]~[\\/]/);
      expect(src, f).not.toMatch(/__dirname\s*\}?\s*[\\/]/);
    }
    expect(read('electron/main.ts')).toContain("from 'node:path'");
  });
});
