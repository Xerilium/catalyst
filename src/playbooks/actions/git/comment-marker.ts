/**
 * The hidden marker on the first line of every comment Catalyst posts, so tools can tell
 * an agent comment from a human one when both come from the same account.
 * The one place that builds and reads it.
 * @module playbooks/actions/git/comment-marker
 */

import { CatalystError } from "@core/errors";

/** The marker's format version */
// @req FR:pull-request-workflow/marker.version
export const MARKER_VERSION = 1;

/** What a marked comment is */
// @req FR:pull-request-workflow/marker.kind
export const MARKER_KINDS = ["review", "reply", "status", "ci", "loop"] as const;
export type MarkerKind = (typeof MARKER_KINDS)[number];

/** How serious a review finding is */
// @req FR:pull-request-workflow/marker.severity
export const MARKER_SEVERITIES = ["blocker", "should-fix", "suggestion"] as const;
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

const MARKER_LINE = /^<!-- catalyst:comment ([^>]*?) -->[ \t]*(?:\r?\n|$)/;

/**
 * Build the marker line for a comment
 * @throws CatalystError when `kind` or `severity` is not an allowed value, or `severity` is set on a kind other than `review`
 */
// @req FR:pull-request-workflow/marker.format
// @req FR:pull-request-workflow/marker.single-source
export function buildCommentMarker(input: MarkerInput): string {
  const kind = input.kind as MarkerKind;
  if (!MARKER_KINDS.includes(kind)) {
    throw new CatalystError(
      `Unknown comment kind "${input.kind}"`,
      "CommentMarkerInvalid",
      `Use one of: ${MARKER_KINDS.join(", ")}`,
    );
  }
  const parts = [`v=${MARKER_VERSION}`, `kind=${kind}`];
  if (input.severity) {
    // @req FR:pull-request-workflow/marker.severity
    if (kind !== "review" || !MARKER_SEVERITIES.includes(input.severity as MarkerSeverity)) {
      throw new CatalystError(
        `Severity "${input.severity}" is not allowed on kind "${kind}"`,
        "CommentMarkerInvalid",
        `Set severity only on kind review, to one of: ${MARKER_SEVERITIES.join(", ")}`,
      );
    }
    parts.push(`severity=${input.severity}`);
  }
  // @req FR:pull-request-workflow/marker.by
  const by = (input.by ?? "").trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "ai";
  parts.push(`by=${by}`);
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
    kind: fields.kind as MarkerKind,
    ...(fields.severity ? { severity: fields.severity as MarkerSeverity } : {}),
    by: fields.by,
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
