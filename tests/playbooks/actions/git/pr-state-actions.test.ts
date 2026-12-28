/**
 * github-pr-state-get and github-pr-state-set: find, read, merge, and write the PR state comment
 */
import { execFileSync, execSync } from 'child_process';
import { GitHubPRStateGetAction } from '@playbooks/actions/git/pr-state-get-action';
import { GitHubPRStateSetAction } from '@playbooks/actions/git/pr-state-set-action';
import { LogManager } from '@core/logging';
import type { Logger } from '@core/logging';
import { emptyState, parseBody, renderBody } from '@/pr-state/format';
import type { PrState } from '@/pr-state/format';

jest.mock('child_process', () => ({ execSync: jest.fn(), execFileSync: jest.fn() }));
const gh = execFileSync as jest.MockedFunction<typeof execFileSync>;
const shell = execSync as jest.MockedFunction<typeof execSync>;

interface Comment {
  id: number;
  body: string;
  author_association: string;
  user: { login: string; type: string };
  created_at: string;
  updated_at: string;
  html_url: string;
}

const comment = (id: number, body: string, over: Partial<Comment> = {}): Comment => ({
  id,
  body,
  author_association: 'MEMBER',
  user: { login: 'dev', type: 'User' },
  created_at: `2026-01-0${id}T00:00:00Z`,
  updated_at: `2026-01-0${id}T00:00:00Z`,
  html_url: `https://github.com/o/r/pull/7#issuecomment-${id}`,
  ...over,
});

const stateBody = (over: Partial<PrState> = {}) => renderBody({ ...emptyState(), ...over });

/** Fake GitHub: a mutable comment list plus the PR's state */
class FakeGitHub {
  comments: Comment[] = [];
  prState = 'open';
  nextId = 50;
  /** Called before each single-comment read; lets a test simulate a concurrent writer */
  onRead?: (c: Comment, reads: number) => void;
  /** Bodies a PATCH or POST wrote, in order */
  writes: { method: string; id?: number; body: string }[] = [];
  reads = 0;
  /** Return no comments on the first list, as if another writer had not posted yet */
  hideFirstList = false;
  lists = 0;

  install(): void {
    gh.mockImplementation(((file: string, args: string[], opts?: { input?: string }) => {
      expect(file).toBe('gh');
      const a = args.join(' ');
      if (a === 'api repos/o/r/pulls/7 --jq .state') { return this.prState; }
      if (a === 'api repos/o/r/issues/7/comments --paginate --slurp') {
        if (this.hideFirstList && this.lists++ === 0) { return JSON.stringify([[]]); }
        return JSON.stringify([this.comments.slice(0, 2), this.comments.slice(2)]);
      }
      const one = a.match(/^api repos\/o\/r\/issues\/comments\/(\d+)$/);
      if (one) {
        const c = this.comments.find((x) => x.id === Number(one[1]))!;
        this.reads++;
        this.onRead?.(c, this.reads);
        return JSON.stringify(c);
      }
      const patch = a.match(/^api repos\/o\/r\/issues\/comments\/(\d+) -X PATCH --input -$/);
      if (patch) {
        const body = JSON.parse(opts!.input!).body as string;
        const c = this.comments.find((x) => x.id === Number(patch[1]))!;
        c.body = body;
        c.updated_at = `2026-02-0${this.writes.length + 1}T00:00:00Z`;
        this.writes.push({ method: 'PATCH', id: c.id, body });
        return JSON.stringify(c);
      }
      if (a === 'api repos/o/r/issues/7/comments -X POST --input -') {
        const body = JSON.parse(opts!.input!).body as string;
        const c = comment(this.nextId++, body, { created_at: '2026-03-01T00:00:00Z' });
        this.comments.push(c);
        this.writes.push({ method: 'POST', id: c.id, body });
        return JSON.stringify(c);
      }
      throw new Error(`unexpected gh call: ${a}`);
    }) as never);
  }
}

let fake: FakeGitHub;
beforeEach(() => {
  gh.mockReset();
  shell.mockReset();
  fake = new FakeGitHub();
  fake.install();
});

const get = (config: Record<string, unknown> = {}) =>
  new GitHubPRStateGetAction().execute({ pr: 7, repository: 'o/r', ...config } as never);
const set = (config: Record<string, unknown>) =>
  new GitHubPRStateSetAction().execute({ pr: 7, repository: 'o/r', ...config } as never);

