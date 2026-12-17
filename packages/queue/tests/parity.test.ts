import { afterEach, describe, expect, it } from 'vitest';
import { Config } from '../src/genesis';
import { groupKey } from '../src/board';
import { policyFromConfig } from '../src/policy';
import { buildQueue } from '../src/queue';
import { parseReports, parseTags } from '../src/reports';
import { RELEASE_LABEL, releaseMilestone, ACTION_ICON, ACTION_KINDS, ACTION_TEXT, GROUP_ORDER, ROW_TYPES, TYPE_EMOJI, TYPE_NAME, isNeedsMe, type RowDetail, type SavedActions } from '../src/schema';
import { HEAD, ctx, pr } from './helpers';

const none: SavedActions = { actions: [], comments: [] };
const rep = (p: { url: string }, r: Record<string, unknown>) => new Map([[p.url.toLowerCase(), { owner: 'none', state: 'x', headSha: HEAD, ...r }]]);
const row = (p: ReturnType<typeof pr>, c = ctx()) => buildQueue([p], c, none).rows[0]!;
const other = (o: Partial<ReturnType<typeof pr>> = {}) => pr({ author: 'dev', reviews: [], requested: ['owner'], ...o });
const FOCUS = { focus: ['acme/app'], focusMilestones: [{ repo: 'acme/app', name: 'v16' }] };
const approved = [{ author: 'owner', state: 'APPROVED', commitOid: HEAD }];

afterEach(() => Config.load([]));

describe('Waiting on others', () => {
  // @req FR:reactor/queue/groups.others
  // @req FR:reactor/queue/mine.others.keep
  it("keeps another person's approved PR of a focus milestone in Waiting on others", () => {
    const p = other({ reviews: approved, milestone: { name: 'v16' } });
    expect(row(p, ctx({ policy: FOCUS })).group).toBe('waiting');
  });
  // @req FR:reactor/queue/groups.others.merge
  it("puts another person's approved PR in Pending merge, in a focus milestone or not", () => {
    expect(buildQueue([other({ reviews: approved })], ctx({ policy: FOCUS }), none).rows.map((r) => r.group)).toEqual(['waiting']);
    expect(buildQueue([other({ reviews: approved, milestone: { name: 'v1' } })], ctx({ policy: FOCUS }), none).rows.map((r) => r.group)).toEqual(['waiting']);
  });
  // @req FR:reactor/queue/groups.others.never
  it('never places the PR in an Autopilot group or Needs me', () => {
    const p = other({ reviews: approved, milestone: { name: 'v16' }, labels: ['Status: 🤖 Autopilot'] });
    const r = row(p, ctx({ policy: FOCUS }));
    expect(r.group).toBe('waiting');
    expect(isNeedsMe(r.group)).toBe(false);
  });
  // @req FR:reactor/queue/groups.others
  it('lists the three leaves together, after Paused and before Does not fit', () => {
    expect(GROUP_ORDER.indexOf('waiting')).toBe(GROUP_ORDER.indexOf('paused') + 1);
    expect(GROUP_ORDER.indexOf('changes')).toBe(GROUP_ORDER.indexOf('waiting') + 1);
    expect(GROUP_ORDER.indexOf('waiting-draft')).toBe(GROUP_ORDER.indexOf('changes') + 1);
    expect(GROUP_ORDER.indexOf('fit')).toBe(GROUP_ORDER.indexOf('waiting-draft') + 1);
  });
  // @req FR:reactor/queue/groups.others.sort
  it('sorts the group by fewest changed lines', () => {
    expect(groupKey('waiting', pr(), { lines: 4 } as RowDetail, { snoozed: false })).toEqual([4]);
  });
});

