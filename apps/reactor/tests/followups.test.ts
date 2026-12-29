import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createFollowups, followupAction, followupTask, DROP_MS, type FollowupDeps } from '../src/host/followups';
import { FOLLOWUP_PROMPT } from '@xerilium/catalyst-queue/followups';
import type { HistoryEntry } from '../src/host/driver/types';

const line = (o: Record<string, unknown>) => `REACTOR-FOLLOWUP: ${JSON.stringify(o)}`;
const web = { repo: 'acme/web', kind: 'pr', title: 'Fix the cache', brief: 'The cache never expires.' };
const PR = 'acme/web#640';

/** A manager with every edge faked: no clone, no GitHub, no session. */
function rig(opts: Partial<Omit<FollowupDeps, 'values'>> & { values?: Record<string, string>; auto?: boolean } = {}) {
  const { values: v, auto, ...o } = opts;
  const file = join(mkdtempSync(join(tmpdir(), 'reactor-fu-')), 'followups.json');
  const t = { now: Date.UTC(2026, 11, 23, 10, 0, 0) };
  const history: HistoryEntry[] = [];
  const posted: [string, string][] = [];
  const changed = vi.fn();
  const context: string[][] = [];
  const values: Record<string, string> = v ?? {};
  const deps: FollowupDeps = {
    file, now: () => t.now, values: () => values, repos: () => ['acme/web', 'acme/api'], catalystRepo: () => 'xerilium/catalyst', autoOn: () => auto ?? true,
    history: (e) => history.push(e), post: async (pr, text) => { posted.push([pr, text]); }, changed, context: { setFollowups: async (_k, lines) => { context.push(lines); } },
    ...o,
  };
  const make = () => createFollowups(deps);
  return { fu: make(), make, file, t, history, posted, changed, context, values, deps };
}
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

