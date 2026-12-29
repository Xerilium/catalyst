/**
 * github-pr-merge on a stacked pull request: GitHub's asynchronous merge API
 */
import { execFileSync } from 'child_process';
import { GitHubPRMergeAction } from '@playbooks/actions/git/pr-merge-action';

jest.mock('child_process', () => ({ execSync: jest.fn(), execFileSync: jest.fn() }));
const gh = execFileSync as jest.MockedFunction<typeof execFileSync>;
const calls = () => gh.mock.calls.map((c) => (c[1] as string[]).join(' '));
const puts = () => calls().filter((c) => c.startsWith('api --method PUT') && c.includes('/merge-async'));
const polls = () => calls().filter((c) => c.startsWith('api repos/o/r/pulls/5/merge-async/'));

const view = {
  number: 5, title: 'T', url: 'u', author: { login: 'me' }, isDraft: false, state: 'OPEN',
  headRefOid: 'abc1234', headRefName: 'b', baseRefName: 'main',
  labels: [], assignees: [], mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN',
  latestReviews: [{ author: { login: 'rev' }, state: 'APPROVED' }],
  statusCheckRollup: [{ name: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }],
};
const noThreads = JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } } } });
const stack = { base: { ref: 'main' }, number: 20, position: 1, size: 11 };

const answer = (status: string, details: object = {}) => JSON.stringify({ status, details });
const pending = answer('pending', { uuid: 'u1', merge_method: 'squash', expected_head_sha: 'abc1234', bypass_rules: false });

/** A failed `gh api` call: the status goes to stderr and the response body to stdout */
const httpError = (stderr: string, stdout = '') => Object.assign(new Error(`Command failed: gh api\n${stderr}`), { stderr, stdout });

interface Fake {
  view?: object;
  stack?: object | null;
  put?: string | Error;
  /** One answer per poll; the last repeats */
  poll?: (string | Error)[];
}

const github = (fake: Fake = {}) => {
  let polled = 0;
  gh.mockImplementation(((_: string, args: string[]) => {
    const a = args.join(' ');
    const reply = (r: string | Error) => { if (r instanceof Error) { throw r; } return r; };
    if (a.startsWith('api --method PUT')) { return reply(fake.put ?? pending); }
    if (a.startsWith('api repos/o/r/pulls/5/merge-async/')) {
      const answers = fake.poll ?? [answer('merged')];
      return reply(answers[Math.min(polled++, answers.length - 1)]);
    }
    if (a === 'api repos/o/r/pulls/5 --jq .stack') { return JSON.stringify(fake.stack === undefined ? stack : fake.stack); }
    if (a.includes('--json commits')) { return JSON.stringify({ commits: [] }); }
    if (a.startsWith('pr view')) { return JSON.stringify(fake.view ?? view); }
    if (a.includes('graphql')) { return noThreads; }
    if (a.includes('/files')) { return JSON.stringify([[{ filename: 'a.ts' }]]); }
    if (a.includes('contents/.xe/config/catalyst.json')) { return JSON.stringify({ 'pull-requests': { merge: { checks: 'remote' } } }); }
    if (a.includes('contents/')) { throw new Error('HTTP 404'); }
    if (a.startsWith('api repos/o/r/branches/')) { return 'main'; }
    if (/\/(comments|reviews|events) /.test(a)) { return '[[]]'; }
    return '';
  }) as never);
};

const merge = async (config: Record<string, unknown> = {}) => {
  const running = new GitHubPRMergeAction().execute({ pr: 5, repository: 'o/r', retryDelaySeconds: 0, ...config });
  await jest.runAllTimersAsync();
  return (await running).value as { merged: boolean; code?: string; message?: string };
};

beforeEach(() => {
  jest.useFakeTimers();
  gh.mockReset();
});
afterEach(() => jest.useRealTimers());