describe('row type, draft, and flags', () => {
  const d = (title: string) => row(pr({ title })).detail!;
  // @req FR:reactor/queue/rows.type
  it('reads every known type from the title prefix', () => {
    for (const t of ['docs', 'chore', 'CI', 'refactor', 'spec', 'perf', 'test', 'build', 'style', 'revert']) expect(d(`${t}(x): Do it`)).toMatchObject({ type: t, feature: 'x', subject: 'Do it' });
    expect(d('ci: Do it').type).toBe('CI');
    expect(d('feature(x): Do it').type).toBe('feat');
  });
  // @req FR:reactor/queue/rows.type.other
  it('carries the type other when the prefix is unknown', () => {
    expect(d('artist(shyla): Add profile')).toMatchObject({ type: 'other', subject: 'artist(shyla): Add profile' });
    expect(d('General best practices update')).toMatchObject({ type: 'other', subject: 'General best practices update' });
  });
  // @req FR:reactor/queue/rows.type.focus
  it('reads FR and AI titles as their own types', () => {
    expect(d('FR #9: Add y')).toMatchObject({ type: 'FR', feature: '#9', subject: 'Add y' });
    expect(d('AI #3: Add z')).toMatchObject({ type: 'AI', feature: '#3' });
  });
  // @req FR:reactor/queue/rows.type
  it('gives every type an emoji and a name', () => {
    for (const t of ROW_TYPES) { expect(TYPE_EMOJI[t]).toBeTruthy(); expect(TYPE_NAME[t]).toBeTruthy(); }
  });
  /** @req FR:reactor/board-page/open.rows.type */
  it('matches the emoji table of the board page', () => {
    expect(ROW_TYPES.map(t => TYPE_EMOJI[t]).join(' ')).toBe('💎 🛠️ 🎵 💿 📋 💡 📝 🧹 ⚙️ ♻️ 📐 ⚡ 🧪 📦 🎨 ⏪ •');
  });
  // @req FR:reactor/queue/rows.draft
  it("flags the owner's own draft PR", () => {
    expect(row(pr({ draft: true })).detail?.draft).toBe(true);
    expect(row(pr()).detail?.draft).toBeUndefined();
  });
  // @req FR:reactor/board-page/filter.needs.groups
  it('flags rows of the Needs me groups', () => {
    expect(row(pr()).detail?.needsMe).toBe(true);
    expect(row(pr({ labels: ['Status: ⏸️ Paused'] })).detail?.needsMe).toBeUndefined();
  });
});

describe('latest milestone grace', () => {
  // @req FR:reactor/queue/rows.milestone.latest.grace
  it('counts a milestone up to 14 days past due as not yet past', () => {
    const late = pr({ milestone: { name: 'v1', dueOn: '2026-11-01T00:00:00Z' } }); // 11 days before NOW
    const next = pr({ milestone: { name: 'v2', dueOn: '2026-12-31T00:00:00Z' } });
    const rows = Object.fromEntries(buildQueue([late, next], ctx(), none).rows.map((r) => [r.number, r.detail]));
    expect(rows[late.number]?.latest).toBe(true);
    expect(rows[next.number]?.latest).toBeFalsy();
  });
  // @req FR:reactor/queue/rows.milestone.latest.grace
  it('drops a milestone more than 14 days past due', () => {
    const old = pr({ milestone: { name: 'v0', dueOn: '2026-10-20T00:00:00Z' } }); // 23 days before NOW
    expect(row(old).detail?.latest).toBeFalsy();
  });
});

