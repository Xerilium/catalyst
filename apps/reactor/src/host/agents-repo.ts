/**
 * The GitHub repo of a local folder, read from the `origin` of its clone. A folder with no clone, or an origin that is not on GitHub, has none.
 * @req FR:reactor/releases/agents.scope
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// @req FR:reactor/releases/agents.scope.auto
export function repoOfClone(cwd: string, read: (file: string) => string = (f) => readFileSync(f, 'utf8')): string | undefined {
  let text: string;
  try { text = read(join(cwd, '.git', 'config')); } catch { return undefined; }
  let inOrigin = false;
  for (const line of text.split(/\r?\n/)) {
    const head = /^\s*\[(.+)\]\s*$/.exec(line);
    if (head) { inOrigin = /^remote\s+"origin"$/.test(head[1]!); continue; }
    const url = inOrigin ? /^\s*url\s*=\s*(.+?)\s*$/.exec(line)?.[1] : undefined;
    const m = url ? /github\.com[:/]+([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(url) : null;
    if (m) return `${m[1]}/${m[2]}`;
  }
  return undefined;
}