describe('github-pr-state-get', () => {
  // @req FR:playbook-actions-git/github-pr-state-get.@action
  // @req FR:playbook-actions-git/github-pr-state-get.input
  // @req FR:playbook-actions-git/github-pr-state-get.empty
  // @req FR:playbook-actions-git/github-pr-state-get.output
  it('returns an empty open state when the PR has no state comment', async () => {
    fake.comments = [comment(1, 'LGTM')];
    const result = await get();
    expect(result.code).toBe('Success');
    expect(result.value).toEqual({ state: emptyState() });
  });

  // @req FR:playbook-actions-git/github-pr-state-get.remote
  // @req FR:playbook-actions-git/github-pr-state-get.find
  // @req FR:playbook-actions-git/github-pr-state-get.output
  it('reads the oldest trusted state comment through the GitHub API', async () => {
    fake.comments = [
      comment(1, 'hi'),
      comment(2, stateBody({ rev: 2, decisions: [{ id: 'd', text: 'first' }] })),
      comment(3, stateBody({ rev: 9, decisions: [{ id: 'd', text: 'second' }] })),
    ];
    const result = await get();
    const value = result.value as { state: PrState; id: number; url: string };
    expect(value.state.decisions[0].text).toBe('first');
    expect(value.id).toBe(2);
    expect(value.url).toContain('issuecomment-2');
    expect(shell).not.toHaveBeenCalled();
    expect(gh.mock.calls.every((c) => (c[1] as string[])[0] === 'api')).toBe(true);
  });

  // @req FR:playbook-actions-git/github-pr-state-get.find.trusted
  it('ignores a marker comment from an untrusted author but trusts a bot', async () => {
    fake.comments = [
      comment(1, stateBody({ decisions: [{ id: 'd', text: 'spoof' }] }), { author_association: 'CONTRIBUTOR' }),
      comment(2, stateBody({ decisions: [{ id: 'd', text: 'bot' }] }), { author_association: 'NONE', user: { login: 'app[bot]', type: 'Bot' } }),
    ];
    const value = (await get()).value as { state: PrState; id: number };
    expect(value.id).toBe(2);
    expect(value.state.decisions[0].text).toBe('bot');
  });

  // @req FR:playbook-actions-git/github-pr-state-get.closed
  it('reports closed when the PR is merged or closed', async () => {
    fake.prState = 'closed';
    fake.comments = [comment(1, stateBody())];
    const value = (await get()).value as { state: PrState };
    expect(value.state.status).toBe('closed');
  });

  it('rejects a bad PR number', async () => {
    const result = await get({ pr: 0 });
    expect(result.code).toBe('GitHubPRStateConfigInvalid');
  });
});