describe('collecting suggested tasks', () => {
  /** @req FR:reactor/followups/report.parse @req FR:reactor/followups/list.states */
  it('lists each line of a report as a waiting suggested task with its source', async () => {
    const r = rig();
    await r.fu.report(PR, `Done.\n${line(web)}\n${line({ ...web, repo: 'acme/api', kind: 'issue', title: 'Doc the API' })}`);
    const l = r.fu.list();
    expect(l.map((f) => [f.repo, f.kind, f.state])).toEqual([['acme/web', 'pr', 'waiting'], ['acme/api', 'issue', 'waiting']]);
    expect(l[0]!.sources).toEqual([{ pr: PR, origin: 'report' }]);
    expect(r.fu.forPr('ACME/web#640')).toHaveLength(2);
    expect(r.fu.pending()).toEqual([]);
  });
  /** @req FR:reactor/followups/report.parse.bad */
  it('drops a bad line with one History note that names the PR and the reason', async () => {
    const r = rig();
    await r.fu.report(PR, [line({ ...web, repo: '' }), line({ ...web, kind: 'nope' }), line({ ...web, title: '' })].join('\n'));
    expect(r.fu.list()).toEqual([]);
    expect(r.history).toHaveLength(3);
    expect(r.history[0]).toMatchObject({ key: PR, action: 'followup' });
    expect(r.history.map((h) => h.what)).toEqual(['Dropped a suggested task line: The line has no repo.', 'Dropped a suggested task line: The kind is not pr, issue, or catalyst-fix.', 'Dropped a suggested task line: The line has no title.']);
  });
  /** @req FR:reactor/followups/report.allow @req NFR:reactor/followups/safe */
  it('holds a repo outside the allow-list as Not allowed, and never queues or starts it', async () => {
    const r = rig();
    await r.fu.report(PR, line({ ...web, repo: 'evil/secret' }));
    const f = r.fu.list()[0]!;
    expect(f).toMatchObject({ state: 'not-allowed', reason: expect.stringMatching(/not one Reactor works in/) });
    expect(r.fu.start(f.id)).toMatchObject({ ok: false, status: 409 });
    expect(r.fu.pending()).toEqual([]);
  });
  /** @req FR:reactor/followups/report.dedupe @req FR:reactor/followups/track.rerun */
  it('merges the same repo and title ignoring case and spacing, and lists each PR as a source', async () => {
    const r = rig();
    await r.fu.report(PR, line(web));
    await r.fu.report('acme/web#700', line({ ...web, title: '  fix THE   cache ' }));
    await r.fu.report(PR, line(web));
    const l = r.fu.list();
    expect(l).toHaveLength(1);
    expect(l[0]!.sources.map((s) => s.pr)).toEqual([PR, 'acme/web#700']);
    expect(r.fu.pending()).toEqual([]);
  });
  /** @req FR:reactor/followups/report.dedupe.cause */
  it('merges items of one kind and repo whose briefs name the same cause', async () => {
    const r = rig();
    const brief = 'The cache layer never expires entries because the ttl value is read as a string and compared to a number';
    await r.fu.report(PR, line({ ...web, brief }));
    await r.fu.report('acme/web#701', line({ ...web, title: 'Cache entries live forever', brief: `${brief} today` }));
    expect(r.fu.list()).toHaveLength(1);
  });
  /** @req FR:reactor/followups/report.dedupe.open */
  it('marks an item Already open when the tracking marker is in an open PR or issue, and starts nothing', async () => {
    const seen: string[] = [];
    const r = rig({ openMatch: async (repo, id) => { seen.push(`${repo}:${id}`); return 'https://github.com/acme/web/pull/9'; } });
    await r.fu.report(PR, line(web));
    expect(r.fu.list()[0]).toMatchObject({ state: 'already-open', reason: 'https://github.com/acme/web/pull/9' });
    expect(seen[0]).toMatch(/^acme\/web:[0-9a-f]{12}$/);
    expect(r.fu.pending()).toEqual([]);
  });
  /** @req FR:reactor/followups/repo.catalyst @req FR:reactor/followups/repo.catalyst.missing */
  it('targets the Catalyst repo for catalyst-fix, and keeps it off the list of the owner', async () => {
    const a = rig();
    await a.fu.report(PR, line({ ...web, repo: 'whatever/else', kind: 'catalyst-fix', title: 'Fix the guard' }));
    expect(a.fu.list()[0]).toMatchObject({ repo: 'xerilium/catalyst', state: 'dismissed' });
    const b = rig({ catalystRepo: () => undefined });
    await b.fu.report(PR, line({ ...web, kind: 'catalyst-fix' }));
    expect(b.fu.list()[0]).toMatchObject({ state: 'dismissed' });
  });
  /** @req FR:reactor/followups/report.context */
  it('writes the suggested tasks of a PR to the Suggested tasks section of its context', async () => {
    const r = rig();
    await r.fu.report(PR, line(web));
    await flush();
    expect(r.context.at(-1)).toEqual(['[Suggested task Waiting] acme/web (pr): Fix the cache']);
  });
});

describe('the list and its notice', () => {
  /** @req FR:reactor/followups/list.notice @req FR:reactor/followups/list.notice.focus @req FR:reactor/followups/list.notice.list */
  it('raises one info notice for all suggested tasks, with Review in Focus and Open list, that updates in place and clears when none waits', async () => {
    const r = rig({ values: { 'queue.names': 'acme/web=FH' } });
    await r.fu.report(PR, `${line(web)}\n${line({ ...web, title: 'Two' })}`);
    expect(r.fu.notices()).toHaveLength(1);
    expect(r.fu.notices()[0]).toMatchObject({ id: 'followups', kind: 'info', text: '2 suggested tasks from AI', action: { label: 'Review in Focus', open: 'focus-suggested' }, action2: { label: 'Open list', open: 'suggested-list' } });
    // The same items raise no second notice, and a new report from another PR updates the one notice.
    await r.fu.report(PR, `${line(web)}\n${line({ ...web, title: 'Two' })}`);
    expect(r.fu.notices()).toHaveLength(1);
    await r.fu.report('acme/web#641', line({ ...web, title: 'Three' }));
    expect(r.fu.notices()).toHaveLength(1);
    expect(r.fu.notices()[0]!.text).toBe('3 suggested tasks from AI');
    for (const f of r.fu.list()) r.fu.dismiss(f.id);
    expect(r.fu.notices()).toEqual([]);
    const one = rig();
    await one.fu.report(PR, line(web));
    expect(one.fu.notices()[0]!.text).toBe('1 suggested task from AI');
  });
  /** @req FR:reactor/followups/list.dismiss */
  it('keeps a dismissed suggested task out of the way, and it does not return for the same source and title', async () => {
    const r = rig();
    await r.fu.report(PR, line(web));
    const id = r.fu.list()[0]!.id;
    expect(r.fu.dismiss(id)).toMatchObject({ ok: true });
    await r.fu.report(PR, line(web));
    expect(r.fu.list()[0]).toMatchObject({ state: 'dismissed' });
    expect(r.fu.notices()).toEqual([]);
    expect(r.fu.start(id)).toMatchObject({ ok: false });
  });
  /** @req FR:reactor/followups/list.edit */
  it('lets the owner edit the brief while it waits', async () => {
    const r = rig();
    await r.fu.report(PR, line(web));
    const id = r.fu.list()[0]!.id;
    expect(r.fu.edit(id, ' New brief ')).toMatchObject({ ok: true });
    expect(r.fu.list()[0]!.brief).toBe('New brief');
    r.fu.start(id);
    expect(r.fu.edit(id, 'x')).toMatchObject({ ok: false, status: 409 });
  });
});

