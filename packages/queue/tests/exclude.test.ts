import { describe, expect, it } from 'vitest';
import { applyExclusions } from '../src/exclude';
import { buildQueue } from '../src/queue';
import { loadPolicy } from '../src/read';
import { ctx, pr } from './helpers';

const AP = 'Status: 🤖 Autopilot';
const at = (repo: string, n: number) => pr({ repo, number: n, url: `https://github.com/${repo}/pull/${n}`, labels: [AP] });
const list = () => buildQueue([at('acme/app', 1), at('acme/secret', 2), at('other/thing', 3)], ctx({ policy: { known: ['acme/app', 'acme/secret', 'other/thing'] } }));
const pol = (o: object) => ctx({ policy: o }).policy;

describe('exclusion of a built list', () => {
  // @req FR:reactor/queue/mine.excluded.apply
  it('drops rows, live references, and known repos of an excluded repo, and keeps the rest', () => {
    const l = { ...list(), pendingLive: ['https://github.com/acme/secret/pull/9', 'https://github.com/acme/app/pull/8'] };
    expect(l.rows).toHaveLength(3);
    const out = applyExclusions(l, pol({ excludeRepos: ['Acme/Secret'] }));
    expect(out.rows.map((r) => r.repo)).toEqual(['acme/app', 'other/thing']);
    expect(out.pendingLive).toEqual(['https://github.com/acme/app/pull/8']);
    expect(out.repos?.map((r) => r.repo)).toEqual(['acme/app', 'other/thing']);
    expect(out.collections?.length).toBeGreaterThan(0);
  });
  // @req FR:reactor/queue/mine.excluded.apply
  it('drops a PR named in queue.exclude and keeps its repo', () => {
    const out = applyExclusions(list(), pol({ exclude: ['acme/app#1'] }));
    expect(out.rows.map((r) => r.number)).toEqual([2, 3]);
  });
  // @req FR:reactor/queue/mine.excluded.apply
  it('answers the same list when nothing is excluded, and no collections when no row is left', () => {
    const l = list();
    expect(applyExclusions(l, pol({}))).toBe(l);
    expect(applyExclusions(l, pol({ excludeRepos: ['acme/*', 'other/*'] })).collections).toBeUndefined();
  });
  // @req FR:reactor/queue/mine.excluded.wildcard
  it('reads * in an exclude entry, in a fresh build too', () => {
    expect(applyExclusions(list(), pol({ excludeRepos: ['acme/*'] })).rows.map((r) => r.repo)).toEqual(['other/thing']);
    expect(buildQueue([at('acme/app', 1), at('other/thing', 3)], ctx({ policy: { excludeRepos: ['acme/*'] } })).rows.map((r) => r.repo)).toEqual(['other/thing']);
  });
  // @req FR:reactor/queue/policy.ignore.legacy
  it('reads a legacy queue.ignore repo as an exclusion', () => {
    const p = loadPolicy('p.json', { readFile: () => JSON.stringify({ 'queue.ignore': 'acme/secret,acme/app#1' }) });
    expect(applyExclusions(list(), p).rows.map((r) => r.url)).toEqual(['https://github.com/other/thing/pull/3']);
  });
});

