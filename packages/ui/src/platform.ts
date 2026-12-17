/**
 * The platform the shell runs on, and the words for its modifier key.
 */
export type Platform = 'darwin' | 'win32' | 'linux';

/** The platform from the browser, for a page that runs without the shell. */
export function detectPlatform(nav: Pick<Navigator, 'userAgent'> | undefined = typeof navigator === 'undefined' ? undefined : navigator): Platform {
  const ua = nav?.userAgent ?? '';
  return /Mac|iPhone|iPad/.test(ua) ? 'darwin' : /Windows/.test(ua) ? 'win32' : 'linux';
}

/**
 * `Cmd` on macOS and `Ctrl` on every other platform.
 * @req FR:reactor/app/native.keys
 */
export const modName = (p: Platform): string => (p === 'darwin' ? 'Cmd' : 'Ctrl');

/** A shortcut as the platform writes it: `Cmd+,` or `Ctrl+,`. @req FR:reactor/app/native.keys */
export const shortcut = (p: Platform, key: string): string => `${modName(p)}+${key}`;
