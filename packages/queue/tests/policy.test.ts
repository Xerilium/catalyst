import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Config } from '../src/genesis';
import { DEFAULT_POLICY, knownRepos, parseCollections, policyFromConfig } from '../src/policy';
import { buildQueue } from '../src/queue';
import { ctx, pr } from './helpers';

afterEach(() => Config.load([]));

describe('policyFromConfig', () => {
  // @req FR:reactor/queue/policy.defaults
  it('uses the defaults with no config', () => {
    Config.load([]);
    expect(policyFromConfig()).toEqual(DEFAULT_POLICY);
  });
  // @req FR:reactor/queue/policy.defaults.rate
  it('defaults the rate to 20 lines a minute, set by queue.spec-lines-per-minute', () => {
    expect(DEFAULT_POLICY.specLinesPerMinute).toBe(20);
    Config.load([{ 'queue.spec-lines-per-minute': 40 }]);
    expect(policyFromConfig().specLinesPerMinute).toBe(40);
  });
  // @req FR:reactor/queue/policy.defaults.minutes
  // @req FR:reactor/queue/policy.defaults.prefixes
  it('defaults the minutes and prefixes', () => {
    expect(DEFAULT_POLICY.minutes).toEqual({ autopilot: 1, publish: 2, approve: 3, signoff: 5, decide: 5, validate: 10, review: 3, sweep: 1, wait: 0 });
    expect(DEFAULT_POLICY.agentPrefixes).toEqual(['🤖 [AI]', '⚛️ [Catalyst]']);
  });
  // @req FR:reactor/queue/policy.@config
  it('overrides from pr.* keys', () => {
    Config.load([{ 'queue.user': 'jo', 'queue.owners': 'a, b', 'queue.minutes.approve': 4, 'queue.collections': 'One=a;Two=b|c/d', 'QUEUE.Exclude': 'o/r#5' }]);
    const p = policyFromConfig();
    expect(p).toMatchObject({ user: 'jo', owners: ['a', 'b'], exclude: ['o/r#5'] });
    expect(p.minutes.approve).toBe(4);
    expect(p.minutes.publish).toBe(2);
    expect(p.collections).toEqual([{ name: 'One', match: ['a'] }, { name: 'Two', match: ['b', 'c/d'] }]);
  });
  // @req FR:reactor/queue/policy.projects
  it('parses collections in order', () => expect(parseCollections('A=x;B=y').map((p) => p.name)).toEqual(['A', 'B']));
});

describe('focus and ignore policy', () => {
  // @req FR:reactor/queue/policy.focus-milestones
  it('takes the focus milestones from queue.focus-milestones', () => {
    Config.load([{ 'queue.focus-milestones': 'a/b=v16, c/d = v2, bad' }]);
    expect(policyFromConfig().focusMilestones).toEqual([{ repo: 'a/b', name: 'v16' }, { repo: 'c/d', name: 'v2' }]);
  });
  // @req FR:reactor/queue/policy.focus
  it('takes the focus repos from queue.focus', () => {
    Config.load([{ 'queue.focus': 'a/b, c/d' }]);
    expect(policyFromConfig().focus).toEqual(['a/b', 'c/d']);
  });
  // @req FR:reactor/queue/policy.ignore.legacy
  it('reads an old queue.ignore repo as an excluded repo and an owner/repo#n key as an excluded PR, and has no ignore list', () => {
    Config.load([{ 'queue.ignore': 'e/f, g/h#9', 'queue.exclude-repos': 'x/y', 'queue.exclude': 'o/r#5' }]);
    const p = policyFromConfig();
    expect(p.excludeRepos).toEqual(['x/y', 'e/f']);
    expect(p.exclude).toEqual(['o/r#5', 'g/h#9']);
    expect(p).not.toHaveProperty('ignore');
  });
  // @req FR:reactor/queue/policy.projects.legacy
  it('reads an old queue.projects when queue.collections is not set, and prefers queue.collections', () => {
    Config.load([{ 'queue.projects': 'Old=a' }]);
    expect(policyFromConfig().collections).toEqual([{ name: 'Old', match: ['a'] }]);
    Config.load([{ 'queue.projects': 'Old=a', 'queue.collections': 'New=b' }]);
    expect(policyFromConfig().collections).toEqual([{ name: 'New', match: ['b'] }]);
  });
  // @req FR:reactor/queue/policy.owners.wildcard
  it('resolves an owners entry with * against the known repos and owners, and drops one that matches nothing', () => {
    Config.load([{ 'queue.owners': 'acme, fin*, ms/finops-*, nope/*', 'queue.emoji': 'ms/finops-hubs=🏦;ms/finops-toolkit=🧰;ms/other=🔧;finley/x=🧪', 'queue.focus': 'finance/book' }]);
    const p = policyFromConfig();
    expect(p.owners).toEqual(['acme', 'finley', 'finance', 'ms/finops-hubs', 'ms/finops-toolkit']);
  });
});

