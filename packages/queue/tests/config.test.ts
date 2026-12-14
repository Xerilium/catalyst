import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadPolicy } from '../src/read';
import { projectOf } from '../src/rules';
import { buildQueue } from '../src/queue';
import { ctx, pr } from './helpers';

const file = join(import.meta.dirname, '..', '..', '..', '.xe', 'config', 'reactor.json');
const policy = loadPolicy(file, { readFile: (p) => readFileSync(p, 'utf8') });
/** Repo, project, and emoji of every repo the PR board shows. */
const BOARD: [string, string, string][] = [
  ['allytehq/finops-hubs', 'Allyte', '🏦'], ['allytehq/allyte-web', 'Allyte', '🌐'], ['allytehq/allyte-api', 'Allyte', '🔌'], ['allytehq/allyte-board', 'Allyte', '🗂️'],
  ['allytehq/allyte-marketplace', 'Allyte', '🛒'], ['allytehq/allyte-design', 'Allyte', '🎨'],
  ['Xerilium/catalyst', 'Xerilium', '⚛️'], ['Xerilium/arc', 'Xerilium', '⚡️'], ['Xerilium/stack', 'Xerilium', '📚'], ['Xerilium/genesis', 'Xerilium', '🌱'],
  ['Xerilium/printer', 'Xerilium', '🖨️'], ['Xerilium/printer-app', 'Xerilium', '📱'], ['Xerilium/premiere', 'Xerilium', '📣'], ['Xerilium/nexus', 'Xerilium', '📦'],
  ['Xerilium/TradingAgents', 'Xerilium', '📈'], ['Xerilium/ai-plugins', 'Xerilium', '🧩'], ['Xerilium/catalyst-founders-agreement', 'Xerilium', '🤝'],
  ['TheFlantastic4/music', 'F4', '🎧'], ['flanakin/todo', 'Other', '🗒️'], ['microsoft/finops-toolkit', 'Other', '🧰'],
];

describe('shipped reactor.json', () => {
  // @req FR:reactor/queue/policy.projects
  it('groups every board repo in the board project', () => {
    for (const [repo, project] of BOARD) expect(projectOf(repo, policy), repo).toBe(project);
    expect(policy.projects.map((p) => p.name)).toEqual(['Allyte', 'Xerilium', 'F4', 'Other']);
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
  it('reads the owners of the board', () => expect(policy.owners).toEqual(expect.arrayContaining(['allytehq', 'TheFlantastic4', 'Xerilium', 'flanakin'])));
  // @req FR:reactor/queue/policy.first-repos
  it('sorts ties in the order of the board', () => expect(policy.firstRepos.slice(0, 6)).toEqual(['finops-hubs', 'allyte-web', 'allyte-api', 'allyte-board', 'finops-toolkit', 'catalyst']));
  // @req FR:reactor/queue/policy.ignore
  it('ignores the prime repo and one finops-hubs PR', () => expect(policy.ignore).toEqual(expect.arrayContaining(['Xerilium/prime', 'allytehq/finops-hubs#918'])));
  // @req FR:reactor/queue/policy.release
  it('offers the release actions in finops-hubs only', () => expect(policy.releaseRepos).toEqual(['allytehq/finops-hubs']));
  // @req FR:reactor/queue/policy.names
  // @req FR:reactor/queue/policy.repos
  it('names the board repos and lists the known repos, prime left out', () => {
    expect(policy.names['allytehq/finops-hubs']).toBe('FinOps hubs');
    const list = buildQueue([pr({ author: 'owner' })], ctx({ policy }), { actions: [], comments: [] });
    const repos = (list.repos ?? []).map((r) => r.repo);
    expect(repos).toEqual(expect.arrayContaining(['TheFlantastic4/Korr', 'FinOps-Open-Cost-and-Usage-Spec/FOCUS_Spec']));
    expect(repos).not.toContain('Xerilium/prime');
  });
  // @req FR:reactor/queue/policy.focus-milestones
  it('keeps every PR of the toolkit v16 milestone', () => expect(policy.focusMilestones).toContainEqual({ repo: 'microsoft/finops-toolkit', name: 'v16' }));
});
