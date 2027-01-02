import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { linkOpen, wantsBrowser } from '../src/links';

const ev = (over: Record<string, unknown> = {}) => ({ preventDefault: vi.fn(), metaKey: false, ctrlKey: false, shiftKey: false, button: 0, ...over }) as never;

describe('links', () => {
  /** @req FR:reactor/board-page/link.external */
  it('opens in Reactor on a plain click, and in the default browser on Shift, Ctrl, Cmd, or middle click', () => {
    const open = vi.fn();
    const l = linkOpen('https://x/pr/1', open);
    l.onClick(ev());
    expect(open).toHaveBeenLastCalledWith('https://x/pr/1');
    for (const k of ['shiftKey', 'ctrlKey', 'metaKey']) { l.onClick(ev({ [k]: true })); expect(open).toHaveBeenLastCalledWith('https://x/pr/1', { external: true }); }
    l.onAuxClick(ev({ button: 1 }));
    expect(open).toHaveBeenLastCalledWith('https://x/pr/1', { external: true });
    expect(wantsBrowser({ shiftKey: true })).toBe(true);
    expect(wantsBrowser({})).toBe(false);
  });
  /** @req FR:reactor/board-page/link.external */
  it('keeps the options of a plain click only', () => {
    const open = vi.fn();
    const l = linkOpen('u', open, { plain: true });
    l.onClick(ev());
    expect(open).toHaveBeenLastCalledWith('u', { plain: true });
    l.onClick(ev({ shiftKey: true }));
    expect(open).toHaveBeenLastCalledWith('u', { external: true });
  });
  /** @req FR:reactor/board-page/link.external */
  it('has no link in the page code that skips the shared helper', () => {
    const dir = join(__dirname, '..', 'src');
    const bad: string[] = [];
    for (const f of readdirSync(dir).filter((n) => /\.tsx$/.test(n))) {
      readFileSync(join(dir, f), 'utf8').split('\n').forEach((line, i) => {
        if (/<(?:Link|a)\s[^>]*href=/.test(line) && !/linkOpen\(|outside\(|\bgo\(/.test(line)) bad.push(`${f}:${i + 1}`);
      });
    }
    expect(bad).toEqual([]);
  });
});

describe('server links', () => {
  /** @req FR:reactor/board-page/link.external */
  it('keeps the PR beside a local server address when the click asks for the browser, so the host accepts it', () => {
    const open = vi.fn();
    const h = linkOpen('http://localhost:3000', open, { server: 'https://github.com/a/b/pull/1' });
    h.onClick({ preventDefault: () => undefined, shiftKey: true } as never);
    expect(open).toHaveBeenCalledWith('http://localhost:3000', { server: 'https://github.com/a/b/pull/1', external: true });
  });
});