describe('starting a suggested task', () => {
  const started = async () => {
    const r = rig();
    await r.fu.report(PR, line(web));
    const id = r.fu.list()[0]!.id;
    return { r, id };
  };
  /** @req FR:reactor/followups/list.start @req FR:reactor/followups/start.session */
  it('queues a click at once as fresh work in the target repo with the brief, the source link, and no context of the source', async () => {
    const { r, id } = await started();
    expect(r.fu.start(id)).toMatchObject({ ok: true });
    r.fu.tick();
    const [w] = r.fu.pending();
    expect(w).toMatchObject({ id: `followup:${id}`, key: 'acme/web', kind: 'assist', followup: id, runIn: 'local' });
    expect(w!.context).toBeUndefined();
    expect(w!.resume).toBeUndefined();
    expect(w!.task).toContain('The cache never expires.');
    expect(w!.task).toContain('https://github.com/acme/web/pull/640');
    expect(w!.task).toContain(`<!-- reactor-followup:${id} -->`);
    expect(w!.task).toMatch(/draft/);
    expect(w!.task).toMatch(/Never mark it Ready, add a label, add Autopilot, or merge it/);
  });
  /** @req FR:reactor/followups/start.session.action */
  it('picks the action by kind', () => {
    const f = { title: 'Fix the cache', brief: 'x' };
    expect(followupAction({ ...f, kind: 'catalyst-fix' })).toBe('/catalyst:fix');
    expect(followupAction({ ...f, kind: 'pr' })).toBe('/catalyst:change');
    expect(followupAction({ kind: 'pr', title: 'Add a retry setting', brief: 'A new setting.' })).toBe('/catalyst:create');
    expect(followupAction({ ...f, kind: 'issue' })).toBe('/catalyst:change');
  });
  /** @req FR:reactor/followups/start.session.create */
  it('tells an issue session to end with an issue and no PR', () => {
    const t = followupTask({ id: 'abc', repo: 'a/b', kind: 'issue', title: 'T', brief: 'B', sources: [], state: 'queued', at: '' });
    expect(t).toMatch(/End with one GitHub issue in a\/b/);
    expect(t).toMatch(/Open no PR/);
  });
  /** @req FR:reactor/followups/start.monitor @req FR:reactor/followups/start.link */
  it('writes the start and the end to History with the source, repo, and kind, and links the result in the context', async () => {
    const { r, id } = await started();
    r.fu.start(id);
    r.fu.started(id, 'run1');
    expect(r.fu.list()[0]).toMatchObject({ state: 'running', run: 'run1' });
    expect(r.history.at(-1)).toMatchObject({ key: 'acme/web', action: 'followup', what: 'Started a suggested task: Fix the cache', items: ['Source: acme / web 640', 'Repo: acme/web', 'Kind: pr'] });
    await r.fu.report(PR, 'Opened https://github.com/acme/web/pull/650 as a draft.', { followup: id });
    r.fu.ended(id, { status: 'done' });
    expect(r.fu.list()[0]).toMatchObject({ state: 'done', url: 'https://github.com/acme/web/pull/650' });
    expect(r.history.at(-1)).toMatchObject({ what: 'Finished a suggested task: Fix the cache', outcome: 'done' });
    await flush();
    expect(r.context.at(-1)).toEqual(['[Suggested task Done] acme/web (pr): Fix the cache https://github.com/acme/web/pull/650']);
  });
  /** @req FR:reactor/followups/start.fail */
  it('marks a failed session Failed with the one-line cause, offers Try again, and never starts it by itself', async () => {
    const { r, id } = await started();
    r.fu.start(id);
    r.fu.started(id, 'run1');
    r.fu.ended(id, { status: 'failed', error: 'The session ended\nwith an error.' });
    expect(r.fu.list()[0]).toMatchObject({ state: 'failed', reason: 'The session ended with an error.' });
    r.fu.tick();
    expect(r.fu.pending()).toEqual([]);
    expect(r.fu.start(id)).toMatchObject({ ok: true });
    r.fu.tick();
    expect(r.fu.pending()).toHaveLength(1);
  });
  /** @req FR:reactor/followups/start.session.nospawn */
  it('lists the lines of a suggested task session as items that wait, and never starts them by itself', async () => {
    const r = rig({ values: { 'queue.followups.auto': 'safe' } });
    await r.fu.report(PR, line(web));
    const id = r.fu.list()[0]!.id;
    r.fu.start(id);
    r.fu.started(id, 'run1');
    await r.fu.report('acme/web#999', line({ ...web, title: 'Child' }), { followup: id });
    r.fu.tick();
    expect(r.fu.list().find((f) => f.title === 'Child')).toMatchObject({ state: 'waiting', nospawn: true, sources: [{ pr: PR }] });
    expect(r.fu.pending()).toEqual([]);
  });
});

