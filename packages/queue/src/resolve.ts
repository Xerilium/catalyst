/**
 * Which review threads of the owner's PR an agent has answered, so the host may resolve them.
 * @req FR:reactor/sweep-driver/resolve.threads
 */
import { parseComment } from './marker';
import type { PrThread, QueueFacts } from './schema';

const SHA = /\b[0-9a-f]{7,40}\b/;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** A thread an agent started and answered, with the commit the answer names, if any. */
export interface Answered { thread: PrThread; nodeId: string; sha?: string }

/**
 * The threads to resolve: started by an agent, last comment an agent reply (kind Reply, or a reply that names a commit), and either outdated or naming a commit the caller proves is in the head history.
 * A thread that another person started is never in the list.
 */
export function answeredThreads(pr: Pick<QueueFacts, 'threads'>, user: string): Answered[] {
  const out: Answered[] = [];
  for (const t of pr.threads ?? []) {
    if (t.resolved || !t.nodeId || !t.comments?.length) continue;
    const first = t.comments[0]!;
    const last = t.comments[t.comments.length - 1]!;
    if (t.comments.length < 2 || !parseComment(first.body).isAgent) continue;
    const info = parseComment(last.body);
    const sha = SHA.exec(last.body)?.[0];
    const reply = (info.isAgent && info.kind === 'reply') || (!!sha && (info.isAgent || same(last.author, user)));
    if (!reply) continue;
    // Anyone else who wrote in the thread makes it theirs.
    if (t.comments.some((c) => !same(c.author, first.author) && !same(c.author, user) && !parseComment(c.body).isAgent)) continue;
    if (!t.outdated && !sha) continue;
    out.push({ thread: t, nodeId: t.nodeId, ...(sha ? { sha } : {}) });
  }
  return out;
}
