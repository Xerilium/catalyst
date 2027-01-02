import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lockPermissions } from '../electron/pane';
import { allowedPermission } from '../electron/policy';

const ORIGIN = 'http://127.0.0.1:4200';

/** @req FR:reactor/app/host.isolation.permission */
describe('the permissions of the board page', () => {
  it('may write the clipboard, and nothing else', () => {
    expect(allowedPermission('clipboard-sanitized-write', `${ORIGIN}/`, ORIGIN)).toBe(true);
    expect(allowedPermission('clipboard-read', `${ORIGIN}/`, ORIGIN)).toBe(false);
    expect(allowedPermission('media', `${ORIGIN}/`, ORIGIN)).toBe(false);
    expect(allowedPermission('clipboard-sanitized-write', 'https://example.com/', ORIGIN)).toBe(false);
  });
  // `writeText` asks through the request handler, not only the check handler: a deny there fails every Copy button.
  it('answers both handlers of Electron with that one rule', () => {
    const main = readFileSync(join(__dirname, '../electron/main.ts'), 'utf8');
    expect(main).toMatch(/setPermissionRequestHandler\([^\n]*allowedPermission\(/);
    expect(main).toMatch(/setPermissionCheckHandler\([^\n]*allowedPermission\(/);
  });
});

/** @req FR:reactor/app/pane.secure.permissions */
describe('the permissions of the PR pane', () => {
  it('lets github.com write the clipboard for its copy buttons, and nothing else', () => {
    let request: (wc: unknown, p: string, done: (ok: boolean) => void, d: { requestingUrl: string }) => void = () => undefined;
    let check: (wc: unknown, p: string, origin: string) => boolean = () => false;
    lockPermissions({ setPermissionRequestHandler: (f: typeof request) => { request = f; }, setPermissionCheckHandler: (f: typeof check) => { check = f; } } as never);
    const asked = (p: string, url: string) => { let got: boolean | undefined; request(null, p, (ok) => { got = ok; }, { requestingUrl: url }); return [got, check(null, p, url)]; };
    expect(asked('clipboard-sanitized-write', 'https://github.com/acme/app/pull/1')).toEqual([true, true]);
    for (const [p, url] of [['clipboard-read', 'https://github.com/'], ['media', 'https://github.com/'], ['clipboard-sanitized-write', 'https://gist.github.com/'], ['clipboard-sanitized-write', 'http://github.com/'], ['clipboard-sanitized-write', 'https://github.com.evil.test/'], ['clipboard-sanitized-write', '']] as const) expect(asked(p, url), `${p} ${url}`).toEqual([false, false]);
  });
  // The page tool reads in the same session as the pane, so it must not set a rule of its own.
  it('is the one rule of every view of that session', () => {
    for (const f of ['paneview.ts', 'webread.ts']) expect(readFileSync(join(__dirname, '../electron', f), 'utf8'), f).toContain('lockPermissions(');
  });
});
