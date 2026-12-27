import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { prRef } from '@xerilium/catalyst-queue/prRef';

const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? (n === 'node_modules' ? [] : walk(p)) : /\.tsx?$/.test(n) ? [p] : []; });
/** A hash that starts a PR number in text: after a space, a bracket, or a quote, never inside a key such as `owner/repo#12`. */
const BAD = /(?:^|[\s(\[`'"])#(?:\$\{|\d)/;

// @req FR:reactor/board-page/ui.pr-ref
describe('how the host names a PR in the text the owner reads', () => {
  it('names a PR as the alias and the number, with no hash', () => {
    expect(prRef('FTK', 2508)).toBe('FTK 2508');
  });
  it('writes no "#n" in any string of the host or the queue package', () => {
    const root = join(__dirname, '..', '..', '..');
    const found: string[] = [];
    for (const dir of [join(root, 'apps/reactor/src/host'), join(root, 'packages/queue/src')]) {
      for (const f of walk(dir)) {
        readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
          const t = line.trim();
          if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return;
          const code = line.replace(/\s\/\/ .*$/, '').replace(/\/(?:[^/\\\n]|\\.)+\/[gimsuy]*/g, '');
          if (BAD.test(code)) found.push(`${f.slice(root.length + 1)}:${i + 1}: ${t.slice(0, 100)}`);
        });
      }
    }
    expect(found).toEqual([]);
  });
});

// @req FR:reactor/actions/dispatch.command.loop
describe('the PR commands a repo has', () => {
  it('finds the review and update commands of the repo and the user, and never counts the Catalyst ones', async () => {
    const { installedPrCommands } = await import('../src/host/commands');
    const s = (name: string) => ({ name, source: 'user' as const, platform: 'claude' });
    const view = (user: string[], repo: string[]) => ({ platforms: [], commands: user.map(s), repos: { 'o/r': { commands: repo.map(s) } } });
    expect(installedPrCommands(view([], ['/pr-review', '/pr-update']), 'o/r')).toEqual({ review: '/pr-review {pr}', update: '/pr-update {pr}' });
    expect(installedPrCommands(view(['/team:pr-update'], []), 'o/r')).toEqual({ update: '/team:pr-update {pr}' });
    expect(installedPrCommands(view(['/catalyst:pr-review', '/catalyst:pr-update', '/deploy'], []), 'o/r')).toEqual({});
  });
});
