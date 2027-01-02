/**
 * Follow-ups: separate work that a PR session finds or the owner names. Pure: parsing, ids, the allow-list, and the auto-start rule.
 * @req FR:reactor/followups/report
 * @req FR:reactor/followups/policy
 * @req FR:reactor/followups/track.id
 */

/** The kinds of a follow-up. @req FR:reactor/followups/report.line */
export const FOLLOWUP_KINDS = ['pr', 'issue', 'catalyst-fix'] as const;
export type FollowupKind = (typeof FOLLOWUP_KINDS)[number];
/** @req FR:reactor/followups/list.states */
export const FOLLOWUP_STATES = ['waiting', 'not-allowed', 'already-open', 'queued', 'running', 'done', 'failed', 'dismissed'] as const;
export type FollowupState = (typeof FOLLOWUP_STATES)[number];

/** One source of a follow-up: the PR (`owner/repo#n`) and who found it. */
export interface FollowupSource { pr: string; origin: 'report' | 'owner' }

/** @req FR:reactor/followups/$followup */
export interface Followup {
  id: string;
  repo: string;
  kind: FollowupKind;
  title: string;
  brief: string;
  sources: FollowupSource[];
  state: FollowupState;
  reason?: string;
  run?: string;
  url?: string;
  /** When the follow-up was found, ISO. */
  at: string;
  /** When Reactor started it by itself, ISO; the rate of auto-start reads it. @req FR:reactor/followups/policy.rate */
  autoAt?: string;
  /** True once a notice named it. @req FR:reactor/followups/list.notice */
  noticed?: boolean;
  /** True when a follow-up session reported it: it never starts by itself. @req FR:reactor/followups/start.session.nospawn */
  nospawn?: boolean;
}

/** The setting that turns auto-start on. @req FR:reactor/followups/policy.setting */
export const FOLLOWUPS_AUTO = 'queue.followups.auto';
export type FollowupsAuto = 'off' | 'safe';
export const followupsAuto = (values: Record<string, string | undefined>): FollowupsAuto => ((values[FOLLOWUPS_AUTO] ?? '').trim().toLowerCase() === 'safe' ? 'safe' : 'off');

/** The title with no case and one space between words, for the id and the match. */
export const normTitle = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** A stable id from the repo, the kind, and the normalized title: 12 hex digits of a 48-bit hash. @req FR:reactor/followups/track.id */
export function followupId(repo: string, kind: string, title: string): string {
  const s = `${repo.toLowerCase()}|${kind}|${normTitle(title)}`;
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b + c + (b >>> 13), 0x85ebca6b) >>> 0;
  }
  return `${a.toString(16).padStart(8, '0')}${(b & 0xffff).toString(16).padStart(4, '0')}`;
}

/** The tracking line a session puts in the body of what it creates. @req FR:reactor/followups/track.marker */
export const followupMarker = (id: string): string => `<!-- reactor-followup:${id} -->`;

export interface ParsedFollowup { repo: string; kind: FollowupKind; title: string; brief: string }
export interface ParsedFollowups { items: ParsedFollowup[]; bad: string[] }

const REPO = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const LINE = /^[\s>*\-`]*REACTOR-FOLLOWUP:\s*(.*?)[\s`]*$/;

/**
 * Reads each `REACTOR-FOLLOWUP: {json}` line of a report. A line with no repo, a kind outside the three, or no title is dropped with its reason.
 * @req FR:reactor/followups/report.parse
 * @req FR:reactor/followups/report.parse.bad
 */
export function parseFollowupLines(report: string | undefined, ctx: { repo?: string } = {}): ParsedFollowups {
  const out: ParsedFollowups = { items: [], bad: [] };
  for (const raw of (report ?? '').split(/\r?\n/)) {
    const m = LINE.exec(raw);
    if (!m) continue;
    // One line of plain text is a task in the repo of the PR. @req FR:reactor/followups/report.parse
    if (m[1] && !m[1].startsWith('{') && ctx.repo && REPO.test(ctx.repo)) { const t = m[1].replace(/\s+/g, ' ').trim(); out.items.push({ repo: ctx.repo, kind: 'issue', title: t.slice(0, 200), brief: t.slice(0, 4000) }); continue; }
    let j: unknown;
    try { j = JSON.parse(m[1]!); } catch { out.bad.push('The line is not valid JSON.'); continue; }
    if (!j || typeof j !== 'object' || Array.isArray(j)) { out.bad.push('The line is not valid JSON.'); continue; }
    const o = j as Record<string, unknown>;
    const repo = typeof o.repo === 'string' ? o.repo.trim() : '';
    if (!REPO.test(repo)) { out.bad.push('The line has no repo.'); continue; }
    const kind = typeof o.kind === 'string' ? o.kind.trim() : '';
    if (!(FOLLOWUP_KINDS as readonly string[]).includes(kind)) { out.bad.push('The kind is not pr, issue, or catalyst-fix.'); continue; }
    const title = typeof o.title === 'string' ? o.title.replace(/\s+/g, ' ').trim() : '';
    if (!title) { out.bad.push('The line has no title.'); continue; }
    out.items.push({ repo, kind: kind as FollowupKind, title: title.slice(0, 200), brief: (typeof o.brief === 'string' ? o.brief.trim() : '').slice(0, 4000) });
  }
  return out;
}

