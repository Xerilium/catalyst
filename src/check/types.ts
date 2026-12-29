/** Types for the check rule registry. */

import type { CanonicalEntry } from './canonical';

/** Configured severity for a rule. */
export type Severity = 'error' | 'warning' | 'disable';

/** Kind of document a rule inspects. */
export type DocumentKind = 'spec' | 'rollout' | 'pull-request' | 'code';

/** A document a rule inspects. */
export interface Document {
  /** Repo-relative POSIX path */
  path: string;
  content: string;
  /** Scopes a pull request title may use: feature IDs plus allowed scopes; set on pull request documents so rules stay pure */
  scopes?: string[];
  /** True when the pull request for the current branch is open and not a draft; set on pull request and rollout documents */
  pullRequestReady?: boolean;
  /** Shared components and the patterns that mark an ad-hoc build of each; set on code documents so rules stay pure */
  canonical?: CanonicalEntry[];
  /** Current UTC date, `YYYY-MM-DD`; set on rollout documents so rules stay pure */
  today?: string;
}

/** A violation as a rule reports it, before severity is applied. */
export interface RawFinding {
  /** 1-based line number */
  line: number;
  /** Offending text */
  text: string;
}

/**
 * One rule violation in one document.
 * @req FR:cli-check/$finding
 */
export interface Finding {
  file: string;
  line: number;
  rule: string;
  severity: 'error' | 'warning';
  text: string;
}

/** A check rule. Pure function of document content. */
export interface Rule {
  /**
   * `{namespace}.{rule}` in lowercase kebab-case
   * @req FR:cli-check/registry.id
   */
  id: string;
  description: string;
  /** Kind of document the rule inspects */
  documents: DocumentKind;
  /**
   * Severity when no config entry matches; `warning` when omitted.
   * @req FR:cli-check/registry.default
   */
  defaultSeverity?: 'error' | 'warning';
  /**
   * @req FR:cli-check/registry.pure
   * @req FR:cli-check/registry.output
   */
  check(doc: Document): RawFinding[];
  /**
   * Corrected content for `doc`; unchanged content when nothing needs fixing.
   * @req FR:cli-check/registry.fix
   */
  fix?(doc: Document): string;
}
