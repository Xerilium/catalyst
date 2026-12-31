import { describe, expect, it } from 'vitest';
import { REACTOR_TRAILER, withTrailer } from '../src/host/trailer';
import { DEFAULT_ALLOW, DEFAULT_DENY, buildPrompt, mergeStep, parseList, readLists, ghFacts, refusalOf, runEnv, type PrFacts } from '../src/host/driver/safety';

const facts = (o: Partial<PrFacts> = {}): PrFacts => ({ labels: ['Autopilot'], ...o });
const merger = (f: PrFacts, run: (cmd: string, args: string[], env: NodeJS.ProcessEnv) => Promise<{ code: number; out: string }> = async () => ({ code: 0, out: '' })) => {
  const calls: { cmd: string; args: string[]; env: NodeJS.ProcessEnv }[] = [];
  const log: [string, Record<string, unknown>][] = [];
  const go = () => mergeStep({ key: 'o/r#7', request: 'q1' }, {
    facts: async () => f, autopilotLabel: 'Autopilot',
    run: async (cmd, args, env) => { calls.push({ cmd, args, env }); return run(cmd, args, env); }, log: (e, x) => log.push([e, x]), env: { PATH: '/bin' },
    inRepo: async () => ({ cmd: (a: string[]) => ['npx', ['--no', 'catalyst', ...a]] as [string, string[]], run: async (cmd, args, env) => { calls.push({ cmd, args, env }); return run(cmd, args, env); }, cleanup: async () => undefined }),
  });
  return { go, calls, log };
};

