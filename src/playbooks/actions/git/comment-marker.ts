/**
 * The hidden marker on the first line of every comment Catalyst posts, so tools can tell
 * an agent comment from a human one when both come from the same account.
 * The one place that builds and reads it.
 * Key names: a single lowercase word (`v`, `kind`, `severity`, `by`); any future multi-word key is camelCase.
 * Enumerated values are PascalCase like Catalyst error codes, with acronyms uppercase (`ShouldFix`, `CI`, `AI`).
 * Readers match values case-insensitively and accept `should-fix`, so earlier drafts still parse.
 * @module playbooks/actions/git/comment-marker
 */

import { CatalystError } from "@core/errors";

// @req FR:pull-request-workflow/marker.naming
/** The marker's format version */
// @req FR:pull-request-workflow/marker.version
export const MARKER_VERSION = 1;

/** What a marked comment is */
// @req FR:pull-request-workflow/marker.kind
export const MARKER_KINDS = ["Review", "Reply", "Status", "CI", "Loop"] as const;
export type MarkerKind = (typeof MARKER_KINDS)[number];

/** How serious a review finding is */
// @req FR:pull-request-workflow/marker.severity
export const MARKER_SEVERITIES = ["Blocker", "ShouldFix", "Suggestion"] as const;
export type MarkerSeverity = (typeof MARKER_SEVERITIES)[number];

/** A marker's fields */
export interface CommentMarker {
  v: number;
  kind: MarkerKind;
  severity?: MarkerSeverity;
  by: string;
}

/** What a caller gives to build a marker */
export interface MarkerInput {
  kind: string;
  severity?: string;
  /** The `ai-platform` that posts; `ai` when unknown */
  by?: string;
}

/** Match a value to its canonical form, ignoring case and `-`, so `should-fix` reads as `ShouldFix` */
const canonical = <T extends string>(values: readonly T[], value: string | undefined): T | undefined => {
  const key = (value ?? "").toLowerCase().replace(/-/g, "");
  return values.find((v) => v.toLowerCase() === key);
};

/** An AI platform name in PascalCase (`claude` → `Claude`), or `AI` when unknown */
// @req FR:pull-request-workflow/marker.by
const platformName = (value: string | undefined): string => {
  const name = (value ?? "")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join("");
  return !name || name.toLowerCase() === "ai" ? "AI" : name;
};

const MARKER_LINE = /^<!-- catalyst:comment ([^>]*?) -->[ \t]*(?:\r?\n|$)/;

/**
 * Build the marker line for a comment
 * @throws CatalystError when `kind` or `severity` is not an allowed value, or `severity` is set on a kind other than `review`
 */
// @req FR:pull-request-workflow/marker.format
// @req FR:pull-request-workflow/marker.single-source
export function buildCommentMarker(input: MarkerInput): string {
  const kind = canonical(MARKER_KINDS, input.kind) as MarkerKind;
  if (!kind) {
    throw new CatalystError(
      `Unknown comment kind "${input.kind}"`,
      "CommentMarkerInvalid",
      `Use one of: ${MARKER_KINDS.join(", ")}`,
    );
  }
  const parts = [`v=${MARKER_VERSION}`, `kind=${kind}`];
  if (input.severity) {
    // @req FR:pull-request-workflow/marker.severity
    const severity = canonical(MARKER_SEVERITIES, input.severity);
    if (kind !== "Review" || !severity) {
      throw new CatalystError(
        `Severity "${input.severity}" is not allowed on kind "${kind}"`,
        "CommentMarkerInvalid",
        `Set severity only on kind Review, to one of: ${MARKER_SEVERITIES.join(", ")}`,
      );
    }
    parts.push(`severity=${severity}`);
  }
  // @req FR:pull-request-workflow/marker.by
  parts.push(`by=${platformName(input.by)}`);
  return `<!-- catalyst:comment ${parts.join(" ")} -->`;
}

/** The marker on a comment body's first line, or undefined when it has none */
// @req FR:pull-request-workflow/marker.parse
export function parseCommentMarker(body: string): CommentMarker | undefined {
  const m = MARKER_LINE.exec(body.replace(/^\uFEFF/, ""));
  if (!m) {
    return undefined;
  }
  const fields = Object.fromEntries(
    m[1].split(/\s+/).map((p) => p.split("=", 2) as [string, string]).filter(([k, v]) => k && v),
  );
  const v = Number(fields.v);
  // Unknown fields are ignored, so a newer marker still reads
  if (!Number.isInteger(v) || !fields.kind || !fields.by) {
    return undefined;
  }
  return {
    v,
    kind: canonical(MARKER_KINDS, fields.kind) ?? (fields.kind as MarkerKind),
    ...(fields.severity ? { severity: canonical(MARKER_SEVERITIES, fields.severity) ?? (fields.severity as MarkerSeverity) } : {}),
    by: platformName(fields.by),
  };
}

/** The comment body without its marker line, so a rule can match the visible prefix as it did before markers */
// @req FR:pull-request-workflow/marker.legacy
export function stripCommentMarker(body: string): string {
  return body.replace(/^\uFEFF/, "").replace(MARKER_LINE, "");
}

/** Put a marker on the first line of a body, replacing one it already has */
// @req FR:pull-request-workflow/marker.single-source
export function withCommentMarker(body: string, input: MarkerInput): string {
  return `${buildCommentMarker(input)}\n${stripCommentMarker(body)}`;
}
