/**
 * The `CLAUDE.md` files in the folders above the owner's own clone of a repo. The owner's sessions in that clone read them;
 * a run of Reactor works in its own folder, so it does not. The text goes to the system prompt only: never to a log or a repo.
 * @req FR:reactor/sweep-driver/run.prompt.instructions.above
 */
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { findClone } from './commands';

/** The most characters taken, so the command line of a run stays inside the limit of Windows. */
export const MAX_INSTRUCTIONS = 16_000;

const within = (path: string, root: string): boolean => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);
const real = (p: string): string | undefined => { try { return realpathSync(p); } catch { return undefined; } };

export function ownerInstructions(repo: string, { checkouts, home, cwd }: { checkouts: string; home: string; cwd?: string }): string | undefined {
  const clone = real(findClone(repo, { checkouts, home }) ?? '');
  const top = real(home);
  if (!clone || !top || !within(dirname(clone), top)) return undefined;
  const session = cwd ? real(cwd) : undefined;
  const found: string[] = [];
  let left = MAX_INSTRUCTIONS;
  // The nearest folder is read first, so it is the one that keeps its place when the text is too long.
  for (let dir = dirname(clone); within(dir, top); dir = dirname(dir)) {
    // The session reads this one itself when it works below the folder.
    if (!session || !within(session, dir)) {
      const file = real(join(dir, 'CLAUDE.md'));
      // A link that leaves the home folder is not followed.
      if (file && within(file, top)) {
        try {
          if (statSync(file).isFile() && statSync(file).size <= MAX_INSTRUCTIONS * 4) {
            const text = readFileSync(file, 'utf8').trim();
            if (text && text.length <= left) { found.unshift(text); left -= text.length; }
          }
        } catch { /* a file that cannot be read gives nothing */ }
      }
    }
    if (dir === top) break;
  }
  if (!found.length) return undefined;
  return `The owner keeps these instructions in folders above their own clone of ${repo}. Follow them; where they differ from the CLAUDE.md of the repo, the repo wins. Do not copy this text into a commit, a PR, or a comment.\n\n${found.join('\n\n')}`;
}
