/**
 * The Catalyst version a repo has installed, read from the files it keeps. Pure: a caller fetches the text.
 */

/** The files that can name the version, as text. */
export interface VersionFiles { packageJson?: string; packageLock?: string; pnpmLock?: string }
export interface Installed { version: string; source: 'package-lock' | 'pnpm-lock' | 'package' }

const NAME = '@xerilium/catalyst';
const parse = (v: string): number[] | undefined => { const m = /(\d+)\.(\d+)\.(\d+)/.exec(v); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined; };

/** The `major.minor.patch` of a text, or undefined. A pre-release tag is dropped. */
export const cleanVersion = (v: string): string | undefined => parse(v)?.join('.');

/** Negative when `a` is older than `b`, positive when newer, 0 when equal or when either is not a version. */
export function compareVersions(a: string, b: string): number {
  const x = parse(a), y = parse(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return 0;
}

/**
 * The installed version: the lock file first (npm, then pnpm), then the lower bound of the `package.json` range. Undefined when no file names the package.
 * @req FR:reactor/app/host.catalyst.version
 */
export function installedVersion(files: VersionFiles): Installed | undefined {
  if (files.packageLock) {
    try {
      const v = ((JSON.parse(files.packageLock) as { packages?: Record<string, { version?: string }> }).packages?.[`node_modules/${NAME}`])?.version;
      const c = v && cleanVersion(v);
      if (c) return { version: c, source: 'package-lock' };
    } catch { /* an unreadable lock file falls through */ }
  }
  if (files.pnpmLock) {
    const esc = NAME.replace(/[/@]/g, (m) => `\\${m}`);
    const m = new RegExp(`['"]?${esc}['"]?:\\s*\\n\\s+specifier:[^\\n]*\\n\\s+version:\\s*['"]?(\\d+\\.\\d+\\.\\d+)`).exec(files.pnpmLock) ?? new RegExp(`${esc}@(\\d+\\.\\d+\\.\\d+)`).exec(files.pnpmLock);
    if (m?.[1]) return { version: m[1], source: 'pnpm-lock' };
  }
  if (files.packageJson) {
    try {
      const j = JSON.parse(files.packageJson) as Record<string, Record<string, string> | undefined>;
      const range = j.dependencies?.[NAME] ?? j.devDependencies?.[NAME] ?? j.peerDependencies?.[NAME];
      const c = range && cleanVersion(range);
      if (c) return { version: c, source: 'package' };
    } catch { /* an unreadable package.json names nothing */ }
  }
  return undefined;
}

/**
 * True when the installed version is older than the current one. An unknown version is never behind.
 * Only base versions compare: `X.Y.Z-dev` is in progress toward `X.Y.Z`, so it is not older than `X.Y.Z`.
 * @req FR:reactor/board-page/settings.catalyst.dev
 */
export const isBehind = (installed: string | undefined, current: string): boolean => !!installed && compareVersions(installed, current) < 0;
