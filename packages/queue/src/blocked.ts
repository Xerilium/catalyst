/**
 * The PRs that a PR waits on, read from GitHub's own signals: the native "blocked by" list first, then the `Depends on` and `Blocked by` lines of the PR body.
 * Free text is never matched here; the AI pass that runs on a changed report names a PR it waits on.
 * @req FR:reactor/queue/rows.blocked-by
 */

/** A PR that another PR waits on. */
export interface BlockedBy { repo: string; number: number; source: 'github' | 'body' | 'ai' | 'stack' }

const REF = /(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)|https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/(?:pull|issues))?(?:#|\/)(\d+)\b/g;
const LINE = /^\s*(?:[-*]\s*(?:\[[ xX]\]\s*)?)?(?:depends on|blocked by)\s*:?\s*(.+)$/i;

/**
 * The refs on the `Depends on` and `Blocked by` lines of a PR body, in the repo of the PR when a ref names none.
 */
export function bodyBlockers(body: string | undefined, repo: string, self: number): BlockedBy[] {
  const out: BlockedBy[] = [];
  for (const line of (body ?? '').split(/\r?\n/)) {
    const m = LINE.exec(line);
    if (!m) continue;
    for (const r of m[1]!.matchAll(REF)) {
      const rp = (r[1] ?? r[2] ?? repo).toLowerCase();
      const n = Number(r[3]);
      if (n === self && rp === repo.toLowerCase()) continue;
      if (!out.some((x) => x.repo === rp && x.number === n)) out.push({ repo: rp, number: n, source: 'body' });
    }
  }
  return out;
}

/** The mark GitHub links a PR number by. The body line needs it, though the text the owner reads in Reactor never shows it. */
const MARK = '#';

/** A dependency line that lists refs and nothing else. */
const REFS_ONLY = new RegExp(`^(?:${REF.source})(?:\\s*(?:,|&|\\band\\b)\\s*(?:${REF.source}))*\\s*\\.?\\s*$`);

const names = (text: string, repo: string, self: number, n: number): boolean => bodyBlockers(text, repo, self).some((b) => b.number === n && b.repo === repo.toLowerCase());

/**
 * The body with a `Depends on #n` line at its end, in the line style of the body; the same body when it names `n` already.
 * @req FR:reactor/actions/blocks.line
 * @req FR:reactor/actions/blocks.line.safe
 */
export function addDependsOn(body: string, repo: string, self: number, n: number): string {
  if (names(body, repo, self, n)) return body;
  const eol = body.includes('\r\n') ? '\r\n' : '\n';
  const gap = !body || body.endsWith(eol + eol) ? '' : body.endsWith(eol) ? eol : eol + eol;
  return `${body}${gap}Depends on ${MARK}${n}`;
}

/**
 * The body with no dependency line on `n`. No other text changes: a line with other words stays, and the result says it is `locked`.
 * @req FR:reactor/actions/blocks.line.safe
 * @req FR:reactor/actions/blocks.line.text
 */
export function removeDependsOn(body: string, repo: string, self: number, n: number): { body: string; locked: boolean } {
  // The odd parts are the line ends, so each one stays as it was.
  const parts = body.split(/(\r?\n)/);
  let locked = false;
  for (let i = parts.length - 1; i >= 0; i -= 2) {
    const line = parts[i]!;
    const list = LINE.exec(line)?.[1];
    if (list === undefined || !names(line, repo, self, n)) continue;
    if (!REFS_ONLY.test(list)) { locked = true; continue; }
    const refs = [...list.matchAll(REF)].map((r) => r[0]);
    const keep = refs.filter((r) => !names(`Depends on ${r}`, repo, self, n));
    if (keep.length) parts[i] = `${line.slice(0, line.length - list.length)}${keep.join(', ')}`;
    else if (i + 1 < parts.length) parts.splice(i, 2);
    else parts.splice(Math.max(0, i - 1), 2);
  }
  return { body: parts.join(''), locked };
}

/** The PRs from the native list; each entry is an object with a repository and a number, as GitHub sends it. */
export function nativeBlockers(list: unknown): BlockedBy[] {
  if (!Array.isArray(list)) return [];
  const out: BlockedBy[] = [];
  for (const x of list as { number?: number; repository_url?: string; repository?: { full_name?: string } }[]) {
    const repo = x.repository?.full_name ?? /repos\/([^/]+\/[^/]+)$/.exec(x.repository_url ?? '')?.[1];
    if (repo && Number.isInteger(x.number)) out.push({ repo: repo.toLowerCase(), number: x.number!, source: 'github' });
  }
  return out;
}

/**
 * The PRs that the report of a run names on its own line: `REACTOR-BLOCKED-BY: owner/repo#N, #M`. A line of this form is the whole contract; the prose of a report is never read.
 * @req FR:reactor/sweep-driver/depends.ai
 */
export function reportBlockers(report: string | undefined, repo: string, self: number): BlockedBy[] {
  const out: BlockedBy[] = [];
  for (const line of (report ?? '').split(/\r?\n/)) {
    const m = /^\s*REACTOR-BLOCKED-BY:\s*(.+)$/.exec(line);
    if (!m) continue;
    for (const b of bodyBlockers(`Depends on ${m[1]!.replace(/(^|[\s,])(\d+)(?=[\s,]|$)/g, '$1#$2')}`, repo, self)) out.push({ ...b, source: 'ai' });
  }
  return out;
}

/** A branch that many PRs target, so it is the head of a release or sync PR and never of a stack. */
const LONG_LIVED = /^(main|master|dev|develop|trunk|release([/-].*)?)$/i;

type Branched = { repo: string; number: number; baseRef?: string; headRef?: string; fork?: boolean; body?: string };

/**
 * The PR a PR is stacked on: its base branch is the head branch of another open PR of the repo.
 * @req FR:reactor/queue/rows.blocked-by.stack
 */
export function stackBlockers(pr: Branched, open: Branched[]): BlockedBy[] {
  const base = pr.baseRef;
  if (!base || LONG_LIVED.test(base)) return [];
  const repo = pr.repo.toLowerCase();
  return open.filter((o) => !o.fork && o.headRef === base && o.number !== pr.number && o.repo.toLowerCase() === repo).map((o) => ({ repo, number: o.number, source: 'stack' as const }));
}

/**
 * The open PRs that a PR waits on, from its base branch and its body. A ref to a PR that is not in the list is not counted: it can be closed.
 * @req FR:reactor/queue/rows.blocked-by.row
 */
export function openBlockers<T extends Branched>(pr: Branched, open: T[]): T[] {
  const out: T[] = [];
  const named = /depends on|blocked by/i.test(pr.body ?? '') ? bodyBlockers(pr.body, pr.repo, pr.number) : [];
  for (const b of [...stackBlockers(pr, open), ...named]) {
    const f = open.find((o) => o.number === b.number && o.repo.toLowerCase() === b.repo);
    if (f && !out.includes(f)) out.push(f);
  }
  return out;
}
