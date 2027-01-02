/**
 * Feedback: one issue in the Catalyst repo, made with the owner's own GitHub sign-in.
 * @req FR:reactor/app/host.feedback
 */
import { execTool } from './proc';
import { TOOL_LONG_MS } from './limits';

export const FEEDBACK_REPO = 'Xerilium/catalyst';
export type Feedback = (i: { title: string; body: string }) => Promise<{ number: number; url: string }>;
type Exec = (cmd: string, args: string[]) => Promise<{ code: number; out: string; err: string }>;

/** The plain reason a `gh issue create` failed, from its error output. */
const reason = (err: string): string => {
  if (/not logged in|gh auth login|authentication/i.test(err)) return 'GitHub is not signed in. Sign in with the GitHub CLI and try again.';
  if (/could not resolve|network|timed out|ENOTFOUND/i.test(err)) return 'Reactor could not reach GitHub. Check the network and try again.';
  if (/not found|404|permission|403/i.test(err)) return `You cannot create issues in ${FEEDBACK_REPO} with this GitHub sign-in.`;
  const line = err.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !/^usage/i.test(l));
  return line ? `GitHub refused the issue: ${line.slice(0, 160)}` : 'GitHub did not create the issue.';
};

export function createFeedback(exec: Exec = (c, a) => execTool(c, a, { timeout: TOOL_LONG_MS })): Feedback {
  return async ({ title, body }) => {
    const t = title.trim();
    if (!t) throw new Error('Write a title for the issue.');
    const r = await exec('gh', ['issue', 'create', '-R', FEEDBACK_REPO, '--title', t, '--body', body]).catch((e: unknown) => ({ code: 1, out: '', err: e instanceof Error ? e.message : String(e) }));
    if (r.code !== 0) throw new Error(reason(r.err || r.out));
    const url = /https:\/\/github\.com\/[^\s]+\/issues\/(\d+)/.exec(r.out);
    if (!url) throw new Error('GitHub did not say where it made the issue.');
    return { number: Number(url[1]), url: url[0] };
  };
}