describe('counts of an excluded list', () => {
  const fail = (repo: string, n: number) => pr({ repo, number: n, url: `https://github.com/${repo}/pull/${n}`, labels: [], reviews: [], checks: [{ name: 'ci', state: 'fail' }] });
  const draft = (repo: string, n: number) => pr({ repo, number: n, url: `https://github.com/${repo}/pull/${n}`, author: 'someone', draft: true });
  const hideOthers = ctx();
  const facts = () => [fail('acme/app', 1), fail('acme/secret', 2), draft('acme/app', 3), draft('acme/secret', 4), draft('acme/secret', 5)];
  // @req FR:reactor/queue/rows.stalled
  // @req FR:reactor/queue/hidden.why
  it('flags each stalled row and lists each hidden PR, so the counts are lengths', () => {
    const l = buildQueue(facts(), hideOthers);
    expect(l.stalled).toBe(2);
    expect(l.rows.filter((r) => r.detail?.stalled).map((r) => r.url)).toEqual(['https://github.com/acme/app/pull/1', 'https://github.com/acme/secret/pull/2']);
    expect(l.hidden).toBe(3);
    expect(l.hiddenPrs?.map((h) => h.why)).toEqual(['others', 'others', 'others']);
  });
  // @req FR:reactor/queue/mine.excluded.apply.counts
  it('drops an excluded PR from the stalled and hidden counts of a saved list', () => {
    const out = applyExclusions(buildQueue(facts(), hideOthers), pol({ excludeRepos: ['ACME/Secret'] }));
    expect(out.stalled).toBe(1);
    expect(out.hidden).toBe(1);
    expect(out.hiddenPrs).toEqual([{ url: 'https://github.com/acme/app/pull/3', why: 'others' }]);
  });
  // @req FR:reactor/queue/mine.excluded.apply.counts
  it('keeps the counts of a saved list that holds no lists, as it cannot tell which PRs they hold', () => {
    const l = buildQueue(facts(), hideOthers);
    const { hiddenPrs: _h, ...old } = { ...l, rows: l.rows.map(({ detail, ...r }) => ({ ...r, detail: detail && { ...detail, stalled: undefined } })) };
    expect(applyExclusions(old, pol({ excludeRepos: ['acme/secret'] })).stalled).toBe(2);
  });
  // @req FR:reactor/queue/hidden.why
  it('names a PR that does not ask the owner, or is excluded by number', () => {
    const l = buildQueue([pr({ repo: 'acme/app', number: 7, url: 'https://github.com/acme/app/pull/7', author: 'someone', labels: [], reviews: [{ author: 'owner', state: 'APPROVED', body: '', commitOid: 'abc1234def' }] }), pr({ number: 8, url: 'https://github.com/acme/app/pull/8', author: 'someone', labels: [], reviews: [] }), pr({ number: 9, url: 'https://github.com/acme/app/pull/9', labels: [], reviews: [] })], ctx({ policy: { exclude: ['acme/app#9'] } }));
    expect(Object.fromEntries((l.hiddenPrs ?? []).map((h) => [h.url.split('/').pop(), h.why]))).toEqual({ 7: 'others', 8: 'others', 9: 'excluded' });
  });
});

describe('old focus entries', () => {
  /** @req FR:reactor/queue/policy.focus.ignore */
  it('ignores queue.focus and queue.focus-milestones: same groups, counts, hidden PRs, and Autopilot', () => {
    const read = (cfg: object) => loadPolicy('p.json', { readFile: () => JSON.stringify(cfg) });
    const base = { 'queue.owners': 'acme' };
    const old = read({ ...base, 'queue.focus': 'acme/app,acme/web', 'queue.focus-milestones': 'acme/app=v1' });
    expect(old).toEqual(read(base));
    expect(Object.keys(old).some((k) => /focus/i.test(k))).toBe(false);
    const prs = [pr({ repo: 'acme/app', url: 'https://github.com/acme/app/pull/1', number: 1 }), pr({ repo: 'acme/app', url: 'https://github.com/acme/app/pull/2', number: 2, author: 'dev', requested: ['owner'] }), pr({ repo: 'acme/web', url: 'https://github.com/acme/web/pull/3', number: 3, author: 'dev', draft: true })];
    const a = buildQueue(prs, { ...ctx(), policy: { ...ctx().policy, ...old } });
    const b = buildQueue(prs, { ...ctx(), policy: { ...ctx().policy, ...read(base) } });
    expect(a.rows.map((r) => [r.number, r.group, r.autopilotAvailable])).toEqual(b.rows.map((r) => [r.number, r.group, r.autopilotAvailable]));
    expect(a.hidden).toEqual(b.hidden);
  });
});

describe('a pinned PR in an excluded repo', () => {
  // @req FR:reactor/queue/groups.pinned.always
  it('keeps its row when the list is excluded again', () => {
    const l = list();
    const rows = l.rows.map((r) => (r.repo === 'acme/secret' ? { ...r, detail: { ...(r.detail ?? {}), pinnedHidden: 'excluded' as const } } : r)) as typeof l.rows;
    const out = applyExclusions({ ...l, rows }, pol({ excludeRepos: ['acme/secret'] }));
    expect(out.rows.map((r) => r.repo)).toEqual(['acme/app', 'acme/secret', 'other/thing']);
  });
});