const lc = (s: string | undefined) => (s ?? '').toLowerCase();
export interface AllowCtx { /** The repo of the source PR. */ source?: string; /** The known repos of Reactor. */ known: readonly string[]; /** The Catalyst repo, when known. */ catalyst?: string }

/**
 * A repo is allowed when it is the repo of the PR, a known repo of Reactor, or the Catalyst repo.
 * @req FR:reactor/followups/report.allow
 * @req NFR:reactor/followups/safe
 */
export function repoAllowed(repo: string, c: AllowCtx): boolean {
  const r = lc(repo);
  return REPO.test(repo) && (r === lc(c.source) || c.known.some((k) => lc(k) === r) || (!!c.catalyst && r === lc(c.catalyst)));
}

/** The repo of a PR key. */
export const repoOf = (pr: string): string => (pr.includes('#') ? pr.slice(0, pr.indexOf('#')) : pr);

/** The words of a brief, for the same-cause match. */
const words = (s: string): Set<string> => new Set(s.toLowerCase().match(/[a-z0-9][a-z0-9_.-]{2,}/g) ?? []);
/**
 * Two briefs name the same cause when they share at least 80 percent of their words, and each has at least 6.
 * @req FR:reactor/followups/report.dedupe.cause
 */
export function sameCause(a: string, b: string): boolean {
  const x = words(a), y = words(b);
  if (x.size < 6 || y.size < 6) return false;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / (x.size + y.size - both) >= 0.8;
}

/**
 * Whether Reactor may start the follow-up by itself: the repo of the source PR, kind `pr`, not the Catalyst repo, and not held or reported by a follow-up session.
 * @req FR:reactor/followups/policy.auto
 * @req FR:reactor/followups/policy.never
 */
export function autoSafe(f: Pick<Followup, 'repo' | 'kind' | 'state' | 'nospawn'>, source: string | undefined, catalyst: string | undefined): boolean {
  return f.state === 'waiting' && !f.nospawn && f.kind === 'pr' && !!source && lc(f.repo) === lc(source) && lc(f.repo) !== lc(catalyst);
}

/** A brief names source files: an installed copy under node_modules is named by its package and path. @req FR:reactor/followups/report.line.source */
export const sourcePaths = (s: string): string => s.replace(/(?:\.\/)?node_modules\/((?:@[\w.-]+\/)?[\w.-]+)\//g, 'the source of $1: ');

/**
 * Why a task is no suggestion for the owner: a fault of Catalyst or Reactor, or a branch of Reactor that Reactor cleans itself.
 * @req FR:reactor/followups/list.owner
 */
export function notTheOwners(f: Pick<Followup, 'repo' | 'kind' | 'title' | 'brief'>, source: string | undefined, catalyst: string | undefined): string | undefined {
  const text = `${f.title} ${f.brief}`;
  if (/\breactor\/(run|kept)-/i.test(text)) return 'Reactor made that branch and cleans it up itself';
  if (f.kind === 'catalyst-fix' || (!!catalyst && lc(f.repo) === lc(catalyst) && !!source && lc(source) !== lc(catalyst)) || /REACTOR-[A-Z]+|\bReactor (failed|refused|blocked|could not|cannot|did not|stopped)/.test(text)) return 'A fault of Catalyst or Reactor is not yours to handle';
  return undefined;
}

/** True when two titles share most of their words. @req FR:reactor/followups/report.dedupe.fixed */
export function sameWork(a: string, b: string): boolean {
  const x = words(a), y = words(b);
  if (x.size < 2 || y.size < 2) return false;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / Math.min(x.size, y.size) >= 0.75 && both >= 2;
}

/** The most follow-ups Reactor starts by itself in one hour. @req FR:reactor/followups/policy.rate */
export const AUTO_PER_HOUR = 3;

/** The instruction every review, update, and resolve prompt carries. @req FR:reactor/followups/report.line @req FR:reactor/followups/report.line.brief */
export const FOLLOWUP_PROMPT = 'When you find separate work that belongs in its own PR or issue, do not leave it in a PR comment. End your report with one line for each item: `REACTOR-FOLLOWUP: {"repo":"owner/repo","kind":"pr|issue|catalyst-fix","title":"<short title>","brief":"<what a fresh session needs to act on it, with no other context>"}`. Use kind catalyst-fix only for a fault in Catalyst itself. Name source files in the brief, never files under node_modules. Reactor lists these for the owner; never start the work yourself.';