describe('the repo folder', () => {
  /** @req FR:reactor/followups/repo.clone @req FR:reactor/followups/repo.clone.state */
  it('clones a repo that has no copy, shows Queued with Cloning, and starts the session after the clone', async () => {
    let done!: () => void;
    const clone = vi.fn(() => new Promise<{ ok: true }>((ok) => { done = () => ok({ ok: true }); }));
    const r = rig({ hasRepo: () => false, clone });
    await r.fu.report(PR, line({ ...web, repo: 'acme/api' }));
    const id = r.fu.list()[0]!.id;
    r.fu.start(id);
    r.fu.tick(); r.fu.tick();
    expect(clone).toHaveBeenCalledTimes(1);
    expect(clone).toHaveBeenCalledWith('acme/api');
    expect(r.fu.list()[0]).toMatchObject({ state: 'queued', reason: 'Cloning acme/api' });
    expect(r.fu.pending()).toEqual([]);
    done(); await flush();
    expect(r.fu.list()[0]!.reason).toBeUndefined();
    expect(r.fu.pending()).toHaveLength(1);
  });
  /** @req FR:reactor/followups/repo.clone.fail */
  it('fails the suggested task with the plain cause when the clone fails, and starts no session', async () => {
    const r = rig({ hasRepo: () => false, clone: async () => ({ ok: false, error: 'No access to acme/api' }) });
    await r.fu.report(PR, line({ ...web, repo: 'acme/api' }));
    const id = r.fu.list()[0]!.id;
    r.fu.start(id);
    r.fu.tick(); await flush();
    expect(r.fu.list()[0]).toMatchObject({ state: 'failed', reason: 'No access to acme/api' });
    expect(r.fu.pending()).toEqual([]);
  });
});

