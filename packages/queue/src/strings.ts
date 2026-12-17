/**
 * Row words in one locale. Every reader prints these as is, so a row reads the same in the terminal, the app, and an agent report.
 */
import type { Action } from './schema';

export const ACTION_WORD: Record<Action, string> = {
  autopilot: 'Enable Autopilot', publish: 'Publish review', approve: 'Approve', signoff: 'Sign off', decide: 'Decide', validate: 'Validate', review: 'Review', sweep: 'Sweep', wait: 'Wait',
};

/** Ask text in our words: never hold, escalate, or blocked. */
export const plainWords = (t: string) => t.replace(/\bheld thread\b/gi, 'sign-off thread').replace(/\bheld\b/gi, 'waiting for sign-off').replace(/\bon hold\b/gi, 'waiting for sign-off').replace(/\bhold\b/gi, 'sign-off')
  .replace(/\bescalat(?:ed|es|ion|ions|e)\b/gi, 'ask').replace(/\bblocked\b/gi, 'stuck').replace(/\bblocker\b/gi, 'ask').replace(/\bunblock\b/gi, 'clear');

/** At most `n` words; a longer text ends in an ellipsis. */
export const words = (t: string, n: number): string => {
  const w = t.trim().split(/\s+/).filter(Boolean);
  return w.length <= n ? w.join(' ') : `${w.slice(0, n).join(' ').replace(/[.,;:]+$/, '')}…`;
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Fewer than 10 words. Names the ask, not the label.
 * @req FR:reactor/queue/list.reason
 * @req FR:reactor/queue/list.reason.words
 */
export function reasonOf(action: Action, blocker: string, ctx: { ci: string; unresolved: number; reviewComments: number }): string {
  switch (action) {
    case 'autopilot': return 'Agent review clean. No open threads.';
    case 'approve': return ctx.ci === 'passing' ? 'Agent review clean. CI passing.' : 'Agent review clean. No CI.';
    case 'publish': return `Pending review has ${ctx.reviewComments} comment${ctx.reviewComments === 1 ? '' : 's'}.`;
    case 'signoff': return cap(words(plainWords(blocker.replace(/^Sign-off:\s*/i, '')) || 'Sign-off thread waits on you.', 9));
    case 'validate': return 'Live check needed.';
    default: return cap(words(plainWords(blocker) || 'Your decision is due.', 9));
  }
}
