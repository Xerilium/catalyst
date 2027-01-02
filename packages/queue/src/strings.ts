/**
 * Row words in one locale. Every reader prints these as is, so a row reads the same in the terminal, the app, and an agent report.
 */
import type { Action } from './schema';

export const ACTION_WORD: Record<Action, string> = {
  autopilot: 'Turn on Autopilot', publish: 'Publish review', approve: 'Approve', signoff: 'Confirm', decide: 'Decide', validate: 'Live test', review: 'Review', sweep: 'Sweep', wait: 'Wait',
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
export function reasonOf(action: Action, blocker: string, ctx: { ci: string; unresolved: number; reviewComments: number; /** False when no AI review covers the head: the reason never calls the PR reviewed. */ reviewed?: boolean; /** The owner approved an older commit. */ again?: boolean; /** What else blocks an Autopilot PR when no thread does: a failing check or a merge conflict. @req FR:reactor/queue/rows.autopilot.blockers */ other?: string }): string {
  switch (action) {
    // The reason reads the open threads, never claims a PR clean while some block it. @req FR:reactor/queue/rows.blockers.answered
    case 'autopilot': if (!ctx.unresolved && ctx.other) return ctx.other; return ctx.unresolved ? `${ctx.unresolved} open thread${ctx.unresolved === 1 ? '' : 's'} block the merge.` : ctx.reviewed === false ? 'No open threads.' : 'AI review clean. No open threads.';
    // An approval of an older commit no longer covers the head, and the row says so. @req FR:reactor/queue/list.reason.approve-again
    case 'approve': if (ctx.again) return 'New commits since your approval.'; return ctx.ci === 'passing' ? 'AI review clean. CI passing.' : 'AI review clean. No CI.';
    case 'publish': return `Draft review has ${ctx.reviewComments} comment${ctx.reviewComments === 1 ? '' : 's'}.`;
    case 'signoff': return cap(words(plainWords(blocker.replace(/^Sign-off:\s*/i, '')) || 'Sign-off thread waits on you.', 9));
    case 'validate': return 'Live test needed.';
    default: return cap(words(plainWords(blocker) || 'Your decision is due.', 9));
  }
}

/**
 * Why a PR ranks where it does, such as `v16 · unblocks 4`.
 * @req FR:reactor/queue/list.rank.row
 */
export function rankWords(r: { milestone?: string; importance?: 'blocker' | 'priority' | 'stretch'; unblocks: number; fix: number; held: number; minutes?: number }): string {
  const parts = [...(r.milestone ? [r.milestone] : []), ...(r.importance ? [r.importance] : []), ...(r.unblocks ? [`unblocks ${r.unblocks}`] : [])];
  // One part alone says too little, so the next thing that sets the place goes with it.
  if (parts.length < 2) parts.push(r.fix ? `${r.fix} to fix` : r.held ? 'waits on others' : r.minutes ? `${r.minutes} min` : 'ready');
  return parts.join(' · ');
}