describe('auto-start', () => {
  const safe = { 'queue.followups.auto': 'safe' };
  /** @req FR:reactor/followups/policy.setting */
  it('starts nothing by itself with the default setting', async () => {
    const r = rig();
    await r.fu.report(PR, line(web));
    r.fu.tick();
    expect(r.fu.list()[0]!.state).toBe('waiting');
  });
  /** @req FR:reactor/followups/policy.auto @req FR:reactor/followups/policy.never */
  it('starts only a pr of the repo of the source PR, and never another repo, the Catalyst repo, an issue, or catalyst-fix', async () => {
    const r = rig({ values: safe });
    await r.fu.report(PR, [line(web), line({ ...web, repo: 'acme/api', title: 'Other repo' }), line({ ...web, kind: 'issue', title: 'An issue' }), line({ ...web, kind: 'catalyst-fix', title: 'A fix' }), line({ ...web, repo: 'evil/x', title: 'Evil' })].join('\n'));
    r.fu.tick();
    expect(r.fu.list().map((f) => [f.title, f.state])).toEqual([['Fix the cache', 'queued'], ['Other repo', 'waiting'], ['An issue', 'waiting'], ['A fix', 'dismissed'], ['Evil', 'not-allowed']]);
  });
  /** @req FR:reactor/followups/policy.rate */
  it('starts at most one for each source PR and 3 in an hour, and leaves the rest Waiting', async () => {
    const r = rig({ values: safe });
    await r.fu.report(PR, `${line(web)}\n${line({ ...web, title: 'Second' })}`);
    r.fu.tick();
    expect(r.fu.list().map((f) => f.state)).toEqual(['queued', 'waiting']);
    for (const n of [701, 702, 703]) await r.fu.report(`acme/web#${n}`, line({ ...web, title: `Item ${n}` }));
    r.fu.tick();
    expect(r.fu.list().filter((f) => f.autoAt)).toHaveLength(3);
    expect(r.fu.list().find((f) => f.title === 'Item 703')!.state).toBe('waiting');
    r.t.now += 61 * 60_000;
    r.fu.tick();
    expect(r.fu.list().find((f) => f.title === 'Item 703')!.state).toBe('queued');
  });
  /** @req FR:reactor/followups/policy.off */
  it('starts nothing by itself while Auto-sweep is off', async () => {
    const r = rig({ values: safe, auto: false });
    await r.fu.report(PR, line(web));
    r.fu.tick();
    expect(r.fu.list()[0]!.state).toBe('waiting');
  });
});

describe('the owner starts a suggested task from the Comment box', () => {
  const own = { pr: PR, repo: 'acme/api', kind: 'pr', text: 'Add a retry to the client.\nIt fails on a flaky network.' };
  /** @req FR:reactor/followups/own.option.repos */
  it('offers the repo of the PR, the known repos, and the Catalyst repo, and no other', () => {
    expect(rig().fu.options(PR)).toEqual({ repos: ['acme/web', 'acme/api', 'xerilium/catalyst'], catalyst: 'xerilium/catalyst' });
  });
  /** @req FR:reactor/followups/own.post @req FR:reactor/followups/own.start @req FR:reactor/followups/own.approve */
  it('posts the comment with the Reactor prefix and the repo and kind, then queues the session with no approval, whatever the auto setting', async () => {
    const r = rig({ values: { 'queue.followups.auto': 'off' } });
    const res = await r.fu.startOwn(own);
    expect(res).toMatchObject({ ok: true, followup: { state: 'queued', repo: 'acme/api', kind: 'pr', sources: [{ pr: PR, origin: 'owner' }] } });
    expect(r.posted).toHaveLength(1);
    expect(r.posted[0]![0]).toBe(PR);
    expect(r.posted[0]![1]).toMatch(/^⚛️ \[Catalyst\]\[Reactor\] Starting a suggested task \(pr\) in acme\/api\./);
    expect(r.posted[0]![1]).toContain('It fails on a flaky network.');
    r.fu.tick();
    expect(r.fu.pending()).toHaveLength(1);
    expect(r.fu.pending()[0]!.task).toContain('/catalyst:create');
  });
  /** @req FR:reactor/followups/own.post.fail */
  it('starts no session when the post fails, and says the plain cause', async () => {
    const r = rig({ post: async () => { throw new Error('GitHub said 403'); } });
    const res = await r.fu.startOwn(own);
    expect(res).toMatchObject({ ok: false, status: 502, message: expect.stringContaining('GitHub said 403') });
    expect(r.fu.list()).toEqual([]);
  });
  /** @req FR:reactor/followups/own.dedupe */
  it('shows a match and posts nothing until the owner picks Start anyway, which starts it', async () => {
    const r = rig();
    await r.fu.report(PR, line({ repo: 'acme/api', kind: 'pr', title: 'Add a retry to the client.', brief: 'x' }));
    const first = await r.fu.startOwn(own);
    expect(first).toMatchObject({ ok: false, status: 409, match: { title: 'Add a retry to the client.', state: 'waiting' } });
    expect(r.posted).toEqual([]);
    const again = await r.fu.startOwn({ ...own, anyway: true });
    expect(again).toMatchObject({ ok: true, followup: { state: 'queued' } });
    expect(r.posted).toHaveLength(1);
    expect(r.fu.list()).toHaveLength(1);
    expect(r.fu.list()[0]!.sources.map((s) => s.origin)).toEqual(['report', 'owner']);
  });
  /** @req FR:reactor/followups/own.dedupe.allow @req FR:reactor/followups/own.option.kind */
  it('refuses a repo outside the list, and catalyst-fix for any repo but the Catalyst repo', async () => {
    const r = rig();
    expect(await r.fu.startOwn({ ...own, repo: 'evil/secret' })).toMatchObject({ ok: false, status: 403 });
    expect(await r.fu.startOwn({ ...own, kind: 'catalyst-fix' })).toMatchObject({ ok: false, status: 400 });
    expect(await r.fu.startOwn({ ...own, repo: 'xerilium/catalyst', kind: 'catalyst-fix' })).toMatchObject({ ok: true });
    expect(await r.fu.startOwn({ ...own, text: '  ' })).toMatchObject({ ok: false, status: 400 });
    expect(r.posted).toHaveLength(1);
  });
});

