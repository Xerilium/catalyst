import { CAUSES_RECHECK_MS as RECHECK_MS } from '../limits';
export { RECHECK_MS };
/**
 * The registry of systemic causes: one row for each reason that holds every run, not one PR.
 * One row has the pattern that finds it in an error, the sentence the owner reads, how loud it is, and the one fix the page offers.
 * Rows are tried in order; the first match wins. The page, the breaker and the notice all read these rows.
 * @req FR:reactor/sweep-driver/breaker.fatal
 * @req FR:reactor/sweep-driver/status.banner.cause
 */


/** An error that says the network is down. */
export const NETWORK_ERROR = /ENOTFOUND|EAI_AGAIN|ENETUNREACH|getaddrinfo|network is unreachable|could not resolve host|could not be reached|could not reach|fetch failed|ETIMEDOUT|ECONNRESET/i;

/** An error that says the sign-in of GitHub was refused. */
const GITHUB_SIGNIN = /GitHub rejected your sign-in|\bBad credentials\b|authentication failed for 'https:\/\/github\.com/i;

export type CauseCode = 'network' | 'github-limit' | 'disk' | 'signin' | 'not-installed' | 'usage' | 'overloaded' | 'cannot-start';

export interface CauseRow {
  code: CauseCode;
  /** True for an error text of this cause. */
  test: RegExp;
  /** The sentence the owner reads. */
  reason: (error: string) => string;
  /** Reactor retries a limit or an overload by itself, so that is info; a cause only the owner can fix is an error. */
  severity: 'info' | 'error';
  /** The one action that fixes it; none opens the run log. */
  fix?: { label: string; open: string };
}

const min = RECHECK_MS / 60_000;

export const CAUSES: readonly CauseRow[] = [
  // @req FR:reactor/sweep-driver/breaker.fatal.signin
  // The sign-in of GitHub is a sign-in cause too; the sentence names which one. @req FR:reactor/sweep-driver/breaker.fatal.github-signin
  { code: 'signin', test: new RegExp(`not logged in|please run /login|not signed in|invalid api key|authentication_error|${GITHUB_SIGNIN.source}`, 'i'), severity: 'error', reason: (e) => (GITHUB_SIGNIN.test(e) ? 'GitHub sign-in expired. Sign in to GitHub and Reactor tries again.' : 'Claude Code is not signed in. Sign in and Reactor tries again.') },
  { code: 'not-installed', test: /Claude Code is not installed|`claude` command was not found|spawn claude ENOENT/i, severity: 'error', reason: () => 'Claude Code is not installed. Install it and Reactor tries again.', fix: { label: 'Open setup', open: 'auto-setup' } },
  { code: 'cannot-start', test: /no backend could start|could not start the run|did not start|runs cannot start/i, severity: 'error', reason: () => 'Runs cannot start. Open the log to see why.' },
  { code: 'disk', test: /ENOSPC|no space left|disk is full|cannot save its files/i, severity: 'error', reason: (e) => (/ENOSPC|no space left|disk is full/i.test(e) ? 'The disk is full. Free some space and Reactor tries again.' : `${e.replace(/\s+$/, '')} Fix it and Reactor tries again.`), fix: { label: 'Open storage', open: 'storage' } },
  { code: 'github-limit', test: /API rate limit exceeded|secondary rate limit|GitHub quota/i, severity: 'info', reason: () => 'GitHub rate limit reached. Reactor tries again when it resets.' },
  { code: 'network', test: NETWORK_ERROR, severity: 'error', reason: () => 'No network. Reactor tries again when it is back.' },
  {
    // A usage limit is the owner's own quota, and the output may say when it resets; no capacity is Claude's load.
    code: 'usage', test: /usage limit/i, severity: 'info',
    reason: (e) => {
      const at = /resets?\s+(?:at\s+|in\s+)?([^.\n]{1,40})/i.exec(e)?.[1]?.trim();
      return at ? `Your Claude usage limit is reached. It resets ${at}. Reactor tries again every ${min} min.` : `Your Claude usage limit is reached. Reactor tries again every ${min} min.`;
    },
  },
  { code: 'overloaded', test: /overloaded|rate_limit_error|\b529\b|no capacity/i, severity: 'info', reason: () => `Claude cannot take more runs now. Reactor tries again in ${min} min.` },
];

/** The row of the first cause an error names, or undefined for a failure of one PR or one repo. */
export function classify(error: string | undefined): CauseRow | undefined {
  return error ? CAUSES.find((c) => c.test.test(error)) : undefined;
}

/** The kind of a systemic cause, for the page. `other` is a cause the registry has no row for. */
export function causeCode(error: string | undefined): CauseCode | undefined {
  return classify(error)?.code;
}

/** The words of a systemic cause, or undefined for a failure of one PR or one repo. */
export function causeReason(error: string | undefined): string | undefined {
  return error ? classify(error)?.reason(error) : undefined;
}

/** The loudness and the fix of a cause by its code; an unknown code is an error that opens the run log. */
export function causeLook(code: string | undefined): { severity: 'info' | 'error'; fix: { label: string; open: string } } {
  const row = CAUSES.find((c) => c.code === code);
  return { severity: row?.severity ?? 'error', fix: row?.fix ?? { label: 'Open run log', open: 'details' } };
}
