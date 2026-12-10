import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Config } from '../src/genesis';
import { DEFAULT_POLICY, parseProjects, policyFromConfig } from '../src/policy';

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
    Config.load([{ 'queue.user': 'jo', 'queue.owners': 'a, b', 'queue.minutes.approve': 4, 'queue.projects': 'One=a;Two=b|c/d', 'QUEUE.Exclude': 'o/r#5' }]);
    const p = policyFromConfig();
    expect(p).toMatchObject({ user: 'jo', owners: ['a', 'b'], exclude: ['o/r#5'] });
    expect(p.minutes.approve).toBe(4);
    expect(p.minutes.publish).toBe(2);
    expect(p.projects).toEqual([{ name: 'One', match: ['a'] }, { name: 'Two', match: ['b', 'c/d'] }]);
  });
  // @req FR:reactor/queue/policy.projects
  it('parses projects in order', () => expect(parseProjects('A=x;B=y').map((p) => p.name)).toEqual(['A', 'B']));
});

describe('focus and ignore policy', () => {
  // @req FR:reactor/queue/policy.focus-milestones
  it('takes the focus milestones from queue.focus-milestones', () => {
    Config.load([{ 'queue.focus-milestones': 'a/b=v16, c/d = v2, bad' }]);
    expect(policyFromConfig().focusMilestones).toEqual([{ repo: 'a/b', name: 'v16' }, { repo: 'c/d', name: 'v2' }]);
  });
  // @req FR:reactor/queue/policy.focus
  // @req FR:reactor/queue/policy.ignore
  it('takes the focus and ignore repos from queue.focus and queue.ignore', () => {
    Config.load([{ 'queue.focus': 'a/b, c/d', 'queue.ignore': 'e/f' }]);
    expect(policyFromConfig()).toMatchObject({ focus: ['a/b', 'c/d'], ignore: ['e/f'] });
  });
});

describe('emoji policy', () => {
  // @req FR:reactor/queue/policy.emoji
  it('parses queue.emoji as owner/repo=emoji pairs', () => {
    Config.load([{ 'queue.emoji': 'a/b=🧊; c=🔥' }]);
    expect(policyFromConfig().emoji).toEqual({ 'a/b': '🧊', c: '🔥' });
  });
});

describe('defaults name no owner', () => {
  it('source never names an org, product, or person from the policy values', () => {
    const dir = join(__dirname, '..', 'src');
    const banned = new RegExp(['ally' + 'te', 'ft' + 'k', 'mich' + 'ael', 'flan' + 'akin'].join('|'), 'i');
    for (const f of readdirSync(dir)) expect(readFileSync(join(dir, f), 'utf8'), f).not.toMatch(banned);
  });
});