describe('never the same suggested task twice', () => {
  /** @req FR:reactor/followups/track.keep @req FR:reactor/followups/track.private */
  it('saves to the file, keeps Queued and Done on a restart, and holds no secret', async () => {
    const r = rig();
    await r.fu.report(PR, [line(web), line({ ...web, title: 'Two' })].join('\n'));
    const [a, b] = r.fu.list();
    r.fu.start(a!.id); r.fu.start(b!.id);
    r.fu.started(b!.id, 'run1'); r.fu.ended(b!.id, { status: 'done' });
    const again = r.make();
    expect(again.list().map((f) => f.state)).toEqual(['queued', 'done']);
    again.tick();
    expect(again.pending().map((w) => w.followup)).toEqual([a!.id]);
    expect(readFileSync(r.file, 'utf8')).not.toMatch(/token|password|secret/i);
  });
  /** @req FR:reactor/followups/track.keep.restart */
  it('marks a Running suggested task whose session is gone Failed with a line, and does not start it again', async () => {
    const r = rig();
    await r.fu.report(PR, line(web));
    const id = r.fu.list()[0]!.id;
    r.fu.start(id); r.fu.started(id, 'run1');
    const again = r.make();
    expect(again.list()[0]).toMatchObject({ state: 'failed', reason: 'Reactor stopped while this ran' });
    again.tick();
    expect(again.pending()).toEqual([]);
  });
  /** @req FR:reactor/followups/track.drop */
  it('drops the suggested task of a closed source PR after 30 days, and keeps one that runs', async () => {
    let closed = false;
    const r = rig({ sourceClosed: () => closed });
    await r.fu.report(PR, [line(web), line({ ...web, title: 'Two' })].join('\n'));
    const [a, b] = r.fu.list();
    r.fu.start(b!.id); r.fu.started(b!.id, 'run1');
    closed = true;
    r.fu.tick();
    r.t.now += DROP_MS - 1000; r.fu.tick();
    expect(r.fu.list()).toHaveLength(2);
    r.t.now += 2000; r.fu.tick();
    expect(r.fu.list().map((f) => f.id)).toEqual([b!.id]);
    expect(a).toBeDefined();
  });
});

