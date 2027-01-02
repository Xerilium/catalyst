import { describe, expect, it, vi } from 'vitest';
import type { Fetch } from '../src/github';
import { COMMAND_STEPS, FALLBACK, REPO_COMMANDS_KEY, fallbackCommand, parseRepoCommands, stringifyRepoCommands } from '../src/commands';
import { AUTOPILOT_LABEL, GitHubWriter, WriteError, commandFor, labelNames, repoClassOf } from '../src/write';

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
// @req FR:reactor/actions/label.importance
describe('importance labels are exclusive', () => {
  const make = (routes: Parameters<typeof fake>[0]) => { const x = fake(routes); return { ...x, w: new GitHubWriter('tok', x.f) }; };
  it('removes the other importance labels when it adds one, and heals a double label on a set of one it has', async () => {
    const drop = (n: string) => `DELETE /repos/o/r/issues/5/labels/${encodeURIComponent(n)}`;
    const a = make({ [CFG]: { status: 404 }, ...PR_LABELS(['bug', 'Release: Stretch 🍒']), ...LABEL('Release: Blocker ⛔'), 'POST /repos/o/r/issues/5/labels': {}, [drop('Release: Stretch 🍒')]: {} });
    expect(await a.w.setLabel('o/r', 5, 'blocker', 'add')).toEqual({ label: 'Release: Blocker ⛔', added: true });
    expect(a.calls.filter((c) => c.method === 'DELETE').map((c) => c.url)).toEqual([`https://api.github.com/repos/o/r/issues/5/labels/${encodeURIComponent('Release: Stretch 🍒')}`]);
    const b = make({ [CFG]: { status: 404 }, ...PR_LABELS(['Release: Blocker ⛔', 'Release: Priority ⭐', 'Release: Stretch 🍒']), [drop('Release: Priority ⭐')]: {}, [drop('Release: Stretch 🍒')]: {} });
    expect(await b.w.setLabel('o/r', 5, 'blocker', 'add')).toEqual({ label: 'Release: Blocker ⛔', added: true });
    expect(b.calls.filter((c) => c.method === 'DELETE')).toHaveLength(2);
  });
  // @req FR:reactor/actions/label.replace
  it('removes the replaced label in the same call', async () => {
    const c = make({ [CFG]: { status: 404 }, ...PR_LABELS(['Release: Blocker ⛔']), ...LABEL('Release: Priority ⭐'), 'POST /repos/o/r/issues/5/labels': {}, [`DELETE /repos/o/r/issues/5/labels/${encodeURIComponent('Release: Blocker ⛔')}`]: {} });
    await c.w.setLabel('o/r', 5, 'priority', 'add', undefined, 'blocker');
    expect(c.calls.map((x) => x.method)).toEqual(['GET', 'GET', 'GET', 'POST', 'DELETE'].slice(0, c.calls.length));
    expect(c.calls.filter((x) => x.method === 'DELETE')).toHaveLength(1);
  });
});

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
  // @req FR:reactor/actions/dispatch.command.catalyst.fixed
  it('keeps the commands of a Catalyst repo fixed', () => {
    const v = { [REPO_COMMANDS_KEY]: JSON.stringify({ 'o/r': { review: '/mine', sweep: '/mine' } }) };
    expect(commandFor('review', 'catalyst', 'o/r', 5, v)).toBe('/catalyst:pr-review 5 autonomous');
    expect(commandFor('sweep', 'catalyst', 'o/r', 5, v)).toBe('/catalyst:pr-sweep 5 autonomous');
  });
  // @req FR:reactor/actions/dispatch.command.loop
  describe('the command of a Loop', () => {
    const own = { [REPO_COMMANDS_KEY]: JSON.stringify({ 'o/r': { loop: '/my-loop {repo}#{pr}' } }) };
    const some = { [REPO_COMMANDS_KEY]: JSON.stringify({ 'o/r': { review: '/my-review {pr}', update: '/my-update {pr}' } }) };
    const no = (t: string) => { expect(t).not.toMatch(/merge the|gh pr merge|add-label|--add-label/i); expect(t).toMatch(/never merge/i); expect(t).toMatch(/never add or remove a label/i); };
    it('takes the own loop command of a repo that is not a Catalyst repo, and ignores one saved for a Catalyst repo', () => {
      expect(commandFor('loop', 'other', 'o/r', 5, own)).toBe('/my-loop o/r#5');
      expect(commandFor('loop', 'catalyst', 'o/r', 5, own)).toBe('/catalyst:pr-loop 5');
      const all = { [REPO_COMMANDS_KEY]: JSON.stringify({ 'o/r': { loop: '/l', review: '/r', update: '/u', sweep: '/s' } }) };
      expect(commandFor('review', 'catalyst', 'o/r', 5, all)).toBe('/catalyst:pr-review 5 autonomous');
      expect(commandFor('sweep', 'catalyst', 'o/r', 5, all)).toBe('/catalyst:pr-sweep 5 autonomous');
    });
    it('runs the Catalyst loop in a Catalyst repo with no loop command of its own', () => {
      expect(commandFor('loop', 'catalyst', 'o/r', 5, {})).toBe('/catalyst:pr-loop 5');
      expect(commandFor('loop', 'catalyst', 'o/r', 5, some)).toBe('/catalyst:pr-loop 5');
    });
    const REV = 'Review it with /pr-review 5';
    const UPD = 'with /pr-update 5';
    const DIRECT_REV = 'Review the diff yourself';
    const DIRECT_UPD = 'Fix the real findings yourself: Edit, commit, and push to the PR branch';
    const check = (t: string) => { expect(t).toContain('PR 5 of o/r'); expect(t).toContain('at most 5 rounds'); expect(t).toContain('REACTOR-LOOP: clean | dirty | escalated'); expect(t).toContain('REACTOR-QUESTION'); expect(t).not.toMatch(/[{}]/); no(t); };
    it('uses both commands of the repo, and names no direct step', () => {
      const t = commandFor('loop', 'other', 'o/r', 5, {}, false, { review: '/pr-review {pr}', update: '/pr-update {pr}' });
      check(t);
      expect(t).toContain(REV); expect(t).toContain(UPD);
      expect(t).not.toContain(DIRECT_REV); expect(t).not.toContain(DIRECT_UPD);
    });
    it('uses the review command and does the fix step directly when the repo has no update command', () => {
      const t = commandFor('loop', 'other', 'o/r', 5, {}, false, { review: '/pr-review {pr}' });
      check(t);
      expect(t).toContain(REV); expect(t).toContain(DIRECT_UPD);
      expect(t).not.toMatch(/pr-update/);
    });
    it('reviews the diff directly and uses the update command when the repo has no review command', () => {
      const t = commandFor('loop', 'other', 'o/r', 5, {}, false, { update: '/pr-update {pr}' });
      check(t);
      expect(t).toContain(DIRECT_REV); expect(t).toContain(UPD);
      expect(t).not.toMatch(/pr-review/);
    });
    it('does both steps directly when the repo has no PR command, and names no command', () => {
      const t = commandFor('loop', 'other', 'o/r', 5, {});
      check(t);
      expect(t).toContain(DIRECT_REV); expect(t).toContain(DIRECT_UPD);
      expect(t).not.toMatch(/pr-review|pr-update/);
    });
    it('takes the review and update commands the owner set for the repo before an installed one', () => {
      const t = commandFor('loop', 'other', 'o/r', 5, some, false, { review: '/pr-review {pr}' });
      check(t);
      expect(t).toContain('Review it with /my-review 5'); expect(t).toContain('with /my-update 5');
      expect(t).not.toContain('/pr-review');
    });
    it('shows the guidance with the PR left open as the placeholder of the editor, and lists loop as a step', () => {
      expect(COMMAND_STEPS).toContain('loop');
      expect(fallbackCommand('loop')).toContain('PR {pr} of {repo}');
      expect(parseRepoCommands(JSON.stringify({ 'O/R': { loop: ' /x ' } }))).toEqual({ 'o/r': { loop: '/x' } });
    });
  });
  // @req FR:reactor/actions/dispatch.command.repo
  it('takes the commands of the repo, with the PR and repo filled in', () => {
    const v = { [REPO_COMMANDS_KEY]: JSON.stringify({ 'O/R': { review: '/my-review {repo}#{pr}', sweep: '/my-sweep {pr}' } }) };
    expect(commandFor('review', 'other', 'o/r', 5, v)).toBe('/my-review o/r#5');
    expect(commandFor('sweep', 'other', 'o/r', 5, v, true)).toBe('/my-sweep 5');
    expect(commandFor('review', 'other', 'o/other', 5, v)).toContain('/pr-review 5 autonomous');
  });
  // @req FR:reactor/actions/dispatch.command.sweep
  it('sweeps with Update on an authored PR and Review on any other when the repo has no Sweep', () => {
    const v = { [REPO_COMMANDS_KEY]: JSON.stringify({ 'o/r': { update: '/my-update {pr}' } }) };
    expect(commandFor('sweep', 'other', 'o/r', 5, v, true)).toBe('/my-update 5');
    expect(commandFor('sweep', 'other', 'o/r', 5, v, false)).toContain('/pr-review 5 autonomous, escalate anything that changes UX/API or product quality');
  });
  // @req FR:reactor/actions/dispatch.command.fallback
  it('falls back to the bundled guidance, word for word, for the repo', () => {
    expect(commandFor('review', 'other', 'o/r', 5, {})).toBe('/pr-review 5 autonomous, escalate anything that changes UX/API or product quality; start each GitHub comment with ⚛️ [Catalyst][your AI tool]');
    expect(commandFor('sweep', 'other', 'o/r', 5, {}, true)).toBe("/pr-update 5 autonomous, validate feedback, don't guess; research-analyze-act unbiased in best interest of o/r users; escalate anything that changes UX/API or risks negative impact to product quality for human review; start each GitHub comment with ⚛️ [Catalyst][your AI tool]; push a fix before you resolve its thread, resolve each thread your reply settles, and leave open only a question or a hold");
    expect(fallbackCommand('update')).toContain('{repo} users');
    // Without Catalyst the run must still tag its comments and close the threads it settles.
    for (const s of ['review', 'update', 'loop'] as const) expect(fallbackCommand(s)).toContain('⚛️ [Catalyst]');
    expect(fallbackCommand('update')).toContain('resolve each thread your reply settles');
    expect(fallbackCommand('loop')).toContain('resolve each thread your reply settles');
    expect(FALLBACK.source).toContain('PR sweep worker');
  });
  it('reads bad command text as no commands', () => {
    expect(parseRepoCommands('not json')).toEqual({});
    expect(parseRepoCommands('[]')).toEqual({});
    expect(stringifyRepoCommands({ 'o/r': { sweep: ' ' } })).toBe('');
    expect(parseRepoCommands(stringifyRepoCommands({ 'O/R': { update: ' /u ' } }))).toEqual({ 'o/r': { update: '/u' } });
  });
  it('is Catalyst when the repo has a Catalyst config', () => {
    expect(repoClassOf({ catalyst: true, labels: {} })).toBe('catalyst');
    expect(repoClassOf({ catalyst: false, labels: {} })).toBe('other');
  });
});

