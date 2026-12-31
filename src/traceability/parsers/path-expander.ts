/**
 * Expands path patterns (mixing directory prefixes and glob patterns) into
 * concrete directory paths usable as scan roots.
 */

import { glob } from 'glob';
import { DEFAULT_SCAN_EXCLUDE } from '../config/traceability-config.js';

/**
 * Options for {@link expandPathPatterns}.
 */
export interface ExpandPathOptions {
  /** Glob patterns to skip; matches inside these never become scan roots. */
  exclude?: string[];
}

/**
 * Resolve a list of path patterns to concrete paths, relative to `cwd`.
 *
 * Entries containing `*` or `?` are expanded via `glob`. Other entries pass
 * through unchanged. Results are deduplicated while preserving first-seen order.
 *
 * @req FR:req-traceability/scan.code
 * @req FR:req-traceability/scan.tests
 * @req FR:req-traceability/scan.exclude
 */
export async function expandPathPatterns(
  patterns: string[],
  cwd: string = process.cwd(),
  options: ExpandPathOptions = {}
): Promise<string[]> {
  // Glob skips a whole folder only for a pattern that ends in `/**`.
  const ignore = [...(options.exclude ?? DEFAULT_SCAN_EXCLUDE)];
  const seen = new Set<string>();
  const result: string[] = [];

  for (const pattern of patterns) {
    if (pattern.includes('*') || pattern.includes('?')) {
      const matches = await glob(pattern, { cwd, ignore, posix: true });
      for (const match of matches) {
        if (!seen.has(match)) {
          seen.add(match);
          result.push(match);
        }
      }
    } else {
      if (!seen.has(pattern)) {
        seen.add(pattern);
        result.push(pattern);
      }
    }
  }

  return result;
}