describe('safety lists', () => {
  // @req FR:reactor/sweep-driver/switch.never.tools
  it('denies merge, push to main, ready, label writes, gh api, and the merge playbook by default', () => {
    const d = DEFAULT_DENY.join('\n');
    for (const s of ['gh pr merge', 'git push origin main', 'gh pr ready', 'gh label create', 'gh label delete', 'npx catalyst run merge-pull-request']) expect(d).toContain(s);
    // gh api is allowed; only the merge, ready, and label text patterns are denied. A text guard, not a guarantee.
    expect(DEFAULT_DENY).not.toContain('Bash(gh api:*)');
    for (const t of ['/merge', 'mergePullRequest', 'enablePullRequestAutoMerge', 'markPullRequestReadyForReview', 'ready_for_review', 'addLabelsToLabelable', 'removeLabelsFromLabelable']) expect(DEFAULT_DENY).toContain(`Bash(gh api *${t}*)`);
    for (const s of ['--add-label', '--remove-label']) expect(DEFAULT_DENY.filter((x) => x.includes(s) && x.includes('gh pr edit')).length).toBeGreaterThan(0);
  });
  // @req FR:reactor/sweep-driver/switch.never.tools
  // @req FR:reactor/sweep-driver/merge.allow
  it('allows every git command, the read tools, close, PR and issue edit, and label list; the lease push is not denied', () => {
    for (const a of ['Bash(git:*)', 'Bash(ls:*)', 'Bash(cat:*)', 'Bash(find:*)', 'Bash(head:*)', 'Bash(tail:*)', 'Bash(wc:*)', 'Bash(diff:*)', 'Bash(gh pr close:*)', 'Bash(gh pr edit:*)', 'Bash(gh issue edit:*)', 'Bash(gh label list:*)', 'Bash(gh api:*)']) expect(DEFAULT_ALLOW, a).toContain(a);
    expect(DEFAULT_ALLOW).not.toContain('Bash(git status:*)');
    // A prefix deny of `git push --force` also matched `--force-with-lease`, so it is gone; the word forms stay.
    expect(DEFAULT_DENY).not.toContain('Bash(git push --force:*)');
    for (const d of ['Bash(git push --force *)', 'Bash(git push -f *)', 'Bash(git push * --force *)', 'Bash(git push * -f *)']) expect(DEFAULT_DENY).toContain(d);
    for (const d of ['Bash(git push * main)', 'Bash(git push * master)', 'Bash(git push * HEAD:main)', 'Bash(git push * HEAD:master)', 'Bash(git push origin HEAD:main:*)']) expect(DEFAULT_DENY).toContain(d);
    for (const d of ['Bash(gh pr close:*)', 'Bash(gh pr edit:*)', 'Bash(gh issue edit:*)', 'Bash(gh label:*)']) expect(DEFAULT_DENY).not.toContain(d);
  });
  // @req FR:reactor/sweep-driver/switch.never.writer
  it('leaves approve and label writes to the host writer: no default allow entry can do either', () => {
    const a = DEFAULT_ALLOW.join('\n');
    for (const s of ['gh pr review', 'gh label create', 'gh pr merge', 'gh pr ready']) expect(a).not.toContain(s);
  });
  // @req FR:reactor/sweep-driver/merge.noshim
  it('blocks no gh process: the deny list is tool patterns and the merge step passes the env on unchanged', async () => {
    expect(DEFAULT_DENY.every((s) => /^(Bash\(|Edit|Write)/.test(s))).toBe(true);
    const { go, calls } = merger(facts());
    await go();
    expect(calls[0]).toMatchObject({ cmd: 'npx', args: ['--no', 'catalyst', 'pr', '7'], env: { PATH: '/bin' } });
  });
  // @req FR:reactor/sweep-driver/merge.allow
  it('allows the catalyst pr step by default and reads the owner lists', () => {
    expect(DEFAULT_ALLOW).toContain('Bash(npx catalyst pr:*)');
    expect(readLists({})).toEqual({ allow: DEFAULT_ALLOW, deny: DEFAULT_DENY });
    const l = readLists({ 'queue.agent.allow': 'Read, Bash(ls:*)', 'queue.agent.deny': 'Bash(rm:*)' });
    expect(l.allow).toEqual(['Read', 'Bash(ls:*)']);
    // The owner's deny list adds to the floor; it never removes it.
    expect(l.deny).toEqual(expect.arrayContaining(['Bash(rm:*)', ...DEFAULT_DENY]));
  });
  // @req FR:reactor/sweep-driver/merge.allow
  it('never lets the allow list free a denied step', () => {
    const l = readLists({ 'queue.agent.allow': 'Bash(gh pr merge:*), Read' });
    expect(l.allow).toEqual(['Read']);
  });
  it('parses comma lists', () => { expect(parseList(' a, ,b ')).toEqual(['a', 'b']); expect(parseList(undefined)).toBeUndefined(); });
});

describe('prompt and env', () => {
  // @req FR:reactor/sweep-driver/switch.never.prompt
  // @req FR:reactor/sweep-driver/run.comment
  // @req FR:reactor/sweep-driver/run.prompt.minimal
  // @req FR:reactor/sweep-driver/wip.prompt
  it('is the command alone: no rules, no report format, no trailer, no context of earlier runs', () => {
    const w = { id: 'w', key: 'o/r#5', kind: 'sweep' as const, repoClass: 'catalyst' as const, command: '/catalyst:pr-sweep 5 autonomous', at: 'x', context: { decisions: ['d'], threads: [], followups: [], lastReport: 'Nothing changed.' } };
    expect(buildPrompt(w as never)).toBe('/catalyst:pr-sweep 5 autonomous');
  });
  it('adds the owner comment, and for a review the one verdict line', () => {
    const p = buildPrompt({ id: 'w', key: 'o/r#5', kind: 'assist', repoClass: 'other', at: 'x', comment: 'Please fix the typo.' });
    expect(p).toContain('Move PR o/r#5 forward');
    expect(p).toContain('Please fix the typo.');
    const r = buildPrompt({ id: 'w', key: 'o/r#5', kind: 'review', repoClass: 'catalyst', command: '/catalyst:pr-review 5 autonomous', at: 'x' });
    expect(r.split('\n').filter(Boolean)).toHaveLength(2);
    expect(r).toContain('REACTOR-VERDICT');
  });
  // @req FR:reactor/app/host.trailer
  it('ends a commit message with the Reactor trailer once, in place of any Catalyst trailer', () => {
    expect(withTrailer('feat(x): Add y')).toBe(`feat(x): Add y\n\n${REACTOR_TRAILER}`);
    expect(withTrailer(withTrailer('feat(x): Add y'))).toBe(`feat(x): Add y\n\n${REACTOR_TRAILER}`);
    expect(withTrailer('fix: Z\n\nBody.\n\nCo-authored-by: Catalyst AI <catalyst-noreply@xerilium.com>\n')).toBe(`fix: Z\n\nBody.\n\n${REACTOR_TRAILER}`);
    expect(withTrailer('fix: Z\n\nSigned-off-by: A <a@x.test>')).toBe(`fix: Z\n\nSigned-off-by: A <a@x.test>\n${REACTOR_TRAILER}`);
  });
  // @req NFR:reactor/sweep-driver/safe
  it('passes no GitHub token to a run', () => {
    const e = runEnv({ PATH: '/bin', GH_TOKEN: 'a', GITHUB_TOKEN: 'b', NODE_AUTH_TOKEN: 'c', GH_ENTERPRISE_TOKEN: 'd', HOME: '/h' });
    expect(e).toEqual({ PATH: '/bin', HOME: '/h', VITEST_MAX_WORKERS: '2', VITEST_MAX_FORKS: '2', VITEST_MAX_THREADS: '2', CATALYST_DRIVER: 'reactor', CATALYST_DRIVER_TRAILER: REACTOR_TRAILER });
  });
  // @req FR:reactor/sweep-driver/context.comment.driver
  // @req FR:reactor/sweep-driver/run.trailer
  it('names Reactor as the driver of every run it starts, whatever the host env says', () => {
    expect(runEnv({ PATH: '/bin' }).CATALYST_DRIVER).toBe('reactor');
    expect(runEnv({ PATH: '/bin', CATALYST_DRIVER: 'other', CATALYST_DRIVER_TRAILER: 'x' }).CATALYST_DRIVER_TRAILER).toBe(REACTOR_TRAILER);
  });
});

describe('the refusal of catalyst pr', () => {
  // @req FR:reactor/sweep-driver/merge.waits.catalyst
  it('is the last message catalyst printed, and nothing after a merge', () => {
    expect(refusalOf("PR 7 isn't merging. PR is paused.\n\u001b[32mPR 7 isn't merging. PR has 1 unresolved review thread.\u001b[0m\n")).toBe('PR has 1 unresolved review thread.');
    expect(refusalOf("PR 7 isn't merging. PR is paused.\n✅ Merged PR 7\n")).toBeUndefined();
    expect(refusalOf('odd')).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/merge.waits.catalyst
  // @req FR:reactor/sweep-driver/merge.bar
  it('is the reason whether catalyst exits clean or not', async () => {
    for (const code of [0, 1]) {
      const m = merger(facts(), async () => ({ code, out: "PR 7 isn't merging. PR is still a draft.\n" }));
      expect(await m.go()).toEqual({ merged: false, reason: 'PR is still a draft.' });
      expect(m.calls).toHaveLength(1);
    }
  });
});

describe('merge step', () => {
  // @req FR:reactor/sweep-driver/status.deps
  // @req FR:reactor/sweep-driver/cause
  it('runs catalyst pr in the folder of the repo after its install, and stops with the cause when the install fails', async () => {
    const f = facts();
    const inside: string[] = [];
    let cleaned = 0;
    const base = { facts: async () => f, autopilotLabel: 'Autopilot', log: () => undefined, env: { PATH: '/bin' }, run: async () => ({ code: 0, out: '' }) };
    const ok = await mergeStep({ key: 'o/r#7' }, { ...base, inRepo: async () => ({ cmd: (a: string[]) => ['npx', ['--no', 'catalyst', ...a]] as [string, string[]], run: async (cmd, args) => { inside.push([cmd, ...args].join(' ')); return { code: 1, out: 'npm error code ECONNRESET' }; }, cleanup: async () => { cleaned++; } }) });
    expect(inside).toEqual(['npx --no catalyst pr 7']);
    expect(ok).toEqual({ merged: false, reason: 'Reactor could not reach the package registry. Check your network.' });
    expect(cleaned).toBe(1);
    expect(await mergeStep({ key: 'o/r#7' }, { ...base, inRepo: async () => ({ error: 'The disk is full. Free some space.' }) })).toEqual({ merged: false, reason: 'The disk is full. Free some space.' });
    expect(await mergeStep({ key: 'o/r#7' }, { ...base, inRepo: async () => ({ cmd: (a: string[]) => ['npx', a] as [string, string[]], run: async () => ({ code: 1, out: 'odd' }), cleanup: async () => undefined }) })).toEqual({ merged: false, reason: 'The merge step did not finish.' });
    // With no folder of the repo, no npx runs in its place.
    const bare: string[] = [];
    expect(await mergeStep({ key: 'o/r#7' }, { ...base, run: async (cmd) => { bare.push(cmd); return { code: 0, out: '' }; } })).toMatchObject({ merged: false });
    expect(bare).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/merge
  // @req FR:reactor/sweep-driver/merge.audit
  it('runs npx catalyst pr for a green Autopilot PR and logs it with the request id', async () => {
    const m = merger(facts());
    expect(await m.go()).toEqual({ merged: true });
    expect(m.calls).toHaveLength(1);
    expect(m.calls[0]).toMatchObject({ cmd: 'npx', args: ['--no', 'catalyst', 'pr', '7'] });
    expect(m.calls[0]!.env.NODE_AUTH_TOKEN).toBeUndefined();
    expect(m.log.map(([e]) => e)).toEqual(['merge.start', 'merge.done']);
    expect(m.log[0]![1]).toMatchObject({ key: 'o/r#7', request: 'q1' });
  });
  // @req FR:reactor/sweep-driver/merge.autopilot
  it('refuses a PR without the Autopilot label', async () => {
    const m = merger(facts({ labels: ['bug'] }));
    expect(await m.go()).toMatchObject({ merged: false, reason: expect.stringMatching(/Autopilot/) });
    expect(m.calls).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/merge.bar.interim
  it('refuses a draft review of the owner until Catalyst does', async () => {
    for (const f of [facts({ draftReview: true })]) {
      const m = merger(f);
      expect((await m.go()).merged).toBe(false);
      expect(m.calls).toEqual([]);
      expect(m.log.map(([e]) => e)).toEqual(['merge.refused']);
    }
  });
  // @req FR:reactor/sweep-driver/merge.install
  it('retries once with NODE_AUTH_TOKEN from gh when the install fails without it', async () => {
    let n = 0;
    const m = merger(facts({ owned: true }), async (cmd) => {
      if (cmd === 'gh') return { code: 0, out: 'tok123\n' };
      return n++ === 0 ? { code: 1, out: 'npm error code E401 Unable to authenticate' } : { code: 0, out: '' };
    });
    expect(await m.go()).toEqual({ merged: true });
    const npx = m.calls.filter((c) => c.cmd === 'npx');
    expect(npx).toHaveLength(2);
    expect(npx[1]!.env.NODE_AUTH_TOKEN).toBe('tok123');
    expect(JSON.stringify(m.log)).not.toContain('tok123');
  });
  // @req FR:reactor/sweep-driver/status.deps.token.owner
  it('never passes the sign-in to the install of a PR the owner did not write', async () => {
    const m = merger(facts(), async (cmd) => (cmd === 'gh' ? { code: 0, out: 'tok123\n' } : { code: 1, out: 'npm error code E401 Unable to authenticate' }));
    expect(await m.go()).toMatchObject({ merged: false });
    expect(m.calls.filter((c) => c.cmd === 'gh')).toHaveLength(0);
    expect(m.calls.filter((c) => c.cmd === 'npx')).toHaveLength(1);
  });
  // @req FR:reactor/sweep-driver/merge.audit
  it('reports a failed merge step without retrying a plain failure', async () => {
    const m = merger(facts(), async () => ({ code: 1, out: 'checks failed' }));
    expect(await m.go()).toMatchObject({ merged: false });
    expect(m.calls).toHaveLength(1);
    expect(m.log.at(-1)![0]).toBe('merge.failed');
  });
});

describe('a comment no AI pass read', () => {
  const step = (f: PrFacts, readAt: number, since?: number) => {
    const ran: string[] = [];
    return { ran, result: mergeStep({ key: 'o/r#7', ...(since ? { since } : {}) }, { facts: async () => f, readAt: () => readAt, autopilotLabel: 'Autopilot', run: async () => ({ code: 0, out: '' }), log: () => undefined, env: {}, inRepo: async () => ({ cmd: (a: string[]) => ['npx', a] as [string, string[]], run: async (c) => { ran.push(c); return { code: 0, out: '' }; }, cleanup: async () => undefined }) }) };
  };
  // @req FR:reactor/sweep-driver/merge.read
  it('waits for a comment newer than the last sweep, and merges once a sweep started after it', async () => {
    const newer = step(facts({ personAt: 200 }), 100);
    expect(await newer.result).toEqual({ merged: false, unread: 200, reason: 'A comment waits for AI to read it.' });
    expect(newer.ran).toEqual([]);
    expect(await step(facts({ personAt: 200 }), 300).result).toEqual({ merged: true });
    expect(await step(facts({ personAt: 200 }), 0, 300).result).toEqual({ merged: true });
    expect(await step(facts(), 0).result).toEqual({ merged: true });
  });
  // @req FR:reactor/sweep-driver/merge.read.person
  it('takes the newest comment or review of a person, by no word of it', async () => {
    const at = (d: number) => `2026-01-0${d}T00:00:00Z`;
    const lines = (...x: [number, string][]) => x.map(([d, body]) => JSON.stringify({ at: at(d), body })).join('\n');
    const calls: string[][] = [];
    const gh = async (_c: string, a: string[]) => {
      calls.push(a);
      if (a[1] === 'user') return 'me\n';
      if (a[0] === 'pr') return JSON.stringify({ labels: [], author: { login: 'me' } });
      if (a.some((x) => x.endsWith('issues/7/comments'))) return lines([2, 'looks fine'], [5, '⚛️ [Catalyst] Done.'], [6, '<!-- reactor-context -->\nnote']);
      if (a.some((x) => x.endsWith('pulls/7/reviews'))) return lines([3, '']);
      return lines([1, 'nit'], [4, '🤖 [AI] reply']);
    };
    expect((await ghFacts(gh)('o/r#7')).personAt).toBe(Date.parse(at(3)));
    const api = calls.filter((a) => a[0] === 'api' && a[1] !== 'user');
    expect(api).toHaveLength(3);
    for (const a of api) expect(a.join(' ')).toContain('select(.user.type == "User"');
  });
});

describe('the empty review GitHub adds to a thread reply', () => {
  // @req FR:reactor/sweep-driver/merge.read.empty
  it('counts as no comment of a person, and an empty approval still counts', async () => {
    const at = (d: number) => `2026-01-0${d}T00:00:00Z`;
    const gh = async (_c: string, a: string[]) => {
      if (a[1] === 'user') return 'me\n';
      if (a[0] === 'pr') return JSON.stringify({ labels: [], author: { login: 'me' } });
      if (a.some((x) => x.endsWith('pulls/7/reviews'))) return [{ at: at(2), body: '', state: 'APPROVED' }, { at: at(5), body: '', state: 'COMMENTED' }].map((x) => JSON.stringify(x)).join('\n');
      return '';
    };
    expect((await ghFacts(gh)('o/r#7')).personAt).toBe(Date.parse(at(2)));
  });
});

describe('PR facts reader', () => {
  // @req FR:reactor/sweep-driver/merge.label.fresh
  // @req FR:reactor/sweep-driver/merge.bar.interim
  it('maps gh output and uses only read commands', async () => {
    const calls: string[][] = [];
    const view = (o: object) => async (_c: string, a: string[]) => { calls.push(a); return a[1] === 'user' ? 'me\n' : a[0] === 'api' ? '' : JSON.stringify({ labels: [{ name: 'Autopilot' }], author: { login: 'Me' }, ...o }); };
    expect(await ghFacts(view({}))('o/r#7')).toEqual({ owned: true, labels: ['Autopilot'], draftReview: false });
    expect(calls[0]).toEqual(['pr', 'view', '7', '--repo', 'o/r', '--json', 'labels,author,isCrossRepository,reviews']);
    // @req FR:reactor/sweep-driver/status.deps.token.owner
    expect((await ghFacts(view({ isCrossRepository: true }))('o/r#7')).owned).toBe(false);
    expect((await ghFacts(view({ reviews: [{ state: 'PENDING' }] }))('o/r#7')).draftReview).toBe(true);
  });
});

describe('merge with the Autopilot label', () => {
  // @req FR:reactor/sweep-driver/merge.label.fresh
  it('takes the label from the fresh read, and logs a skip, not a refusal, for a PR without it', async () => {
    const log: string[] = []; const ran: string[] = [];
    const r = await mergeStep({ key: 'o/r#7' }, { facts: async () => ({ ...facts(), labels: [] }), autopilotLabel: 'Autopilot', run: async (c) => { ran.push(c); return { code: 0, out: '' }; }, log: (e) => log.push(e), env: {} });
    expect(r).toMatchObject({ merged: false, off: true });
    expect(ran).toEqual([]);
    expect(log).toEqual(['merge.skipped']);
  });
});

// @req FR:reactor/sweep-driver/run.terse
describe('the terse output block', () => {
  it('is short, and the setting is on unless turned off', async () => {
    const { TERSE_PROMPT, terseOn } = await import('@xerilium/catalyst-queue/terse');
    expect(TERSE_PROMPT.split(/\s+/).length).toBeLessThan(135);
    expect(TERSE_PROMPT).toContain("Decide obvious things yourself; ask only when the answer changes what you do and you cannot infer it.");
    expect(TERSE_PROMPT).toContain('Never write a PR number with a hash sign');
    expect(terseOn({})).toBe(true);
    expect(terseOn({ 'queue.agent.terse': 'false' })).toBe(false);
  });
  it('goes to the CLI as the appended system prompt, never into the message of the run', async () => {
    const { cliRunner } = await import('../src/host/driver/runner');
    const calls: string[][] = [];
    const r = cliRunner({ spawn: ((_c: string, a: string[]) => { calls.push(a); throw new Error('stop'); }) as never, files: { open: () => 3, close: () => undefined } as never } as never);
    await r.launch({ prompt: '/catalyst:pr-sweep 5 autonomous', cwd: '/w', allow: [], deny: [], env: {}, work: {} as never, appendSystem: 'TERSE' } as never).catch(() => undefined);
    expect(calls[0]).toEqual(expect.arrayContaining(['--append-system-prompt', 'TERSE']));
  });
});

describe('an ask for a CI rerun', () => {
  // @req FR:reactor/sweep-driver/checks.rerun.ask
  it('is no question and no blocker', async () => {
    const { parseBlocker } = await import('../src/host/driver/blocker');
    const { questionSetOf } = await import('@xerilium/catalyst-queue/question');
    const b = parseBlocker('X: {"type":"needs-owner","steps":["Rerun the failed CI jobs on the PR"]}', 'X:');
    expect(b).toMatchObject({ type: 'waiting' });
    expect(questionSetOf('o/r#1', 'REACTOR-QUESTION: Need your CI rerun')).toBeUndefined();
    expect(questionSetOf('o/r#1', 'REACTOR-QUESTION: Rerun the workflow, or drop the test?')).toBeDefined();
    expect(parseBlocker('X: {"type":"needs-owner","steps":["Rotate the key, then rerun CI"]}', 'X:')).toMatchObject({ type: 'needs-owner' });
  });
});
