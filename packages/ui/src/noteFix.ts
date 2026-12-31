/** The fix a note of a PR chat offers: a prompt for the agent, or one host action. @req FR:reactor/chat/read.activity.fix */
export type NoteFix = { label: string; /** It changes what blocks the merge, so only the newest merge note may carry it. */ merge?: true; /** A Loop asks what it costs first. */ loop?: true } & ({ prompt: string; post?: never } | { post: string; prompt?: never });

export function noteFix(ev: { text: string; key: string }): NoteFix | undefined {
  const text = ev.text;
  const [repo = '', n = ''] = ev.key.split('#');
  if (/ has no .* label to warn other agents off a PR\./.test(text)) return { label: 'Add label', post: `/api/driver/wip-label/${repo}` };
  const kept = /kept (?:the worktree|the working folder) .*it has (uncommitted changes|commits that are not pushed)/.exec(text);
  if (kept) {
    return kept[1] === 'uncommitted changes'
      ? { label: 'Commit and push', prompt: 'Reactor kept an old working folder of this PR with uncommitted changes. Find it, commit and push what belongs to this PR, and report the rest. Delete nothing.' }
      : { label: 'Push commits', prompt: 'Reactor kept an old working folder of this PR with commits that are not pushed. Find it, push the commits that belong to this PR, and report the rest. Delete nothing.' };
  }
  const why = /^Not merged yet: (.*)$/s.exec(text)?.[1];
  const fix = why ? mergeFix(why, n) : undefined;
  return fix && { ...fix, merge: true };
}

function mergeFix(why: string, n: string): NoteFix | undefined {
  const failed = /^Checks failed: (.*?)\.(?= Still running:|$)/.exec(why)?.[1];
  if (failed) return { label: 'Fix checks', prompt: `Find why these checks of this PR fail and fix them: ${failed}.` };
  if (/^Waiting for checks/.test(why)) return undefined;
  // Open threads and requested changes are one job, and a sweep does it.
  if (/review threads? (is|are) still open|asked for changes/i.test(why)) return { label: 'Sweep', prompt: `/catalyst:pr-sweep ${n} autonomous` };
  if (/clean PR loop/.test(why)) return { label: 'Loop', loop: true, prompt: `/catalyst:pr-loop ${n}` };
  if (/merge conflicts|behind the base branch/i.test(why)) return { label: 'Rebase', prompt: 'Rebase this PR on its base branch and resolve the conflicts.' };
  if (/GitHub is blocking/.test(why)) return { label: 'Find blocker', prompt: 'Find what blocks the merge of this PR, fix what you can, and say what is left.' };
  return undefined;
}

/** A note about the merge step: what it waits on, how it failed, or that it happened. */
const MERGE_NOTE = /^(Not merged yet|Merge\b|Merged\b|Couldn't merge|Tried to merge)/;

/** The row that gets each button: the newest note of a fix, and for the merge only the newest merge note, so old notes stay quiet. */
export function fixRows(events: readonly { id: string; text: string; key: string }[]): Map<string, NoteFix> {
  const newest = new Map<string, [string, NoteFix]>();
  const last = [...events].reverse().find((e) => MERGE_NOTE.test(e.text));
  for (const e of events) { const f = noteFix(e); if (f && (!f.merge || e === last)) newest.set(f.label, [e.id, f]); }
  return new Map(newest.values());
}
