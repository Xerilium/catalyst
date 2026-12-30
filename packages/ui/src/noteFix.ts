/** The fix a note of a PR chat offers: a prompt for the agent, or one host action. @req FR:reactor/chat/read.activity.fix */
export type NoteFix = { label: string } & ({ prompt: string; post?: never } | { post: string; prompt?: never });

export function noteFix(ev: { text: string; key: string }): NoteFix | undefined {
  const text = ev.text;
  const [repo = '', n = ''] = ev.key.split('#');
  if (/label failed: .* has no label /.test(text)) return { label: 'Add label', post: `/api/driver/wip-label/${repo}` };
  const kept = /kept the worktree .*it has (uncommitted changes|commits that are not pushed)/.exec(text);
  if (kept) {
    return kept[1] === 'uncommitted changes'
      ? { label: 'Review changes', prompt: 'Reactor kept an old worktree of this PR with uncommitted changes. Find it, commit and push what belongs to this PR, and report the rest. Delete nothing.' }
      : { label: 'Push commits', prompt: 'Reactor kept an old worktree of this PR with commits that are not pushed. Find it, push the commits that belong to this PR, and report the rest. Delete nothing.' };
  }
  const why = /^Merge waits: (.*)$/s.exec(text)?.[1];
  if (!why) return undefined;
  const checks = /failed or running check: (.*)\.$/.exec(why)?.[1];
  if (checks) return /\(failed\)/.test(checks) ? { label: 'Fix checks', prompt: `Find why these checks of this PR fail and fix them: ${checks.replace(/ \(failed\)/g, '')}.` } : undefined;
  if (/unresolved review thread/.test(why)) return { label: 'Resolve threads', prompt: 'Address the open review threads of this PR and resolve them.' };
  if (/requested changes/.test(why)) return { label: 'Address changes', prompt: 'Address the requested changes on this PR.' };
  if (/clean pr-loop/.test(why)) return { label: 'Run PR loop', prompt: `/catalyst:pr-loop ${n}` };
  if (/merge state: (dirty|behind)|conflict/i.test(why)) return { label: 'Rebase', prompt: 'Rebase this PR on its base branch and resolve the conflicts.' };
  if (/merge state: blocked/.test(why)) return { label: 'Find blocker', prompt: 'Find what blocks the merge of this PR, fix what you can, and say what is left.' };
  return undefined;
}

/** The row that gets each button: only the newest note of a fix, so old notes stay quiet. */
export function fixRows(events: readonly { id: string; text: string; key: string }[]): Map<string, NoteFix> {
  const newest = new Map<string, [string, NoteFix]>();
  for (const e of events) { const f = noteFix(e); if (f) newest.set(f.label, [e.id, f]); }
  return new Map(newest.values());
}
