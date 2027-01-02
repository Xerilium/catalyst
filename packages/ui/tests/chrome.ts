import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** The Chrome for Testing that the browser tests drive: `REACTOR_CHROME`, or the newest one of the Playwright cache. */
export const CHROME = process.env.REACTOR_CHROME ?? [join(homedir(), 'Library/Caches/ms-playwright'), join(homedir(), '.cache/ms-playwright')].flatMap((d) => (existsSync(d) ? [d] : [])).map((d) => {
  const dirs = readdirSync(d).filter((x) => x.startsWith('chromium-')).sort().reverse();
  return dirs.map((x) => join(d, x, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')).find(existsSync);
}).find(Boolean);
