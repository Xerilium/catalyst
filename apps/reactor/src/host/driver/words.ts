/** The words of the chat notes, so each says what happened, as a person would say it. @req FR:reactor/chat/activity.voice */

const list = (s: string) => s.split(/,\s*(?=[^)]*(?:\(|$))/).map((x) => x.trim()).filter(Boolean);
const bare = (names: string[]) => names.map((n) => n.replace(/ \((failed|running|pending)\)$/i, '')).join(', ');

const checks = (all: string): string => {
  const names = list(all);
  const failed = names.filter((n) => /\(failed\)$/i.test(n));
  const rest = names.filter((n) => !/\(failed\)$/i.test(n));
  if (!failed.length) return `Waiting for checks to finish: ${bare(rest)}.`;
  return `Checks failed: ${bare(failed)}.${rest.length ? ` Still running: ${bare(rest)}.` : ''}`;
};

const RULES: [RegExp, (m: RegExpExecArray) => string][] = [
  [/merge state: dirty|^it has a conflict$/i, () => 'It has merge conflicts.'],
  [/merge state: behind|^its branch is behind the base branch$/i, () => 'Its branch is behind the base branch.'],
  [/merge state: blocked|^GitHub blocks the merge/i, () => 'GitHub is blocking it, likely a missing required check or review.'],
  [/merge state: (\w+)/i, (m) => `GitHub isn't ready to merge it (${m[1]}).`],
  [/failed or running check: (.*?)\.?$/i, (m) => checks(m[1]!)],
  [/has 1 unresolved review thread/i, () => '1 review thread is still open.'],
  [/has (\d+) unresolved review threads/i, (m) => `${m[1]} review threads are still open.`],
  [/^it has open review threads$/i, () => 'Review threads are still open.'],
  [/requested changes|^changes are requested$/i, () => 'A reviewer asked for changes.'],
  [/needs more approvals/i, () => 'It needs more approvals.'],
  [/^PR needs a code owner's approval/i, () => "It needs a code owner's approval."],
  [/^PR needs (.+?) approval for (.+?)\.?$/i, (m) => `It needs approval from ${m[1]!.replace(/'s$/, '')} for ${m[2]}.`],
  [/needs a clean pr-loop/i, () => 'It needs a clean PR loop on the latest commit.'],
  [/needs the PR loop run first/i, () => 'It needs a PR loop first.'],
  [/waiting on its author \((.*?)\)/i, (m) => `It's waiting on its author, ${m[1]}.`],
  [/^PR is paused/i, () => "It's paused."],
  [/^PR is blocked/i, () => "It's marked blocked."],
  [/needs manual verification/i, () => 'Someone needs to verify it by hand.'],
  [/still being worked on/i, () => 'Someone is still working on it.'],
  [/still a draft|^it is a draft$/i, () => "It's still a draft."],
  [/review that isn't published|^your review on it is not sent$/i, () => "You haven't sent your review on it."],
  [/doesn't have Autopilot|does not have the .* label|^no Autopilot label$/i, () => "Autopilot isn't turned on for it."],
  [/^PR is stacked\. (.*)$/i, (m) => `It's stacked. ${m[1]}`],
  [/^PR is in the merge queue/i, () => "It's in the merge queue."],
  [/^it is not your PR$/i, () => "It isn't your PR."],
  [/^the queue is paused$/i, () => 'The queue is paused.'],
  [/^a run is working on the PR$/i, () => 'AI is working on it.'],
];

/** Why a merge step did not merge, in plain words. A reason no rule knows stays as it is. */
export function mergeNote(why: string): string {
  for (const [re, say] of RULES) {
    const m = re.exec(why);
    if (m) return say(m);
  }
  return why;
}

/** What a sweep came to. */
export function sweepSaid({ changed, queued, errors }: { changed: number; queued: number; errors?: number }): string {
  const prs = (n: number) => `${n} PR${n === 1 ? '' : 's'}`;
  const did = [changed ? `updated ${prs(changed)}` : '', queued ? `queued ${prs(queued)}` : '', errors ? `couldn't check ${prs(errors)}` : ''].filter(Boolean);
  const all = did.join(', ');
  return all ? `Sweep finished. ${all[0]!.toUpperCase()}${all.slice(1)}.` : 'Sweep finished. Nothing needed doing.';
}

/** Follows a message of the owner to a running agent, so it does not drop its task. The chat hides it. */
export const OWNER_NOTE = '\n\n(From the owner, sent while you work. Do what it asks, then finish your task unless it says to stop.)';

/** Why a message waits for a run that takes none. */
export const heldNote = (action: string, images: boolean): string => (images ? "The AI can't take images while it runs. Your message sends when it finishes." : `The ${action.toLowerCase()} can't take messages. Yours sends as soon as it's done.`);
