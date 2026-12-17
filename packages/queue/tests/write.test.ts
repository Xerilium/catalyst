import { describe, expect, it } from 'vitest';
import type { Fetch } from '../src/github';
import { GitHubWriter, WriteError, commandFor, labelNames, repoClassOf } from '../src/write';

/** A fake GitHub: no request leaves the process. Records each one. */
function fake(routes: Record<string, { status?: number; json?: unknown }>) {
  const calls: { method: string; url: string; body?: string; headers: Record<string, string> }[] = [];
  const f: Fetch = async (url, init) => {
    calls.push({ method: init.method, url, body: init.body, headers: init.headers });
    const r = routes[`${init.method} ${url.replace('https://api.github.com', '')}`];
    const status = r?.status ?? (r ? 200 : 404);
    return { ok: status < 400, status, json: async () => r?.json ?? {} };
  };
  return { f, calls };
}
const b64 = (o: unknown) => ({ content: Buffer.from(JSON.stringify(o)).toString('base64') });
const CFG = 'GET /repos/o/r/contents/.xe/config/catalyst.json';
const PR_LABELS = (n: string[]) => ({ 'GET /repos/o/r/issues/5/labels?per_page=100': { json: n.map((name) => ({ name })) } });
const LABEL = (name: string) => ({ [`GET /repos/o/r/labels/${encodeURIComponent(name)}`]: { json: { name } } });

describe('label names', () => {
  // @req FR:reactor/actions/label.name
  it('takes a custom name, then the style name, then the other style', () => {
    expect(labelNames('blocker', {})).toEqual(['Release: Blocker ⛔', 'release blocker']);
    expect(labelNames('blocker', { style: 'simple' })).toEqual(['release blocker', 'Release: Blocker ⛔']);
    expect(labelNames('live', { names: { 'needs-live-test': 'Live!' } })[0]).toBe('Live!');
  });
});

describe('repo class and commands', () => {
  // @req FR:reactor/actions/dispatch.command.catalyst
  // @req FR:reactor/actions/dispatch.command.other
  it('defaults a command by the class of the repo', () => {
    expect(commandFor('review', 'catalyst', 'o/r', 5, {})).toBe('/catalyst:pr-review 5');
    expect(commandFor('sweep', 'catalyst', 'o/r', 5, {})).toBe('/catalyst:pr-sweep 5');
    expect(commandFor('review', 'other', 'o/r', 5, {})).toBe('/pr-review 5');
    expect(commandFor('sweep', 'other', 'o/r', 5, {})).toBe('/pr-update 5; /pr-review 5');
  });
  // @req FR:reactor/actions/dispatch.command.setting
  it('takes the setting of the class and kind, with the PR and repo filled in', () => {
    const v = { 'queue.cmd.review.other': '/my-review {repo}#{pr}', 'queue.cmd.sweep.catalyst': '  ' };
    expect(commandFor('review', 'other', 'o/r', 5, v)).toBe('/my-review o/r#5');
    expect(commandFor('sweep', 'catalyst', 'o/r', 5, v)).toBe('/catalyst:pr-sweep 5');
  });
  it('is Catalyst when the repo has a Catalyst config', () => {
    expect(repoClassOf({ catalyst: true, labels: {} })).toBe('catalyst');
    expect(repoClassOf({ catalyst: false, labels: {} })).toBe('other');
  });
});

