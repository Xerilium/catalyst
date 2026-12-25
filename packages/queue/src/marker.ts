/**
 * The one parser of who wrote a comment and what kind it is.
 * Line 1 of a Catalyst comment is `<!-- catalyst:comment v=1 kind=Review severity=Blocker by=Claude -->`; the visible prefix on line 2 is the fallback.
 * @req FR:reactor/queue/rows.blockers.marker
 * @req FR:reactor/github-connection/read.marker
 */

export type CommentKind = 'review' | 'reply' | 'status' | 'ci' | 'loop';
export type Severity = 'blocker' | 'should-fix' | 'suggestion';

/** What a comment body says about its writer. */
export interface CommentInfo {
  /** An AI agent wrote it: a marker or the visible prefix says so. */
  isAgent: boolean;
  kind?: CommentKind;
  /** Only on a review finding. */
  severity?: Severity;
  /** The AI platform, as written (`Claude`), or `AI` when unknown. */
  by?: string;
  /** The marker version, when a marker is there. */
  v?: number;
}

const MARKER = /^\s*<!--\s*catalyst:comment\b([^>]*?)-->/i;
const KINDS: Record<string, CommentKind> = { review: 'review', reply: 'reply', status: 'status', ci: 'ci', loop: 'loop' };
const SEVERITIES: Record<string, Severity> = { blocker: 'blocker', shouldfix: 'should-fix', 'should-fix': 'should-fix', suggestion: 'suggestion' };
/** The visible prefix: `⚛️ [Catalyst][Claude] 🚫 **Blocker**`. */
const PREFIX = /^\s*(?:⚛️?|⚛)\s*\[Catalyst\](?:\[([^\]]+)\])?\s*(?:(🚫|⚠️|💡|⛔)\s*)?(?:\*\*([A-Za-z -]+)\*\*)?/u;
const PREFIX_SEVERITY: Record<string, Severity> = { blocker: 'blocker', 'should fix': 'should-fix', 'should-fix': 'should-fix', suggestion: 'suggestion' };

/**
 * Reads a comment body. Never throws: an unknown key is ignored, a newer `v` still yields the known keys, and a body with neither marker nor prefix is not an agent.
 */
export function parseComment(body: string | undefined): CommentInfo {
  const text = body ?? '';
  const m = MARKER.exec(text);
  const out: CommentInfo = { isAgent: false };
  if (m) {
    out.isAgent = true;
    for (const [, k, v] of (m[1] ?? '').matchAll(/([A-Za-z][\w-]*)\s*=\s*([^\s]+)/g)) {
      const key = k!.toLowerCase(); const val = v!.replace(/^["']|["']$/g, '');
      if (key === 'v' && /^\d+$/.test(val)) out.v = Number(val);
      else if (key === 'kind' && KINDS[val.toLowerCase()]) out.kind = KINDS[val.toLowerCase()];
      else if (key === 'severity' && SEVERITIES[val.toLowerCase()]) out.severity = SEVERITIES[val.toLowerCase()];
      else if (key === 'by') out.by = val;
    }
    if (!out.by) out.by = 'AI';
  }
  // The prefix fills what the marker does not say.
  const rest = m ? text.slice(m[0].length) : text;
  const p = PREFIX.exec(rest);
  if (p) {
    out.isAgent = true;
    if (!out.by) out.by = p[1] ?? 'AI';
    const sev = PREFIX_SEVERITY[(p[3] ?? '').trim().toLowerCase()];
    if (!out.severity && sev) out.severity = sev;
    if (!out.kind && sev) out.kind = 'review';
  }
  return out;
}

/** The count line of the open threads by severity: `2 blockers, 5 should fix`. */
export function severityLine(counts: { blocker?: number; 'should-fix'?: number; suggestion?: number }): string {
  const parts: string[] = [];
  if (counts.blocker) parts.push(`${counts.blocker} blocker${counts.blocker === 1 ? '' : 's'}`);
  if (counts['should-fix']) parts.push(`${counts['should-fix']} should fix`);
  if (counts.suggestion) parts.push(`${counts.suggestion} suggestion${counts.suggestion === 1 ? '' : 's'}`);
  return parts.join(', ');
}