describe('sessions and tags', () => {
  const sessions = [{ url: 'https://claude.ai/s/old', title: 'Old', archived: true }, { url: 'https://claude.ai/s/new', title: 'New work' }];
  // @req FR:reactor/queue/rows.agent.title
  it('carries the title of the session that owns the PR', () => {
    const p = pr();
    expect(row(p, ctx({ reports: rep(p, { sessions }) })).detail).toMatchObject({ agent: 'https://claude.ai/s/new', agentTitle: 'New work' });
  });
  // @req FR:reactor/queue/rows.agent.source
  it('reads the title of a session from the report file', () => {
    const f = { records: { 'acme/app#7': { state: 's', sessions: [{ url: 'https://claude.ai/s/1', title: 'Fix it' }] } } };
    expect(parseReports(f).get('https://github.com/acme/app/pull/7')?.sessions).toEqual([{ url: 'https://claude.ai/s/1', title: 'Fix it' }]);
  });
  const decide = (o: Record<string, unknown>, c: Partial<Parameters<typeof ctx>[0]> = {}) => {
    const p = other();
    return row(p, ctx({ reports: rep(p, { verdict: 'escalate', ...o }), ...c })).detail!;
  };
  // @req FR:reactor/queue/rows.tag
  // @req FR:reactor/queue/rows.tag.source
  it('takes the tag from the report, else the tags file, else Decide', () => {
    expect(decide({ tag: 'Pick store' }).tag).toBe('Pick store');
    const p = other();
    const key = `acme/app#${p.number}`;
    expect(row(p, ctx({ reports: rep(p, { verdict: 'escalate' }), tags: new Map([[key.toLowerCase(), 'Scope call']]) })).detail?.tag).toBe('Scope call');
    expect(decide({}).tag).toBe('Decide');
  });
  // @req FR:reactor/queue/rows.tag
  it('cuts a tag to three words', () => expect(decide({ tag: 'one two three four five' }).tag).toBe('one two three'));
  // @req FR:reactor/queue/rows.tag.file
  it('reads the tags file as owner/repo#n keys with tag values', () => {
    const m = parseTags({ 'Acme/App#5': 'Pick one', 'bad key': 'x', 'a/b#1': 3 });
    expect([...m]).toEqual([['acme/app#5', 'Pick one']]);
    expect(parseTags([]).size).toBe(0);
  });
  // @req FR:reactor/queue/overlay.ask
  it('moves an ask longer than a tag into the proposal when none exists', () => {
    const d = decide({ ask: 'Should we ship the cache now or wait for the next release' });
    expect(d.proposal).toBe('Should we ship the cache now or wait for the next release');
    expect(d.ask).toBeUndefined();
    expect(decide({ ask: 'Ship now?', proposal: 'Ship it' })).toMatchObject({ ask: 'Ship now?', proposal: 'Ship it' });
  });
  // @req FR:reactor/queue/overlay.ask.self
  it('drops an ask that only points at a link or a thread', () => {
    expect(decide({ ask: 'https://github.com/acme/app/pull/1#discussion_r1' }).ask).toBeUndefined();
    { const x = decide({ ask: 'See the thread' }); expect(x.ask).toBeUndefined(); expect(x.proposal).toBeUndefined(); }
  });
  // @req FR:reactor/queue/overlay.eta
  it('formats every ETA as Mmm d hh:mm', () => {
    const eta = (v: string) => { const p = other(); return row(p, ctx({ reports: rep(p, { eta: v }) })).detail?.eta; };
    expect(eta('2026-11-12T14:30:00')).toBe('Nov 12 14:30');
    expect(eta('Nov 3 09:05')).toBe('Nov 3 09:05');
    expect(eta('soon')).toBe('soon');
  });
});

describe('forced groups', () => {
  // @req FR:reactor/queue/overlay.group.any
  it('honors every group a report names, by name or board number', () => {
    for (const g of ['pending', 'sweep', 'sweep-active', 'autopilot', 'autopilot-approved', 'autopilot-attention', 'unreviewed', 'waiting', 'waiting-draft'] as const) {
      const p = pr();
      expect(row(p, ctx({ reports: rep(p, { group: g }) })).group).toBe(g);
    }
    const old = pr();
    expect(row(old, ctx({ reports: rep(old, { group: 'autopilot-review' }) })).group).toBe('sweep');
    const p = pr();
    expect(row(p, ctx({ reports: rep(p, { group: '7' }) })).group).toBe('sweep');
    expect(row(p, ctx({ reports: rep(p, { group: '13' }) })).group).toBe('waiting');
  });
  // @req FR:reactor/queue/overlay.group.any
  it('reads a numeric group from the report file', () => {
    const f = { records: { 'acme/app#7': { state: 's', group: 8, tag: 'Pick it' } } };
    expect(parseReports(f).get('https://github.com/acme/app/pull/7')).toMatchObject({ group: '8', tag: 'Pick it' });
  });
});