describe('emoji policy', () => {
  // @req FR:reactor/queue/policy.emoji
  it('parses queue.emoji as owner/repo=emoji pairs', () => {
    Config.load([{ 'queue.emoji': 'a/b=🧊; c=🔥' }]);
    expect(policyFromConfig().emoji).toEqual({ 'a/b': '🧊', c: '🔥' });
  });
});

describe('names and known repos', () => {
  // @req FR:reactor/queue/policy.names
  it('parses queue.names as owner/repo=name pairs, names with spaces kept', () => {
    Config.load([{ 'queue.names': 'a/b=Big App; c/d=Other' }]);
    expect(policyFromConfig().names).toEqual({ 'a/b': 'Big App', 'c/d': 'Other' });
  });
  // @req FR:reactor/queue/policy.names
  // @req FR:reactor/queue/policy.repos
  it('lists the names and the known repos, less the excluded ones, with their collection', () => {
    const c = ctx({ policy: { names: { 'a/b': 'Big App' }, known: ['a/b', 'a/skip', 'x/y'], excludeRepos: ['a/skip'], collections: [{ name: 'P', match: ['a'] }] } });
    const list = buildQueue([pr({ repo: 'a/b', url: 'https://github.com/a/b/pull/1', number: 1 })], c, { actions: [], comments: [] });
    expect(list.names).toEqual({ 'a/b': 'Big App' });
    expect(list.repos).toEqual([{ repo: 'a/b', collection: 'P' }, { repo: 'x/y', collection: 'x' }]);
  });
});

describe('defaults name no owner', () => {
  it('source never names an org, product, or person from the policy values', () => {
    const dir = join(__dirname, '..', 'src');
    const banned = new RegExp(['ally' + 'te', 'ft' + 'k', 'mich' + 'ael', 'flan' + 'akin'].join('|'), 'i');
    for (const f of readdirSync(dir)) expect(readFileSync(join(dir, f), 'utf8'), f).not.toMatch(banned);
  });
});

describe('known repos from config', () => {
  // @req FR:reactor/queue/policy.repos
  it('takes the owner/repo keys of queue.emoji and owners once, with their case', () => {
    expect(knownRepos('Acme/App=🧊;acme=🔥;Acme/Zed=1', ['acme/app', 'x/Y', 'solo'])).toEqual(['Acme/App', 'Acme/Zed', 'x/Y']);
  });
});

describe('excluded repos', () => {
  // @req FR:reactor/queue/policy.exclude-repos
  it('takes the excluded repos from queue.exclude-repos', () => {
    Config.load([{ 'queue.exclude-repos': 'a/b, c/d' }]);
    expect(policyFromConfig().excludeRepos).toEqual(['a/b', 'c/d']);
    expect(DEFAULT_POLICY.excludeRepos).toEqual([]);
  });
  // @req FR:reactor/queue/mine.excluded
  it('places no PR of an excluded repo in any scope, whoever wrote it', () => {
    const c = ctx({ policy: { excludeRepos: ['ACME/app'] } });
    expect(buildQueue([pr()], c, { actions: [], comments: [] }).rows).toEqual([]);
    expect(buildQueue([pr()], ctx(), { actions: [], comments: [] }).rows).toHaveLength(1);
  });
  // @req FR:reactor/queue/policy.repos
  it('leaves an excluded repo out of repos', () => {
    const c = ctx({ policy: { known: ['a/b', 'x/y'], excludeRepos: ['x/Y'] } });
    expect(buildQueue([], c, { actions: [], comments: [] }).repos).toEqual([{ repo: 'a/b', collection: 'a' }]);
  });
});