describe('github-pr-merge: stacked PR', () => {
  // @req FR:playbook-actions-git/github-pr-merge.stack
  // @req FR:playbook-actions-git/github-pr-merge.stack.wait
  it('merges the bottom PR through the async API and waits for the result', async () => {
    github({ poll: [pending, answer('merged')] });
    expect(await merge()).toEqual({ merged: true });
    expect(puts()).toHaveLength(1);
    expect(puts()[0]).toContain('repos/o/r/pulls/5/merge-async -f sha=abc1234 -f merge_method=squash -f commit_message=Co-authored-by: Catalyst AI');
    expect(puts()[0]).not.toContain('bypass_rules');
    expect(polls()).toHaveLength(2);
    expect(calls().some((c) => c.startsWith('pr merge'))).toBe(false);
  });

  // @req FR:playbook-actions-git/github-pr-merge.stack
  it('keeps the normal merge for a PR outside a stack', async () => {
    github({ stack: null });
    expect(await merge()).toEqual({ merged: true });
    expect(puts()).toHaveLength(0);
    expect(calls().some((c) => c.startsWith('pr merge'))).toBe(true);
  });

  // @req FR:playbook-actions-git/github-pr-merge.stack.bottom
  it('refuses a PR with PRs below it, dry run included', async () => {
    github({ view: { ...view, baseRefName: 'lower' } });
    for (const dryRun of [false, true]) {
      const result = await merge({ dryRun });
      expect(result.code).toBe('PullRequestStackBlocked');
      expect(result.message).toContain('lower');
    }
    expect(puts()).toHaveLength(0);
  });

  // @req FR:playbook-actions-git/github-pr-merge.stack.wait
  it('keeps polling through a failed result read', async () => {
    github({ poll: [httpError('HTTP 502'), answer('merged')] });
    expect(await merge()).toEqual({ merged: true });
    expect(puts()).toHaveLength(1);
  });

  // @req FR:playbook-actions-git/github-pr-merge.stack.wait
  it('reports a merge still running as not merged, without asking twice', async () => {
    github({ poll: [pending] });
    expect((await merge()).code).toBe('PullRequestMergePending');
    expect(puts()).toHaveLength(1);
  });

  // @req FR:playbook-actions-git/github-pr-merge.stack.wait
  it('reports a failed result with what GitHub said', async () => {
    github({ poll: [answer('failed', { message: 'Required review missing' })] });
    const result = await merge();
    expect(result.code).toBe('PullRequestMergeFailed');
    expect(result.message).toContain('Required review missing');
    expect(puts()).toHaveLength(1);
  });

  // @req FR:playbook-actions-git/github-pr-merge.stack.queue
  it('reports a queued PR as not merged', async () => {
    github({ put: answer('enqueued') });
    expect((await merge()).code).toBe('PullRequestEnqueued');
    expect(polls()).toHaveLength(0);
  });

  // @req FR:playbook-actions-git/github-pr-merge.stack.wait
  it('follows a matching request that is already pending', async () => {
    github({ put: httpError('gh: Conflict (HTTP 409)', pending) });
    expect(await merge()).toEqual({ merged: true });
    expect(polls()).toHaveLength(1);
  });

  // @req FR:playbook-actions-git/github-pr-merge.head-sha
  it('does not follow a pending request for another head', async () => {
    github({ put: httpError('gh: Conflict (HTTP 409)', answer('pending', { uuid: 'u2', merge_method: 'squash', expected_head_sha: 'fff0000' })) });
    expect((await merge()).code).toBe('PullRequestMergeFailed');
    expect(polls()).toHaveLength(0);
  });

  // @req FR:playbook-actions-git/github-pr-merge.stack.branch
  it('leaves the head branch alone even when asked to delete it', async () => {
    github();
    expect(await merge({ deleteBranch: true })).toEqual({ merged: true });
    expect(calls().some((c) => c.includes('DELETE') || c.includes('--delete-branch'))).toBe(false);
  });
});