describe('GitHubWriter', () => {
  const make = (routes: Parameters<typeof fake>[0], audit: unknown[] = []) => { const x = fake(routes); return { ...x, w: new GitHubWriter('tok', x.f, { audit: (e) => audit.push(e) }), audit }; };

  // @req FR:reactor/actions/approve.review
  // @req FR:reactor/queue-feed/private.write.allow
  it('submits an approving review and nothing else', async () => {
    const { w, calls, audit } = make({ 'POST /repos/o/r/pulls/5/reviews': { json: { id: 9 } } });
    await w.approve('o/r', 5);
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['POST https://api.github.com/repos/o/r/pulls/5/reviews']);
    expect(JSON.parse(calls[0]!.body!)).toEqual({ event: 'APPROVE' });
    expect(calls[0]!.headers.Authorization).toBe('Bearer tok');
    // @req FR:reactor/queue-feed/private.write.audit
    expect(audit).toEqual([{ repo: 'o/r', number: 5, step: 'approve' }]);
    expect(JSON.stringify(audit)).not.toContain('tok');
  });
  // @req FR:reactor/actions/approve.review.own
  it('says why GitHub refuses an approval', async () => {
    const { w } = make({ 'POST /repos/o/r/pulls/5/reviews': { status: 422, json: { message: 'Can not approve your own pull request' } } });
    await expect(w.approve('o/r', 5)).rejects.toMatchObject({ status: 422, message: 'Can not approve your own pull request' });
  });
  it('does not send the token in an error', async () => {
    const { w } = make({ 'POST /repos/o/r/pulls/5/reviews': { status: 401 } });
    const e = await w.approve('o/r', 5).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(WriteError);
    expect((e as Error).message).not.toContain('tok');
  });

  // @req FR:reactor/actions/label.toggle
  it('adds the label when the PR lacks it', async () => {
    const { w, calls } = make({ [CFG]: { status: 404 }, ...PR_LABELS(['bug']), ...LABEL('Release: Blocker ⛔'), 'POST /repos/o/r/issues/5/labels': {} });
    expect(await w.setLabel('o/r', 5, 'blocker')).toEqual({ label: 'Release: Blocker ⛔', added: true });
    const post = calls.find((c) => c.method === 'POST')!;
    expect(JSON.parse(post.body!)).toEqual({ labels: ['Release: Blocker ⛔'] });
  });
  it('removes the label when the PR has it', async () => {
    const { w, calls } = make({ [CFG]: { status: 404 }, ...PR_LABELS(['Release: Blocker ⛔']), [`DELETE /repos/o/r/issues/5/labels/${encodeURIComponent('Release: Blocker ⛔')}`]: {} });
    expect(await w.setLabel('o/r', 5, 'blocker')).toEqual({ label: 'Release: Blocker ⛔', added: false });
    expect(calls.map((c) => c.method)).toEqual(['GET', 'GET', 'DELETE']);
  });
  // @req FR:reactor/actions/label.toggle.idempotent
  it('treats an add of a held label and a remove of a missing one as done', async () => {
    const held = make({ [CFG]: { status: 404 }, ...PR_LABELS(['Release: Stretch 🍒']) });
    expect(await held.w.setLabel('o/r', 5, 'stretch', 'add')).toMatchObject({ added: true });
    expect(held.calls.some((c) => c.method !== 'GET')).toBe(false);
    const none = make({ [CFG]: { status: 404 }, ...PR_LABELS([]) });
    expect(await none.w.setLabel('o/r', 5, 'stretch', 'remove')).toMatchObject({ added: false });
    expect(none.calls.some((c) => c.method !== 'GET')).toBe(false);
    const gone = make({ [CFG]: { status: 404 }, ...PR_LABELS(['Release: Stretch 🍒']), [`DELETE /repos/o/r/issues/5/labels/${encodeURIComponent('Release: Stretch 🍒')}`]: { status: 404 } });
    expect(await gone.w.setLabel('o/r', 5, 'stretch', 'remove')).toMatchObject({ added: false });
  });
  // @req FR:reactor/actions/label.name
  it('uses the label name the repo configures', async () => {
    const { w, calls } = make({ [CFG]: { json: b64({ labels: { names: { 'release-priority': 'P1' } } }) }, ...PR_LABELS([]), ...LABEL('P1'), 'POST /repos/o/r/issues/5/labels': {} });
    expect((await w.setLabel('o/r', 5, 'priority')).label).toBe('P1');
    expect(JSON.parse(calls.find((c) => c.method === 'POST')!.body!)).toEqual({ labels: ['P1'] });
  });
  it('falls back to the other naming style when the repo uses it', async () => {
    const { w } = make({ [CFG]: { status: 404 }, ...PR_LABELS([]), ...LABEL('needs live test'), 'POST /repos/o/r/issues/5/labels': {} });
    expect((await w.setLabel('o/r', 5, 'live')).label).toBe('needs live test');
  });
  // @req FR:reactor/actions/label.name.missing
  it('fails, and creates nothing, when the repo has no such label', async () => {
    const { w, calls } = make({ [CFG]: { status: 404 }, ...PR_LABELS([]) });
    await expect(w.setLabel('o/r', 5, 'blocker')).rejects.toMatchObject({ status: 404, message: expect.stringContaining('Release: Blocker ⛔') });
    expect(calls.some((c) => c.method === 'POST' || c.method === 'PUT')).toBe(false);
  });
  it('sets the Autopilot label by the name the caller gives', async () => {
    const { w } = make({ [CFG]: { status: 404 }, ...PR_LABELS([]), ...LABEL('Custom AP'), 'POST /repos/o/r/issues/5/labels': {} });
    expect((await w.setLabel('o/r', 5, 'autopilot', 'add', 'Custom AP')).label).toBe('Custom AP');
  });
  it('reads whether the repo is a Catalyst repo, and keeps the answer for a while', async () => {
    let t = 0;
    const x = fake({ [CFG]: { json: b64({ labels: { style: 'simple' } }) } });
    const w = new GitHubWriter('tok', x.f, { now: () => t });
    expect(await w.repoInfo('o/r')).toEqual({ catalyst: true, labels: { style: 'simple' } });
    await w.repoInfo('o/r');
    expect(x.calls).toHaveLength(1);
    t = 10 * 60_000;
    await w.repoInfo('o/r');
    expect(x.calls).toHaveLength(2);
    expect((await make({ [CFG]: { status: 404 } }).w.repoInfo('o/r')).catalyst).toBe(false);
  });
});
