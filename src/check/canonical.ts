/**
 * Canonical component entries from `.xe/config/catalyst.json`, key `check.canonical`.
 * @req FR:cli-check/ui.canonical.input
 */

import { CatalystError } from '../core/errors';

/** One shared component and the pattern that marks an ad-hoc build of it. */
export interface CanonicalEntry {
  /** Regular expression, tested against each line */
  pattern: string;
  /** Shared component to use instead */
  use: string;
  /** Path globs of the files that may hold the pattern, such as the shared component itself */
  allow: string[];
}

/**
 * Validate `check.canonical` and return its entries.
 * @req FR:cli-check/ui.canonical.invalid
 */
export function loadCanonical(config: Record<string, unknown>): CanonicalEntry[] {
  const invalid = (entry: string, why: string): CatalystError =>
    new CatalystError(
      `Invalid check.canonical entry "${entry}": ${why}`,
      'InvalidInput',
      'In .xe/config/catalyst.json, map each pattern to a component name or to {"use": "Name", "allow": ["path/glob"]}.'
    );
  return Object.entries(config).map(([pattern, value]) => {
    try {
      new RegExp(pattern);
    } catch {
      throw invalid(pattern, 'the pattern is not a valid regular expression');
    }
    if (typeof value === 'string' && value) {return { pattern, use: value, allow: [] };}
    const o = value as { use?: unknown; allow?: unknown } | null;
    const allow = o && typeof o === 'object' ? o.allow ?? [] : undefined;
    if (!o || typeof o !== 'object' || typeof o.use !== 'string' || !o.use) {throw invalid(pattern, 'the value needs a component name');}
    if (!Array.isArray(allow) || allow.some((a) => typeof a !== 'string')) {throw invalid(pattern, '"allow" must be a list of path globs');}
    return { pattern, use: o.use, allow: allow as string[] };
  });
}