describe('github-pr-state-set', () => {
  // @req FR:playbook-actions-git/github-pr-state-set.@action
  // @req FR:playbook-actions-git/github-pr-state-set.input
  // @req FR:playbook-actions-git/github-pr-state-set.create
  // @req FR:playbook-actions-git/github-pr-state-set.remote
  // @req FR:playbook-actions-git/github-pr-state-set.revision
  // @req FR:playbook-actions-git/github-pr-state-set.output
  it('creates the state comment when the PR has none', async () => {
    const result = await set({ patch: { decisions: [{ id: 'd', text: 'Ship it' }] } });
    expect(result.code).toBe('Success');
    expect(fake.writes.map((w) => w.method)).toEqual(['POST']);
    const value = result.value as { state: PrState; id: number; url: string; changed: boolean; redacted: number };
    expect(value.changed).toBe(true);
    expect(value.redacted).toBe(0);
    expect(value.id).toBe(50);
    expect(value.state.rev).toBe(1);
    expect(value.state.updated).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(parseBody(fake.writes[0].body)!.state.decisions[0].text).toBe('Ship it');
    expect(shell).not.toHaveBeenCalled();
  });

  // @req FR:playbook-actions-git/github-pr-state-set.validate
  // @req FR:playbook-actions-git/github-pr-state-set.validate.nowrite
  it('rejects a malformed driver field and writes nothing', async () => {
    const result = await set({ patch: { phase: 'bogus' } });
    expect(result.code).toBe('PRStatePatchInvalid');
    expect(fake.writes).toEqual([]);
  });

  it('accepts the patch as a JSON string', async () => {
    await set({ patch: '{"followUps":[{"id":"f","text":"Docs"}]}' });
    expect(parseBody(fake.writes[0].body)!.state.followUps[0].text).toBe('Docs');
  });

  it('rejects a patch that is not an object', async () => {
    expect((await set({ patch: '[1]' })).code).toBe('GitHubPRStateConfigInvalid');
    expect((await set({ patch: 'not json' })).code).toBe('GitHubPRStateConfigInvalid');
    expect((await set({})).code).toBe('GitHubPRStateConfigInvalid');
  });

  // @req FR:playbook-actions-git/github-pr-state-set.merge
  // @req FR:playbook-actions-git/github-pr-state-set.merge.keep
  it('edits the existing comment in place and merges by section', async () => {
    fake.comments = [comment(1, stateBody({ rev: 4, decisions: [{ id: 'a', text: 'A' }] }))];
    await set({ patch: { threads: [{ id: 't', text: 'T' }] } });
    expect(fake.writes.map((w) => w.method)).toEqual(['PATCH']);
    const written = parseBody(fake.comments[0].body)!.state;
    expect(written.decisions).toEqual([{ id: 'a', text: 'A' }]);
    expect(written.threads).toEqual([{ id: 't', text: 'T' }]);
    expect(written.rev).toBe(5);
  });

  // @req FR:playbook-actions-git/github-pr-state-set.idempotent
  it('does not edit when the patch changes nothing', async () => {
    fake.comments = [comment(1, stateBody({ rev: 4, decisions: [{ id: 'a', text: 'A' }] }))];
    const result = await set({ patch: { decisions: [{ id: 'a', text: 'A' }] } });
    expect(fake.writes).toHaveLength(0);
    expect((result.value as { changed: boolean }).changed).toBe(false);
  });

  // @req FR:playbook-actions-git/github-pr-state-set.concurrency
  it('merges again when another writer edited the comment after the first read', async () => {
    fake.comments = [comment(1, stateBody({ rev: 1 }))];
    fake.onRead = (c, reads) => {
      if (reads === 1) {
        c.body = stateBody({ rev: 2, decisions: [{ id: 'other', text: 'Other writer' }] });
        c.updated_at = '2026-01-09T00:00:00Z';
      }
    };
    await set({ patch: { decisions: [{ id: 'mine', text: 'Mine' }] } });
    const written = parseBody(fake.comments[0].body)!.state;
    expect(written.decisions.map((d) => d.id)).toEqual(['other', 'mine']);
    expect(written.rev).toBe(3);
  });

  // @req FR:playbook-actions-git/github-pr-state-set.concurrency.verify
  // @req FR:playbook-actions-git/github-pr-state-set.concurrency.retry
  it('retries when the read-back lacks its revision and fails after 3 attempts', async () => {
    fake.comments = [comment(1, stateBody({ rev: 1 }))];
    // Every read after a write shows another writer's revision
    fake.onRead = (c) => {
      if (fake.writes.length > 0) {
        c.body = stateBody({ rev: 99 });
      }
    };
    const result = await set({ patch: { decisions: [{ id: 'mine', text: 'Mine' }] } });
    expect(result.code).toBe('GitHubPRStateConflict');
    expect(fake.writes.length).toBe(3);
  });

  // @req FR:playbook-actions-git/github-pr-state-set.create.race
  // @req FR:playbook-actions-git/github-pr-state-set.create.race.pointer
  it('merges into an older comment another writer created first and points its own comment there', async () => {
    // A racing writer posted its comment after this writer listed the comments
    fake.comments = [comment(1, stateBody({ rev: 1, decisions: [{ id: 'other', text: 'Other' }] }))];
    fake.hideFirstList = true;
    await set({ patch: { decisions: [{ id: 'mine', text: 'Mine' }] } });
    const older = parseBody(fake.comments.find((c) => c.id === 1)!.body)!.state;
    expect(older.decisions.map((d) => d.id)).toEqual(['other', 'mine']);
    const mine = fake.comments.find((c) => c.id === 50)!;
    expect(mine.body).toContain('issuecomment-1');
    expect(parseBody(mine.body)).toBeNull();
  });

  // @req FR:playbook-actions-git/github-pr-state-set.redact
  // @req FR:playbook-actions-git/github-pr-state-set.redact.count
  it('redacts secrets before it writes', async () => {
    const token = `ghp_${'b'.repeat(36)}`;
    const result = await set({ patch: { report: { summary: `used ${token}`, at: 'now' } } });
    expect(fake.writes[0].body).not.toContain(token);
    expect(fake.writes[0].body).toContain('[REDACTED]');
    expect((result.value as { redacted: number }).redacted).toBe(1);
  });

  // @req FR:playbook-actions-git/github-pr-state-set.size
  it('writes a body within the size budget', async () => {
    const result = await set({ patch: { report: { summary: 's', detail: 'x'.repeat(80000), at: 'now' } } });
    expect(result.code).toBe('Success');
    expect(fake.writes[0].body.length).toBeLessThanOrEqual(60000);
  });

  // @req FR:playbook-actions-git/github-pr-state-set.close
  // @req FR:playbook-actions-git/github-pr-state-set.close.keep
  it('sets status closed when the patch says closed or the PR is closed, and never deletes', async () => {
    fake.comments = [comment(1, stateBody({ rev: 1 }))];
    await set({ patch: { status: 'closed' } });
    expect(parseBody(fake.comments[0].body)!.state.status).toBe('closed');

    fake.comments = [comment(1, stateBody({ rev: 1 }))];
    fake.prState = 'closed';
    await set({ patch: { followUps: [{ id: 'f', text: 'F' }] } });
    expect(parseBody(fake.comments[0].body)!.state.status).toBe('closed');
    expect(gh.mock.calls.some((c) => (c[1] as string[]).includes('DELETE'))).toBe(false);
  });

  // @req NFR:playbook-actions-git/pr-state.secrets
  it('does not log the patch or the body', async () => {
    const lines: string[] = [];
    const capture = (...args: unknown[]) => { lines.push(JSON.stringify(args)); };
    const logger = { error: capture, warning: capture, info: capture, verbose: capture, debug: capture, trace: capture } as unknown as Logger;
    await LogManager.scope(logger, async () => {
      jest.spyOn(LogManager, 'framework').mockReturnValue(logger);
      await set({ patch: { decisions: [{ id: 'd', text: 'UNIQUE-PAYLOAD-TEXT' }] } });
    });
    jest.restoreAllMocks();
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join('\n')).not.toContain('UNIQUE-PAYLOAD-TEXT');
  });
});
