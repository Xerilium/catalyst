import type { ReadStep } from '@xerilium/catalyst-queue/schema';

/**
 * Every UI word in one locale. Row words (action, reason) come from the queue and its library strings.
 */
export const S = {
  title: 'Pull requests',
  listLabel: 'Do now, in order',
  empty: 'Nothing waits on you.',
  loading: 'Loading pull requests…',
  retry: 'Try again',
  ownOnly: 'Only your own repos are read. To add owners, create .xe/config/reactor.json with {"queue.owners":"org-a,org-b"}.',
  refresh: 'Refresh',
  details: 'Details',
  pendingLive: 'Pending live review:',
  none: 'none',
  updated: 'Updated',
  min: 'min',
} as const;

/** `12 s ago`, `3 min ago`, `2 h ago`. */
export function ageText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  return `${Math.floor(s / 3600)} h ago`;
}

/** The loading line for one read step. */
export function stepText(s: ReadStep): string {
  switch (s.step) {
    case 'signin': return 'Signing in to GitHub…';
    case 'list': return `Listing PRs for ${s.owner} (${s.n} of ${s.of})…`;
    case 'read': return `Reading PR ${s.n} of ${s.of}…`;
    case 'detail': return `Reading comments, files, and checks of ${prs(s.of)}…`;
  }
}

/** `Rate limited. Retry at 14:05.` in local time. */
export const limitText = (iso: string) => { const d = new Date(iso); return `Rate limited. Retry at ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}.`; };

export const prs = (n: number) => `${n} PR${n === 1 ? '' : 's'}`;
export const stalledText = (n: number) => `${prs(n)} stalled with no agent.`;
export const hiddenText = (n: number) => `${prs(n)} not shown.`;
export const unreadText = (n: number) => `${prs(n)} could not be read.`;