describe('GitHubWriter', () => {
  const make = (routes: Parameters<typeof fake>[0], audit: unknown[] = []) => { const x = fake(routes); return { ...x, w: new GitHubWriter('tok', x.f, { audit: (e) => audit.push(e) }), audit }; };

  // @req FR:reactor/actions/dispatch.command.sweep
  it('says whether the owner authored the PR, with reads only, and false when a read fails', async () => {
    const yes = make({ 'GET /repos/o/r/pulls/5': { json: { user: { login: 'Me' } } }, 'GET /user': { json: { login: 'me' } } });
    expect(await yes.w.authored('o/r', 5)).toBe(true);
    expect(yes.calls.every((c) => c.method === 'GET')).toBe(true);
    const no = make({ 'GET /repos/o/r/pulls/5': { json: { user: { login: 'x' } } }, 'GET /user': { json: { login: 'me' } } });
    expect(await no.w.authored('o/r', 5)).toBe(false);
    expect(await make({}).w.authored('o/r', 5)).toBe(false);
  });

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
  // @req FR:reactor/actions/request-changes
  // @req FR:reactor/queue-feed/private.write.allow
  it('submits a separate Request changes review with a body, and nothing else', async () => {
    const { w, calls, audit } = make({ 'POST /repos/o/r/pulls/5/reviews': { json: { id: 9 } } });
    await w.requestChanges('o/r', 5, 'Please fix the open threads.');
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['POST https://api.github.com/repos/o/r/pulls/5/reviews']);
    expect(JSON.parse(calls[0]!.body!)).toEqual({ event: 'REQUEST_CHANGES', body: 'Please fix the open threads.' });
    expect(audit).toEqual([{ repo: 'o/r', number: 5, step: 'request changes' }]);
  });
  // @req FR:reactor/sweep-driver/wip.start
  // @req FR:reactor/sweep-driver/wip.cost
  describe('ensure a label', () => {
    const WIP = 'Status: WIP';
    it('adds a label the PR lacks with three calls, and never creates the label', async () => {
      const a = make({ 'GET /repos/o/r/issues/5/labels?per_page=100': { json: [{ name: 'bug' }] }, [`GET /repos/o/r/labels/${encodeURIComponent(WIP)}`]: { json: { name: WIP } }, 'POST /repos/o/r/issues/5/labels': {} });
      expect(await a.w.ensureLabel('o/r', 5, WIP)).toEqual({ label: WIP, added: true });
      expect(a.calls.map((c) => c.method)).toEqual(['GET', 'GET', 'POST']);
      expect(JSON.parse(a.calls[2]!.body!)).toEqual({ labels: [WIP] });
      expect(a.audit).toEqual([{ repo: 'o/r', number: 5, step: `add label ${WIP}` }]);
      const b = make({ 'GET /repos/o/r/issues/5/labels?per_page=100': { json: [] } });
      await expect(b.w.ensureLabel('o/r', 5, WIP)).rejects.toMatchObject({ status: 404, message: expect.stringContaining('has no label') });
      expect(b.calls.map((c) => c.method)).toEqual(['GET', 'GET']);
    });
    it('answers added false with one call when the PR has the label already, whatever its case', async () => {
      const a = make({ 'GET /repos/o/r/issues/5/labels?per_page=100': { json: [{ name: 'status: wip' }] } });
      expect(await a.w.ensureLabel('o/r', 5, WIP)).toEqual({ label: 'status: wip', added: false });
      expect(a.calls).toHaveLength(1);
      expect(a.audit).toEqual([]);
    });
  });
  // @req FR:reactor/actions/ready
  describe('take out of draft', () => {
    /** A fake GraphQL: the read answers the PR, the mutation answers ok or an error. */
    const gql = (pr: unknown, mutation: unknown = { data: { markPullRequestReadyForReview: { pullRequest: { isDraft: false } } } }) => {
      const calls: { query: string; variables: Record<string, unknown> }[] = [];
      const f: Fetch = async (url, init) => {
        const b = JSON.parse(init.body ?? '{}') as { query: string; variables: Record<string, unknown> };
        calls.push({ query: b.query, variables: b.variables });
        expect(url).toBe('https://api.github.com/graphql');
        return { ok: true, status: 200, json: async () => (b.query.includes('mutation') ? mutation : { data: { repository: { pullRequest: pr } } }) };
      };
      const audit: unknown[] = [];
      return { calls, audit, w: new GitHubWriter('tok', f, { audit: (e) => audit.push(e) }) };
    };
    it('reads the PR, takes a draft out of draft with the owner token, and audits it once', async () => {
      const x = gql({ id: 'PR_1', isDraft: true, viewerCanUpdate: true });
      await x.w.markReady('o/r', 5);
      expect(x.calls).toHaveLength(2);
      expect(x.calls[0]!.variables).toEqual({ o: 'o', r: 'r', n: 5 });
      expect(x.calls[1]!.query).toContain('markPullRequestReadyForReview');
      expect(x.calls[1]!.variables).toEqual({ id: 'PR_1' });
      expect(x.audit).toEqual([{ repo: 'o/r', number: 5, step: 'take out of draft' }]);
    });
    it('refuses a PR that is not a draft, one the owner cannot edit, a missing one, and a GraphQL error, and marks nothing', async () => {
      const a = gql({ id: 'PR_1', isDraft: false, viewerCanUpdate: true });
      await expect(a.w.markReady('o/r', 5)).rejects.toMatchObject({ status: 409 });
      const b = gql({ id: 'PR_1', isDraft: true, viewerCanUpdate: false });
      await expect(b.w.markReady('o/r', 5)).rejects.toMatchObject({ status: 403 });
      const c = gql(null);
      await expect(c.w.markReady('o/r', 5)).rejects.toMatchObject({ status: 404 });
      for (const x of [a, b, c]) { expect(x.calls).toHaveLength(1); expect(x.audit).toEqual([]); }
      const d = gql({ id: 'PR_1', isDraft: true, viewerCanUpdate: true }, { errors: [{ message: 'Resource not accessible' }] });
      await expect(d.w.markReady('o/r', 5)).rejects.toMatchObject({ status: 403, message: 'Resource not accessible' });
      expect(d.audit).toEqual([]);
    });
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

describe('create the Autopilot label', () => {
  const L = { name: 'Status: 🤖 Autopilot', ...AUTOPILOT_LABEL };
  // @req FR:reactor/app/host.autopilot.enable
  // @req FR:reactor/queue-feed/private.write.allow
  it('creates the label with one POST, with the catalog color and description', async () => {
    const audit = vi.fn();
    const { f, calls } = fake({ 'POST /repos/o/r/labels': { status: 201, json: { name: L.name } } });
    expect(await new GitHubWriter('t', f, { audit }).createLabel('o/r', L)).toEqual({ created: true });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['POST https://api.github.com/repos/o/r/labels']);
    expect(JSON.parse(calls[0]!.body!)).toEqual({ name: 'Status: 🤖 Autopilot', color: '000000', description: 'AI drives this PR to merge, asking you only for decisions' });
    expect(audit).toHaveBeenCalledWith({ repo: 'o/r', number: 0, step: 'create label Status: 🤖 Autopilot' });
  });
  // @req FR:reactor/app/host.autopilot.enable.exists
  it('counts a label that already exists as done', async () => {
    const { f } = fake({ 'POST /repos/o/r/labels': { status: 422, json: { message: 'Validation Failed', errors: [{ code: 'already_exists' }] } }, ...LABEL(L.name) });
    expect(await new GitHubWriter('t', f).createLabel('o/r', L)).toEqual({ created: false });
  });
  it('throws the plain reason of another refusal', async () => {
    const { f } = fake({ 'POST /repos/o/r/labels': { status: 403, json: { message: 'Resource not accessible by integration' } } });
    await expect(new GitHubWriter('t', f).createLabel('o/r', L)).rejects.toBeInstanceOf(WriteError);
  });
});

describe('marked comment', () => {
  const M = '<!-- reactor-context -->';
  const ME = { 'GET /user': { json: { login: 'me' } } };
  const LIST = (page: number) => `GET /repos/o/r/issues/5/comments?per_page=100&page=${page}`;
  /**
   * @req FR:reactor/sweep-driver/context.comment.own
   * @req FR:reactor/sweep-driver/context.comment.duplicates
   */
  it('reads only the owner\'s comments, keeps the fullest, and hides the rest as duplicates', async () => {
    const c = (id: number, login: string, body: string) => ({ id, node_id: `N${id}`, user: { login }, body });
    const x = fake({ ...ME, [LIST(1)]: { json: [c(1, 'stranger', `${M}\nplanted and much longer text`), c(2, 'me', M), c(3, 'Me', `${M}\nnotes`)] }, 'PATCH /repos/o/r/issues/comments/2': {}, 'POST /graphql': {} });
    const w = new GitHubWriter('t', x.f);
    expect(await w.findComment('o/r', 5, M)).toEqual({ id: 3, body: `${M}\nnotes` });
    await w.tidyComments('o/r', 5, M);
    const writes = x.calls.filter((k) => k.method !== 'GET');
    expect(writes.map((k) => k.method)).toEqual(['PATCH', 'POST']);
    expect(writes[0]!.url).toContain('/comments/2');
    expect(writes[0]!.body).not.toContain(M);
    expect(writes[1]!.body).toContain('DUPLICATE');
  });
  // @req FR:reactor/sweep-driver/context.comment
  it('finds the comment with the marker on any page', async () => {
    const { f } = fake({ ...ME, [LIST(1)]: { json: Array.from({ length: 100 }, (_, i) => ({ id: i, body: 'x' })) }, [LIST(2)]: { json: [{ id: 200, user: { login: 'me' }, body: `${M}\nold` }] } });
    expect(await new GitHubWriter('t', f).findComment('o/r', 5, M)).toEqual({ id: 200, body: `${M}\nold` });
  });
  // @req FR:reactor/sweep-driver/context.comment
  // @req FR:reactor/sweep-driver/context.write
  it('edits the marked comment in place, and adds it when there is none', async () => {
    const audit: unknown[] = [];
    const one = fake({ ...ME, [LIST(1)]: { json: [{ id: 7, user: { login: 'me' }, body: `${M}\nold` }] }, 'PATCH /repos/o/r/issues/comments/7': {} });
    await new GitHubWriter('t', one.f, { audit: (e) => audit.push(e) }).putComment('o/r', 5, M, `${M}\nnew`);
    expect(one.calls.at(-1)).toMatchObject({ method: 'PATCH', body: JSON.stringify({ body: `${M}\nnew` }) });
    const none = fake({ ...ME, [LIST(1)]: { json: [] }, 'POST /repos/o/r/issues/5/comments': {} });
    await new GitHubWriter('t', none.f, { audit: (e) => audit.push(e) }).putComment('o/r', 5, M, `${M}\nnew`);
    expect(none.calls.at(-1)).toMatchObject({ method: 'POST', url: 'https://api.github.com/repos/o/r/issues/5/comments' });
    expect(audit).toEqual([{ repo: 'o/r', number: 5, step: 'edit context comment' }, { repo: 'o/r', number: 5, step: 'add context comment' }]);
  });
  // @req FR:reactor/sweep-driver/context.write.same
  it('writes nothing when the marked comment already holds the same body', async () => {
    const audit: unknown[] = [];
    const one = fake({ ...ME, [LIST(1)]: { json: [{ id: 7, user: { login: 'me' }, body: `${M}\nsame` }] } });
    await new GitHubWriter('t', one.f, { audit: (e) => audit.push(e) }).putComment('o/r', 5, M, `${M}\nsame`);
    expect(one.calls.some((c) => c.method !== 'GET')).toBe(false);
    expect(audit).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/context.comment
  it('refuses a body without the marker', async () => {
    const { f, calls } = fake({});
    await expect(new GitHubWriter('t', f).putComment('o/r', 5, M, 'no marker')).rejects.toBeInstanceOf(WriteError);
    expect(calls).toEqual([]);
  });
});

// @req FR:reactor/actions/assign
describe('assigning a PR', () => {
  const make = (routes: Parameters<typeof fake>[0]) => { const x = fake(routes); return { ...x, w: new GitHubWriter('tok', x.f) }; };
  it('sets exactly the named people: takes the others off, adds the new one, and says who is signed in', async () => {
    const a = make({
      'GET /repos/o/r/issues/5': { json: { assignees: [{ login: 'Old' }] } },
      'DELETE /repos/o/r/issues/5/assignees': {},
      'POST /repos/o/r/issues/5/assignees': { json: { assignees: [{ login: 'dev' }] } },
      'GET /user': { json: { login: 'me' } },
    });
    await a.w.assign('o/r', 5, ['dev']);
    expect(a.calls.filter((c) => c.method !== 'GET').map((c) => [c.method, c.body])).toEqual([['DELETE', '{"assignees":["Old"]}'], ['POST', '{"assignees":["dev"]}']]);
    expect(await a.w.me()).toBe('me');
  });
  it('writes nothing when the PR is already with that person, and refuses with a plain reason when GitHub does not assign', async () => {
    const same = make({ 'GET /repos/o/r/issues/5': { json: { assignees: [{ login: 'Dev' }] } } });
    await same.w.assign('o/r', 5, ['dev']);
    expect(same.calls.map((c) => c.method)).toEqual(['GET']);
    const no = make({ 'GET /repos/o/r/issues/5': { json: { assignees: [] } }, 'POST /repos/o/r/issues/5/assignees': { json: { assignees: [] } } });
    await expect(no.w.assign('o/r', 5, ['dev'])).rejects.toMatchObject({ status: 403, message: expect.stringContaining('did not assign dev') });
  });
  it('lists the people a PR can go to and tells a bot author from a person', async () => {
    const a = make({ 'GET /repos/o/r/assignees?per_page=100': { json: [{ login: 'a' }, { login: 'b' }] }, 'GET /repos/o/r/pulls/5': { json: { user: { login: 'dependabot[bot]', type: 'Bot' }, head: { repo: { full_name: 'o/r' } } } } });
    expect(await a.w.collaborators('o/r')).toEqual([{ login: 'a' }, { login: 'b' }]);
    expect(await a.w.authoredBy('o/r', 5)).toEqual({ login: 'dependabot[bot]', bot: true, fork: false });
  });
});

// @req FR:reactor/actions/assign.fork
describe('the branch of a PR', () => {
  it('is a fork when its head repo is another repo or gone, and posts a comment for a bot command', async () => {
    const x = fake({ 'GET /repos/o/r/pulls/6': { json: { user: { login: 'dev' }, head: { repo: { full_name: 'dev/r' } } } }, 'GET /repos/o/r/pulls/7': { json: { user: { login: 'dev' }, head: { repo: null } } }, 'POST /repos/o/r/issues/6/comments': {} });
    const w = new GitHubWriter('tok', x.f);
    expect((await w.authoredBy('o/r', 6)).fork).toBe(true);
    expect((await w.authoredBy('o/r', 7)).fork).toBe(true);
    await w.comment('o/r', 6, '@dependabot rebase');
    expect(x.calls.at(-1)).toMatchObject({ method: 'POST', body: '{"body":"@dependabot rebase"}' });
  });
});

// @req FR:reactor/actions/re-request-review
describe('asking for a review again', () => {
  const make = (routes: Parameters<typeof fake>[0]) => { const x = fake(routes); return { ...x, w: new GitHubWriter('tok', x.f) }; };
  it('asks the reviewers whose last review asked for changes, once each, and nobody else', async () => {
    const a = make({
      'GET /repos/o/r/pulls/5/reviews?per_page=100': { json: [{ user: { login: 'Roland' }, state: 'CHANGES_REQUESTED' }, { user: { login: 'Ann' }, state: 'CHANGES_REQUESTED' }, { user: { login: 'Ann' }, state: 'APPROVED' }, { user: { login: 'Roland' }, state: 'COMMENTED' }] },
      'POST /repos/o/r/pulls/5/requested_reviewers': { json: {} },
    });
    expect(await a.w.requestReview('o/r', 5)).toEqual(['Roland']);
    expect(a.calls.filter((c) => c.method === 'POST').map((c) => c.body)).toEqual(['{"reviewers":["Roland"]}']);
  });
  it('writes nothing when no reviewer asked for changes', async () => {
    const a = make({ 'GET /repos/o/r/pulls/5/reviews?per_page=100': { json: [] } });
    expect(await a.w.requestReview('o/r', 5)).toEqual([]);
    expect(a.calls.map((c) => c.method)).toEqual(['GET']);
  });
});