describe('work in the scope of the source PR', () => {
  const brief = 'In src/resources/playbooks/loop.md and .xe/features/pr/spec.md, the final sync still skips. Change it.';
  const item = (o: Record<string, unknown> = {}) => line({ repo: 'o/r', kind: 'pr', title: 'Plain final sync', brief, ...o });
  const files = vi.fn(async () => ['src/resources/playbooks/loop.md', '.xe/features/pr/spec.md', 'x.ts']);

  /** @req FR:reactor/followups/report.scope */
  it('is held with the PR named, and never starts', async () => {
    const r = rig({ prFiles: files });
    await r.fu.report('o/r#5', item());
    const f = r.fu.list()[0]!;
    expect(f).toMatchObject({ state: 'not-allowed', reason: expect.stringContaining('r 5') });
    expect(r.fu.start(f.id).ok).toBe(false);
    expect(r.fu.pending()).toEqual([]);
  });
  /** @req FR:reactor/followups/report.scope */
  it.each([
    ['a file the PR does not change', { brief: 'Change src/other/file.ts and x.ts in src/resources/playbooks/loop.md' }],
    ['no file named', { brief: 'Make the cache expire.' }],
    ['an issue', { kind: 'issue' }],
  ])('lists as usual with %s', async (_n, o) => {
    const r = rig({ prFiles: files });
    await r.fu.report('o/r#5', item(o));
    expect(r.fu.list()[0]!.state).toBe('waiting');
  });
  /** @req FR:reactor/followups/start.session.scope */
  it('is named in the task of a session', async () => {
    const r = rig();
    await r.fu.report('o/r#5', item());
    r.fu.start(r.fu.list()[0]!.id);
    r.fu.tick();
    expect(r.fu.pending()[0]!.task).toMatch(/in the scope of that PR, change nothing and open no PR/);
  });
  /** @req FR:reactor/followups/track.keep.adopt */
  it('stays running when its session is adopted after a restart', async () => {
    const r = rig();
    await r.fu.report('o/r#5', item());
    const { id } = r.fu.list()[0]!;
    r.fu.start(id);
    r.fu.started(id, 'run1');
    const again = r.make();
    again.resumed(id, 'run1');
    expect(again.list()[0]).toMatchObject({ state: 'running', run: 'run1' });
    expect(again.list()[0]!.reason).toBeUndefined();
    again.ended(id, { status: 'done' });
    expect(again.list()[0]!.state).toBe('done');
  });
});

// @req FR:reactor/followups/list.owner
describe('a suggested task that is no suggestion', () => {
  it('lists no fault of Catalyst or Reactor for the owner', async () => {
    const r = rig();
    await r.fu.report(PR, [
      line({ repo: 'xerilium/catalyst', kind: 'catalyst-fix', title: 'Fix the pr script', brief: 'It fails in a stacked PR.' }),
      line({ repo: 'xerilium/catalyst', kind: 'pr', title: 'Read the labels once', brief: 'Change src/resources/skills/pr-review.' }),
      line({ ...web, title: 'Delete a stray branch', brief: 'Delete the branch reactor/run-abc123 from the clone.' }),
    ].join('\n'));
    expect(r.fu.list().filter((f) => f.state === 'waiting')).toEqual([]);
    expect(r.history.map((h) => h.what).join(' ')).toMatch(/not yours/);
  });
  // @req FR:reactor/followups/report.dedupe.fixed
  it('drops a task that an open or merged PR already fixes', async () => {
    const prs = vi.fn(async () => [{ url: 'https://github.com/acme/web/pull/9', title: 'Fix the cache expiry of the API', body: '' }]);
    const r = rig({ prs });
    await r.fu.report(PR, line({ ...web, title: 'Fix the API cache expiry' }));
    expect(r.fu.list()[0]).toMatchObject({ state: 'already-open', url: 'https://github.com/acme/web/pull/9' });
  });
  // @req FR:reactor/followups/report.dedupe.fixed
  it('looks again at a task that waits, and drops it once a PR fixes it', async () => {
    let fixed = false;
    const r = rig({ prs: async () => (fixed ? [{ url: 'https://github.com/acme/web/pull/9', title: 'Fix the cache', body: '' }] : []) });
    await r.fu.report(PR, line({ ...web, title: 'Fix the cache for good' }));
    expect(r.fu.list()[0]!.state).toBe('waiting');
    fixed = true;
    r.t.now += 3_600_001;
    r.fu.tick();
    await flush();
    expect(r.fu.list()[0]!.state).toBe('already-open');
  });
  // @req FR:reactor/followups/report.line.source
  it('asks for source files and never names a file under node_modules', async () => {
    const r = rig();
    await r.fu.report(PR, line({ ...web, brief: 'Change node_modules/@acme/kit/src/cache.ts to expire.' }));
    expect(r.fu.list()[0]!.brief).not.toContain('node_modules');
    expect(FOLLOWUP_PROMPT).toContain('node_modules');
  });
});
