import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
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
