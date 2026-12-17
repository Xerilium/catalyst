import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadPolicy } from '../src/read';
import { collectionOf } from '../src/rules';
import { buildQueue } from '../src/queue';
import { ctx, pr } from './helpers';

const file = join(import.meta.dirname, 'fixtures', 'board.reactor.json');
const policy = loadPolicy(file, { readFile: (p) => readFileSync(p, 'utf8') });
/** Repo, collection, and emoji of every repo the PR board shows. */
const BOARD: [string, string, string][] = [
  ['acme-labs/hub', 'Acme', '🏦'], ['acme-labs/acme-web', 'Acme', '🌐'], ['acme-labs/acme-api', 'Acme', '🔌'], ['acme-labs/acme-board', 'Acme', '🗂️'],
  ['acme-labs/acme-marketplace', 'Acme', '🛒'], ['acme-labs/acme-design', 'Acme', '🎨'],
  ['example-org/core', 'example-org', '⚛️'], ['example-org/arc', 'example-org', '⚡️'], ['example-org/stack', 'example-org', '📚'], ['example-org/genesis', 'example-org', '🌱'],
  ['example-org/alpha', 'example-org', '🖨️'], ['example-org/alpha-app', 'example-org', '📱'], ['example-org/premiere', 'example-org', '📣'], ['example-org/nexus', 'example-org', '📦'],
  ['example-org/Agents', 'example-org', '📈'], ['example-org/plugins', 'example-org', '🧩'], ['example-org/agreement', 'example-org', '🤝'],
  ['gamma-org/music', 'Gamma', '🎧'], ['octocat/todo', 'Other', '🗒️'], ['vendor/toolkit', 'Other', '🧰'],
];

describe('a board config (fixture)', () => {
  // @req FR:reactor/queue/policy.projects
  it('groups every board repo in the board collection', () => {
    for (const [repo, collection] of BOARD) expect(collectionOf(repo, policy), repo).toBe(collection);
    expect(policy.collections.map((p) => p.name)).toEqual(['Acme', 'example-org', 'Gamma', 'Other']);
  });
  // @req FR:reactor/queue/policy.emoji
  // @req FR:reactor/queue/rows.emoji
  it('sets the curated emoji of every board repo', () => {
    for (const [repo, , emoji] of BOARD) {
      const [owner, name] = repo.split('/') as [string, string];
      const row = buildQueue([pr({ repo, url: `https://github.com/${repo}/pull/9`, number: 9, author: 'owner' })], ctx({ policy }), { actions: [], comments: [] }).rows[0];
      expect(row?.detail?.emoji, `${owner}/${name}`).toBe(emoji);
    }
  });
  // @req FR:reactor/queue/policy.owners
  it('reads the owners of the board', () => expect(policy.owners).toEqual(expect.arrayContaining(['acme-labs', 'gamma-org', 'example-org', 'octocat'])));
  // @req FR:reactor/queue/policy.first-repos
  it('sorts ties in the order of the board', () => expect(policy.firstRepos.slice(0, 6)).toEqual(['hub', 'acme-web', 'acme-api', 'acme-board', 'toolkit', 'core']));
  // @req FR:reactor/queue/policy.exclude-repos
  it('leaves the prime repo off the board', () => expect(policy.excludeRepos).toContain('example-org/prime'));
  // @req FR:reactor/queue/policy.names
  // @req FR:reactor/queue/policy.repos
  it('names the board repos and lists the known repos, prime left out', () => {
    expect(policy.names['acme-labs/hub']).toBe('Hub');
    const list = buildQueue([pr({ author: 'owner' })], ctx({ policy }), { actions: [], comments: [] });
    const repos = (list.repos ?? []).map((r) => r.repo);
    expect(repos).toEqual(expect.arrayContaining(['gamma-org/Delta', 'upstream/spec-repo']));
    expect(repos).not.toContain('example-org/prime');
  });
  // @req FR:reactor/queue/policy.focus-milestones
  it('keeps every PR of the toolkit v16 milestone', () => expect(policy.focusMilestones).toContainEqual({ repo: 'vendor/toolkit', name: 'v16' }));
});