describe('policy', () => {
  // @req FR:reactor/queue/policy.projects.default
  it('names the repo owner as the collection when no collection lists it', () => {
    const c = ctx({ policy: { collections: [{ name: 'A', match: ['zed'] }] } });
    expect(row(pr(), c).collection).toBe('acme');
  });
  // @req FR:reactor/queue/policy.order
  // @req FR:reactor/queue/policy.first-repos
  it('sorts ties by the order of the first repos', () => {
    const c = ctx({ policy: { firstRepos: ['b', 'a'] } });
    const k = (repo: string) => groupKey('decision', pr({ repo: `o/${repo}` }), {} as RowDetail, { snoozed: false }, c)[0] as number;
    expect(k('b')).toBeLessThan(k('a'));
    expect(k('zzz')).toBeLessThan(k('b'));
    expect(buildQueue([pr()], c, none).firstRepos).toEqual(['b', 'a']);
    Config.load([{ 'queue.first-repos': 'x, y' }]);
    expect(policyFromConfig().firstRepos).toEqual(['x', 'y']);
  });
  // @req FR:reactor/queue/policy.release
  // @req FR:reactor/queue/rows.tag.file
  it('reads release repos and the tags file', () => {
    Config.load([{ 'queue.release-repos': 'a/b, c/d', 'queue.tags-file': '/x/tags.json' }]);
    expect(policyFromConfig()).toMatchObject({ releaseRepos: ['a/b', 'c/d'], tagsFile: '/x/tags.json' });
  });
  // @req FR:reactor/queue/policy.owners
  it('reads each owner in queue.owners and skips archived repos', async () => {
    const { queriesFor } = await import('../src/github');
    const qs = queriesFor('owner', ['allytehq', 'TheFlantastic4']);
    expect(qs.filter((q) => q.includes('user:allytehq') || q.includes('user:TheFlantastic4')).every((q) => q.includes('archived:false'))).toBe(true);
    expect(qs.some((q) => q.includes('user:allytehq'))).toBe(true);
  });
  // @req FR:reactor/queue/policy.owners.new
  it('searches by owner on each read, so a new repo appears with no list to update', async () => {
    const { queriesFor } = await import('../src/github');
    expect(queriesFor('owner', ['allytehq']).some((q) => /user:allytehq/.test(q) && !/repo:/.test(q))).toBe(true);
  });
});

describe('release and action text', () => {
  // @req FR:reactor/actions/set.kinds
  // @req FR:reactor/actions/set.kinds.text
  it('describes and marks every kind', () => {
    for (const k of ACTION_KINDS) { expect(ACTION_TEXT[k]).toBeTruthy(); expect(ACTION_ICON[k]).toBeTruthy(); }
    expect(ACTION_TEXT.done).toBe('Done: I did it, refresh the row');
    expect(ACTION_KINDS).toEqual(expect.arrayContaining(['blocker', 'priority', 'stretch']));
  });
  // @req FR:reactor/actions/set.kinds.release.label
  it('names the label of each release kind', () => {
    expect(RELEASE_LABEL).toEqual({ blocker: 'Release: Blocker ⛔', priority: 'Release: Priority ⭐', stretch: 'Release: Stretch 🍒' });
  });
  // @req FR:reactor/actions/set.kinds.release.milestone
  it('picks the nearest open version milestone', () => {
    expect(releaseMilestone([{ name: 'Backlog' }, { name: '0.13', dueOn: '2027-02-01T00:00:00Z' }, { name: '0.12', dueOn: '2027-01-01T00:00:00Z' }])).toBe('0.12');
    expect(releaseMilestone([{ name: 'v0.10' }, { name: 'v0.9' }])).toBe('v0.9');
    expect(releaseMilestone([{ name: 'Backlog' }])).toBeUndefined();
  });
  // @req FR:reactor/actions/set.kinds
  it('holds a release mark in Pending AI action', () => {
    const saved = { actions: [{ key: 'acme/app#1', kind: 'blocker' as const, at: '2026-11-12T11:00:00Z' }], comments: [] };
    expect(buildQueue([pr({ number: 1, url: 'https://github.com/acme/app/pull/1' })], ctx(), saved).rows[0]?.group).toBe('pending');
  });
});
