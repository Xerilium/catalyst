import { execFileSync } from 'child_process';
import { GitHubPRGetAction, codeOwnersFor as ownersOf, fileOwners, hashCommands, ownerRules, workflowRunsOnPR } from '@playbooks/actions/git/pr-get-action';

const codeOwnersFor = (codeowners: string, files: string[], author = 'me') => ownersOf(fileOwners(codeowners, files), author);
import { GitHubPREditAction } from '@playbooks/actions/git/pr-edit-action';
import { GitHubPRMergeAction, mergeBody, mergeRefusal } from '@playbooks/actions/git/pr-merge-action';
import type { PRSnapshot } from '@playbooks/actions/git/types';
import { GitHubNotFoundError } from '@playbooks/actions/git/errors';

jest.mock('child_process', () => ({ execSync: jest.fn(), execFileSync: jest.fn() }));
const gh = execFileSync as jest.MockedFunction<typeof execFileSync>;
const calls = () => gh.mock.calls.map((c) => (c[1] as string[]).join(' '));

beforeEach(() => gh.mockReset().mockReturnValue('' as any));

/** The error execFileSync throws when `gh api` gets a 404, as captured from a real run */
const gh404 = (args: string[]) => Object.assign(
  new Error(`Command failed: gh ${args.join(' ')}\ngh: Not Found (HTTP 404)\n`),
  { status: 1, stderr: 'gh: Not Found (HTTP 404)\n' },
);

const view = {
  number: 5, title: 'T', url: 'u',
  author: { login: 'me' }, isDraft: false, state: 'OPEN', headRefOid: 'abc1234', headRefName: 'b', baseRefName: 'main',
  labels: [{ name: 'x' }], assignees: [{ login: 'me' }], mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN',
  latestReviews: [{ author: { login: 'rev' }, state: 'APPROVED' }, { author: { login: 'github-actions[bot]' }, state: 'COMMENTED' }],
  statusCheckRollup: [
    { name: 'ci', status: 'COMPLETED', conclusion: 'FAILURE' },
    { name: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' },
    { name: 'lint', status: 'IN_PROGRESS', conclusion: '' },
    { context: 'legacy', state: 'SUCCESS' },
  ],
};
const page = (hasNext: boolean, resolved: boolean) => JSON.stringify({
  data: { repository: { pullRequest: { reviewThreads: {
    pageInfo: { hasNextPage: hasNext, endCursor: 'c1' },
    nodes: [{ isResolved: resolved, comments: { nodes: [{ author: { login: 'rev' }, body: 'fix' }] } }],
  } } } },
});

/** A page of a PR's top-level comments or reviews, as the open-comment queries return it */
const talk = (field: 'comments' | 'reviews', nodes: object[] = [], next = '') => JSON.stringify({
  data: { repository: { pullRequest: { [field]: { pageInfo: { hasNextPage: !!next, endCursor: next || null }, nodes } } } },
});
const talkQuery = (a: string) => (a.includes('query PRComments') ? 'comments' : a.includes('query PRReviews') ? 'reviews' : undefined);

/** Top-level comments, reviews, and issue events, as the REST API lists them */
interface Said { comments?: object[]; reviews?: object[]; events?: object[]; inline?: object[] }
/** The nodes each open-comment query returns */
interface Talk { comments?: object[]; reviews?: object[] }

/** Answer `gh` as GitHub would for a PR; `extra` overrides a path's answer */
/** Config that gates on GitHub checks, as most tests here expect */
const REMOTE = JSON.stringify({ 'pull-requests': { merge: { checks: 'remote' } } });
const LOCAL = JSON.stringify({ 'pull-requests': { merge: { checks: 'local' } } });

const github = (opts: { view?: object; codeowners?: string | null; merge?: () => string; said?: Said; config?: string | null; headAt?: string; talk?: Talk } = {}) => {
  gh.mockImplementation(((_: string, args: string[]) => {
    const a = args.join(' ');
    if (a.includes('contents/.xe/config/catalyst.json')) {
      const config = opts.config === undefined ? REMOTE : opts.config;
      if (config === null) { throw new Error('HTTP 404'); }
      return config;
    }
    if (a.startsWith('api repos/o/r/commits/')) {
      if (!opts.headAt) { throw new Error('HTTP 404'); }
      return opts.headAt;
    }
    if (a.startsWith('api repos/o/r/pulls/5/comments ')) { return JSON.stringify([opts.said?.inline ?? []]); }
    const said = a.match(/^api repos\/o\/r\/(?:issues|pulls)\/5\/(comments|reviews|events) /);
    if (said) { return JSON.stringify([opts.said?.[said[1] as keyof Said] ?? []]); }
    if (a.includes('--json commits')) { return JSON.stringify({ commits: [{ messageHeadline: 'feat: A', authors: [{ name: 'Me', email: 'me@x.com' }] }] }); }
    if (a.startsWith('pr view')) { return JSON.stringify(opts.view ?? view); }
    const field = talkQuery(a);
    if (field) { return talk(field, opts.talk?.[field]); }
    if (a.includes('graphql')) { return page(false, true); }
    if (a.includes('/files')) { return JSON.stringify([[{ filename: 'src/a.ts' }], [{ filename: 'b.md' }]]); }
    if (a.includes('contents/')) {
      if (opts.codeowners === null || opts.codeowners === undefined) { throw new Error('HTTP 404'); }
      return opts.codeowners;
    }
    if (a.startsWith('pr merge')) { return opts.merge ? opts.merge() : ''; }
    return '';
  }) as any);
};

describe('codeOwnersFor', () => {
  const file = '# owners\n* @default\n/docs/ @docs-owner\n*.ts @ts-owner @org/team\n';

  // @req FR:github-provider/codeowners.teams
  // @req FR:playbook-actions-git/github-pr-get.output
  it('takes the last matching rule and drops teams', () => {
    expect(codeOwnersFor(file, ['src/a.ts'])).toEqual({ owners: ['ts-owner'], covered: true, perFile: [['ts-owner']] });
    expect(codeOwnersFor(file, ['docs/x.md', 'README.md'])).toEqual({ owners: ['docs-owner', 'default'], covered: true, perFile: [['docs-owner'], ['default']] });
  });

  // @req FR:playbook-actions-git/github-pr-get.output
  it('reports no coverage without CODEOWNERS', () => {
    expect(codeOwnersFor('', ['a.ts'])).toEqual({ owners: [], covered: false, perFile: [] });
  });

  // @req FR:playbook-actions-git/github-pr-get.code-owners
  // @req FR:github-provider/codeowners.match
  // @req FR:github-provider/codeowners.match.globstar
  it('lets a leading **/ match a file at the root', () => {
    expect(codeOwnersFor('**/foo @root', ['foo', 'a/b/foo', 'foobar'])).toEqual({ owners: ['root'], covered: true, perFile: [['root'], ['root']] });
    expect(codeOwnersFor('docs/**/x.md @d', ['docs/x.md', 'docs/a/x.md']).perFile).toEqual([['d'], ['d']]);
  });

  // @req FR:github-provider/codeowners.match.single-star
  it('matches a trailing /* only to files directly in the folder', () => {
    expect(codeOwnersFor('docs/* @d', ['docs/a.md', 'docs/sub/b.md']).perFile).toEqual([['d']]);
  });

  // @req FR:github-provider/codeowners.match.unowned
  it('treats a last matching rule with no owners as unowned', () => {
    expect(codeOwnersFor('* @all\n/docs/', ['docs/a.md'])).toEqual({ owners: [], covered: false, perFile: [] });
    expect(codeOwnersFor('* @all\n/docs/', ['docs/a.md', 'x.ts'])).toEqual({ owners: ['all'], covered: true, perFile: [['all']] });
  });

  // @req FR:playbook-actions-git/github-pr-get.output
  it('leaves the author out of the code owners', () => {
    expect(codeOwnersFor('* @ME @rev', ['x.ts'])).toEqual({ owners: ['rev'], covered: true, perFile: [['ME', 'rev']] });
    expect(codeOwnersFor('* @me', ['x.ts']).owners).toEqual([]);
  });

  // @req FR:github-provider/codeowners.email
  it('skips owners given by email', () => {
    expect(codeOwnersFor('* a@b.com @user', ['x.ts'])).toEqual({ owners: ['user'], covered: true, perFile: [['user']] });
    expect(codeOwnersFor('* a@b.com', ['x.ts'])).toEqual({ owners: [], covered: true, perFile: [] });
  });
});

describe('ownerRules', () => {
  // @req FR:playbook-actions-git/github-pr-get.code-owners
  it('reads each rule line once, without comments or blank lines', () => {
    expect(ownerRules('# c\n\n* @a @b # note\n/docs/\n')).toEqual([
      { pattern: '*', owners: ['@a', '@b'] },
      { pattern: '/docs/', owners: [] },
    ]);
  });
});

describe('GitHubPRGetAction', () => {
  // @req FR:playbook-actions-git/github-pr-get.@action
  it('is the github-pr-get action, taking the PR number first', () => {
    expect(GitHubPRGetAction.actionType).toBe('github-pr-get');
    expect(GitHubPRGetAction.primaryProperty).toBe('pr');
  });

  // @req FR:playbook-actions-git/github-pr-get.large-pr
  it('lets gh print up to 64 MB, so a PR with hundreds of files does not fail with ENOBUFS', async () => {
    github();
    await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' });
    expect(gh).toHaveBeenCalled();
    for (const call of gh.mock.calls) {
      expect((call[2] as { maxBuffer?: number }).maxBuffer).toBeGreaterThanOrEqual(64 * 1024 * 1024);
    }
  });

  // @req FR:playbook-actions-git/github-pr-get.input
  // @req FR:playbook-actions-git/github-pr-get.output
  // @req FR:playbook-actions-git/github-pr-get.paginate
  // @req FR:playbook-actions-git/$pull-request
  // @req FR:playbook-actions-git/github-pr-get.derived
  // @req FR:pull-request-workflow/reconcile.hash-commands
  // @req FR:playbook-actions-git/github-pr-get.approved
  it('reads the full snapshot from the PR number alone, paging every thread', async () => {
    gh.mockImplementation(((_: string, args: string[]) => {
      const a = args.join(' ');
      if (a.startsWith('pr view')) { return JSON.stringify(view); }
      if (/\/(comments|reviews|events) /.test(a)) { return '[[]]'; }
      const field = talkQuery(a);
      if (field) { return talk(field); }
      if (a.includes('graphql')) { return a.includes('endCursor=c1') ? page(false, true) : page(true, false); }
      if (a.includes('/files')) { return JSON.stringify([[{ filename: 'src/a.ts' }], [{ filename: 'b.md' }]]); }
      if (a.includes('contents/.github/CODEOWNERS')) { return '*.ts @ts-owner'; }
      if (a.includes('contents/.xe/config/catalyst.json')) { return REMOTE; }
      return '';
    }) as any);

    const result = await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' });

    expect(result.code).toBe('Success');
    expect(result.value).toMatchObject({
      number: 5, title: 'T', author: 'me', headSha: 'abc1234', headRef: 'b', baseRef: 'main',
      labels: ['x'], assignees: ['me'], mergeStateStatus: 'CLEAN', mergeable: 'MERGEABLE',
      changedFiles: ['src/a.ts', 'b.md'], codeOwners: ['ts-owner'], codeOwned: true, pendingCodeOwners: ['ts-owner'],
      codeOwnerApproved: false, changesRequested: false,
      approved: true, checksFailed: false, checksPassed: false, threadsUnresolved: 1, threadsAwaitingAuthor: 1,
      reviews: [{ author: 'rev', state: 'APPROVED', bot: false }, { author: 'github-actions[bot]', state: 'COMMENTED', bot: true }],
      checks: [{ name: 'ci', state: 'pass' }, { name: 'lint', state: 'pending' }, { name: 'legacy', state: 'pass' }],
    });
    expect((result.value as any).threads.map((t: any) => t.resolved)).toEqual([false, true]);
    expect(result.value).toMatchObject({ hashCommands: {}, latestHashCommands: {}, authorCommentedAt: '', labelsRemovedAt: {} });
  });

  // @req FR:playbook-actions-git/github-pr-get.awaiting-author
  // @req FR:playbook-actions-git/github-pr-get.awaiting-author.self
  // @req FR:playbook-actions-git/github-pr-get.awaiting-author.marker
  it('counts the unresolved threads waiting on the author', async () => {
    const thread = (resolved: boolean, ...comments: [string, string][]) => ({
      isResolved: resolved, comments: { nodes: comments.map(([login, body]) => ({ author: { login }, body })) },
    });
    gh.mockImplementation(((_: string, args: string[]) => {
      const a = args.join(' ');
      if (a.startsWith('pr view')) { return JSON.stringify(view); }
      const field = talkQuery(a);
      if (field) { return talk(field); }
      if (a.includes('graphql')) {
        return JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [
          thread(false, ['rev', 'fix'], ['me', 'done']),
          thread(false, ['me', 'done'], ['rev', 'not quite']),
          thread(false, ['me', 'note to self']),
          thread(false, ['rev', 'which?'], ['me', '🧭 A or B?']),
          thread(true, ['rev', 'fix']),
        ] } } } } });
      }
      if (a === 'api user --jq .login') { return 'ME\n'; }
      if (/\/(files|comments|reviews|events) /.test(a)) { return '[]'; }
      throw new Error('HTTP 404');
    }) as any);

    const result = await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' });

    expect(result.value).toMatchObject({ threadsUnresolved: 4, threadsAwaitingAuthor: 3, viewer: 'ME', authoredByViewer: true });
  });

  // @req FR:playbook-actions-git/github-pr-get.awaiting-author.partial
  it('does not call a thread the author\'s alone when older comments went unread', async () => {
    gh.mockImplementation(((_: string, args: string[]) => {
      const a = args.join(' ');
      if (a.startsWith('pr view')) { return JSON.stringify(view); }
      const field = talkQuery(a);
      if (field) { return talk(field); }
      if (a.includes('graphql')) {
        return JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [
          { isResolved: false, comments: { totalCount: 101, nodes: [{ author: { login: 'me' }, body: 'done' }] } },
          { isResolved: false, comments: { totalCount: 1, nodes: [{ author: { login: 'me' }, body: 'note to self' }] } },
        ] } } } } });
      }
      if (a === 'api user --jq .login') { return 'me\n'; }
      if (/\/(files|comments|reviews|events) /.test(a)) { return '[]'; }
      throw new Error('HTTP 404');
    }) as any);

    const result = await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' });

    expect(calls().find((c) => c.includes('graphql'))).toContain('totalCount');
    expect(result.value).toMatchObject({ threadsUnresolved: 2, threadsAwaitingAuthor: 1 });
  });

  // @req FR:playbook-actions-git/github-pr-get.pending-code-owners
  it('leaves the author and approvers out of pending code owners', async () => {
    github({ codeowners: '*.ts @ME @rev @other' });
    expect((await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value).toMatchObject({ pendingCodeOwners: ['other'] });
  });

  describe('openComments', () => {
    const said = (url: string, body: string, over: object = {}) => ({
      url, body, isMinimized: false, minimizedReason: null, author: { __typename: 'User', login: 'rev' }, ...over,
    });
    const open = async (nodes: Talk) => {
      github({ talk: nodes });
      return ((await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value as PRSnapshot).openComments;
    };

    // @req FR:playbook-actions-git/github-pr-get.open-comments
    it('reports each human comment and review body that is not hidden', async () => {
      expect(await open({
        comments: [said('c1', 'please wait'), said('c2', 'me too', { author: { __typename: 'User', login: 'me' } })],
        reviews: [said('r1', 'hold on', { state: 'COMMENTED' })],
      })).toEqual(['c1', 'c2', 'r1']);
    });

    // @req FR:playbook-actions-git/github-pr-get.open-comments
    it('closes a comment only when it is hidden as Resolved', async () => {
      expect(await open({ comments: [
        said('c1', 'fix', { isMinimized: true, minimizedReason: 'resolved' }),
        said('c2', 'fix', { isMinimized: true, minimizedReason: 'RESOLVED' }),
        said('c3', 'fix', { isMinimized: true, minimizedReason: 'outdated' }),
      ] })).toEqual(['c3']);
    });

    // @req FR:playbook-actions-git/github-pr-get.open-comments
    it('leaves out a review that is not published', async () => {
      expect(await open({ reviews: [said('r1', 'draft note', { state: 'PENDING' })] })).toEqual([]);
    });

    // @req FR:playbook-actions-git/github-pr-get.open-comments.agent
    it('leaves out agent comments, with or without a hidden marker above the prefix', async () => {
      expect(await open({ comments: [
        said('c1', '🤖 [AI] local CI passed'),
        said('c2', '  ⚛️ [Catalyst][Claude] summary'),
        said('c3', '<!-- reactor-context -->\n⚛️ [Catalyst][Reactor] context'),
        said('c4', '<!-- a -->\n<!--\n b\n-->\n\n🤖 [AI] context'),
        said('c5', '<!-- note -->\nplease wait'),
        said('c6', 'please wait, see ⚛️ [Catalyst] above'),
      ] })).toEqual(['c5', 'c6']);
    });

    // @req FR:playbook-actions-git/github-pr-get.open-comments.bot
    it('leaves out bots, and counts a deleted user', async () => {
      expect(await open({ comments: [
        said('c1', 'deployed', { author: { __typename: 'Bot', login: 'vercel' } }),
        said('c2', 'please wait', { author: null }),
      ] })).toEqual(['c2']);
    });

    // @req FR:playbook-actions-git/github-pr-get.open-comments.empty
    it('leaves out a comment with no visible text', async () => {
      expect(await open({ reviews: [said('r1', '', { state: 'APPROVED' }), said('r2', ' <!-- x --> \n', { state: 'COMMENTED' })] })).toEqual([]);
    });

    // @req FR:playbook-actions-git/github-pr-get.open-comments.autopilot
    it('leaves out a comment that only asks for Autopilot', async () => {
      expect(await open({ comments: [
        said('c1', '#autopilot \n'),
        said('c2', '#AutoPilot'),
        said('c3', '#autopilot\nbut wait for the spec'),
        said('c4', '#needs-info'),
      ] })).toEqual(['c3', 'c4']);
    });

    // @req FR:playbook-actions-git/github-pr-get.paginate
    it('pages through every comment and review', async () => {
      github();
      const base = gh.getMockImplementation() as any;
      gh.mockImplementation(((cmd: string, args: string[], o: object) => {
        const a = args.join(' ');
        const field = talkQuery(a);
        if (!field) { return base(cmd, args, o); }
        return a.includes('endCursor=n1') ? talk(field, [said(field + '2', 'wait')]) : talk(field, [said(field + '1', 'wait')], 'n1');
      }) as any);
      expect((await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value).toMatchObject({
        openComments: ['comments1', 'comments2', 'reviews1', 'reviews2'],
      });
    });
  });

  describe('hashCommands', () => {
    const me = { login: 'me', type: 'User' };
    const comment = (body: string, over: object = {}) => ({
      user: me, body, html_url: 'c1', created_at: '2026-01-02T00:00:00Z', ...over,
    });
    const commands = async (said: Said) => {
      github({ said });
      return ((await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value as PRSnapshot).hashCommands;
    };

    // @req FR:pull-request-workflow/reconcile.hash-commands.agent
    it('ignores an agent comment that starts with a hidden marker', async () => {
      expect(await commands({ comments: [comment('<!-- catalyst:comment -->\n⚛️ [Catalyst] add\n#autopilot')] })).toEqual({});
    });

    // @req FR:playbook-actions-git/github-pr-get.hash-commands
    it("reports each user's latest PR comment or submitted review for each hash command", async () => {
      expect(await commands({ comments: [comment('LGTM\n#autopilot')] })).toEqual({ autopilot: { me: { url: 'c1', at: '2026-01-02T00:00:00Z' } } });
      expect(await commands({ comments: [comment('#ship #AutoPilot', { updated_at: '2026-01-03T00:00:00Z' })] })).toEqual({
        // An edit doesn't make an old command new
        ship: { me: { url: 'c1', at: '2026-01-02T00:00:00Z' } },
        autopilot: { me: { url: 'c1', at: '2026-01-02T00:00:00Z' } },
      });
      expect(await commands({
        comments: [comment('#autopilot'), comment('#autopilot', { user: { login: 'rev', type: 'User' }, html_url: 'c2' })],
        reviews: [{ user: me, body: '#autopilot', html_url: 'r1', state: 'COMMENTED', submitted_at: '2026-01-05T00:00:00Z' }],
      })).toEqual({ autopilot: { me: { url: 'r1', at: '2026-01-05T00:00:00Z' }, rev: { url: 'c2', at: '2026-01-02T00:00:00Z' } } });
      expect(await commands({ reviews: [{ user: me, body: '#autopilot', html_url: 'r1', state: 'PENDING' }] })).toEqual({});
      expect(await commands({ comments: [comment('#autopilot', { user: { login: 'bot', type: 'Bot' } })] })).toEqual({});
    });

    // @req FR:pull-request-workflow/reconcile.hash-commands.line
    // @req FR:pull-request-workflow/reconcile.hash-commands.agent
    // @req FR:pull-request-workflow/reconcile.hash-commands.quote
    // @req FR:pull-request-workflow/reconcile.hash-commands.code
    it.each([
      ['a sentence that mentions it', 'Turn on #autopilot please'],
      ['an agent comment', '🤖 [AI] Done.\n#autopilot'],
      ['a Catalyst comment', '⚛️ [Catalyst] #autopilot'],
      ['a comment that quotes', '> #autopilot\nok'],
      ['fenced code', '```\n#autopilot\n```'],
      ['an unclosed fence', '~~~\n#autopilot'],
      ['inline code', '`#autopilot`'],
      ['an indented code block', 'Run:\n\n    #autopilot'],
    ])('ignores %s', (_, body) => {
      expect(hashCommands(body)).toEqual([]);
    });

    // @req FR:pull-request-workflow/reconcile.hash-commands
    // @req FR:pull-request-workflow/reconcile.hash-commands.line
    it('takes each hashtag on a line of only hashtags, lowercase', () => {
      expect(hashCommands('Looks good.\n\n  #lgtm #autopilot  ')).toEqual(['lgtm', 'autopilot']);
      expect(hashCommands('```\ncode\n```\n#AUTOPILOT')).toEqual(['autopilot']);
      expect(hashCommands('#autopilot2\n#autopilots')).toEqual(['autopilot2', 'autopilots']);
    });

    // @req FR:playbook-actions-git/github-pr-get.hash-commands
    // @req FR:playbook-actions-git/github-pr-get.hash-commands.top-level
    it('reads hash commands in inline review comments, but not #autopilot, and never counts them as the author commenting', async () => {
      const rev = { login: 'rev', type: 'User' };
      github({ said: { inline: [
        comment('#needs-info\n#autopilot', { user: rev, html_url: 'i1', created_at: '2026-01-04T00:00:00Z' }),
        comment('#autopilot', { html_url: 'i2', created_at: '2026-01-05T00:00:00Z' }),
      ] } });
      const pr = (await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value as PRSnapshot;
      expect(pr.hashCommands).toEqual({ 'needs-info': { rev: { url: 'i1', at: '2026-01-04T00:00:00Z' } } });
      expect(pr.latestHashCommands).toEqual({ 'needs-info': { user: 'rev', url: 'i1', at: '2026-01-04T00:00:00Z' } });
      expect(pr.authorCommentedAt).toBe('');
    });

    // @req FR:playbook-actions-git/github-pr-get.hash-commands.latest
    it('reports the latest comment from anyone for each hash command', async () => {
      github({ said: {
        comments: [comment('#needs-info', { user: { login: 'rev', type: 'User' }, html_url: 'c2', created_at: '2026-01-03T00:00:00Z' }), comment('#needs-info')],
      } });
      const pr = (await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value as PRSnapshot;
      expect(pr.latestHashCommands).toEqual({ 'needs-info': { user: 'rev', url: 'c2', at: '2026-01-03T00:00:00Z' } });
    });

    // @req FR:playbook-actions-git/github-pr-get.author-commented
    it('reports when the author last commented or reviewed, agent replies included', async () => {
      github({ said: {
        comments: [comment('🤖 [AI] Fixed.', { created_at: '2026-01-03T00:00:00Z' }), comment('?', { user: { login: 'rev', type: 'User' }, created_at: '2026-01-09T00:00:00Z' })],
        reviews: [{ user: me, body: '', html_url: 'r1', state: 'PENDING' }],
      } });
      const pr = (await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value as PRSnapshot;
      expect(pr.authorCommentedAt).toBe('2026-01-03T00:00:00Z');
    });

    // @req FR:playbook-actions-git/github-pr-get.author-commented
    it('counts the author replying in the inline thread of the latest #needs-info, not in other threads', async () => {
      const rev = { login: 'rev', type: 'User' };
      const ask = (id: number, at: string) => comment('#needs-info', { user: rev, id, created_at: at });
      const reply = (id: number, to: number, at: string) => comment('Answer', { id, in_reply_to_id: to, created_at: at });
      const run = async (inline: object[]) => {
        github({ said: { inline } });
        return ((await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value as PRSnapshot).authorCommentedAt;
      };
      // Reply in the thread that carried the command
      expect(await run([ask(1, '2026-01-04T00:00:00Z'), reply(2, 1, '2026-01-05T00:00:00Z')])).toBe('2026-01-05T00:00:00Z');
      // Reply in a different thread
      expect(await run([ask(1, '2026-01-04T00:00:00Z'), reply(3, 9, '2026-01-05T00:00:00Z')])).toBe('');
      // Reply in an older command's thread after a newer command was posted
      expect(await run([
        ask(1, '2026-01-04T00:00:00Z'), ask(4, '2026-01-05T00:00:00Z'), reply(2, 1, '2026-01-06T00:00:00Z'),
      ])).toBe('');
      // Reply before any command
      expect(await run([reply(2, 1, '2026-01-03T00:00:00Z'), ask(1, '2026-01-04T00:00:00Z')])).toBe('');
    });

    // @req FR:playbook-actions-git/github-pr-get.labels-removed
    it('reports when each label was last removed', async () => {
      github({ said: { events: [
        { event: 'unlabeled', label: { name: 'A' }, created_at: '2026-01-03T00:00:00Z' },
        { event: 'unlabeled', label: { name: 'A' }, created_at: '2026-01-01T00:00:00Z' },
        { event: 'labeled', label: { name: 'B' }, created_at: '2026-01-04T00:00:00Z' },
      ] } });
      const pr = (await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value as PRSnapshot;
      expect(pr.labelsRemovedAt).toEqual({ A: '2026-01-03T00:00:00Z' });
    });

    // @req FR:playbook-actions-git/github-pr-get.labeled-by
    it('reports who applied each label last', async () => {
      github({ said: { events: [
        { event: 'labeled', label: { name: 'A' }, actor: { login: 'old' }, created_at: '2026-01-01T00:00:00Z' },
        { event: 'labeled', label: { name: 'A' }, actor: { login: 'new' }, created_at: '2026-01-03T00:00:00Z' },
        { event: 'labeled', label: { name: 'B' }, actor: null, created_at: '2026-01-04T00:00:00Z' },
      ] } });
      const pr = (await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value as PRSnapshot;
      expect(pr.labeledBy).toEqual({ A: 'new', B: '' });
    });

    // @req FR:playbook-actions-git/github-pr-get.ready-at
    it('reports when the PR was last marked ready for review', async () => {
      github({ said: { events: [
        { event: 'ready_for_review', created_at: '2026-01-02T00:00:00Z' },
        { event: 'ready_for_review', created_at: '2026-01-05T00:00:00Z' },
        { event: 'convert_to_draft', created_at: '2026-01-06T00:00:00Z' },
      ] } });
      expect(((await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value as PRSnapshot).readyAt).toBe('2026-01-05T00:00:00Z');
      github();
      expect(((await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value as PRSnapshot).readyAt).toBe('');
    });
  });

  // @req FR:playbook-actions-git/github-pr-get.approved
  it('is not approved without a human approval or with a change request', async () => {
    const reviewed = (latestReviews: object[]) => {
      github({ view: { ...view, latestReviews } });
      return new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' }).then((r) => (r.value as any).approved);
    };
    expect(await reviewed([{ author: { login: 'copilot-pull-request-reviewer' }, state: 'APPROVED' }])).toBe(false);
    expect(await reviewed([{ author: { login: 'rev' }, state: 'APPROVED' }, { author: { login: 'x' }, state: 'CHANGES_REQUESTED' }])).toBe(false);
  });

  // @req FR:playbook-actions-git/github-pr-get.approved.any-commit
  it('counts an approval given on an older commit', async () => {
    github({ view: { ...view, headRefOid: 'def5678', latestReviews: [{ author: { login: 'rev' }, state: 'APPROVED', commit: { oid: 'abc1234' } }] } });
    expect((await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value).toMatchObject({ approved: true });
  });

  // @req FR:playbook-actions-git/github-pr-get.checks-passed
  it('reports checks passed only when every check passed or was skipped', async () => {
    github({ view: { ...view, statusCheckRollup: [
      { name: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' },
      { name: 'opt', status: 'COMPLETED', conclusion: 'SKIPPED' },
    ] } });
    expect((await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value).toMatchObject({ checksPassed: true, checksFailed: false });
  });

  // @req FR:playbook-actions-git/github-pr-get.code-owner-approved
  it('reports code-owner approval when a code owner approved, or no user owns a changed file', async () => {
    const get = async () => (await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value;
    github({ codeowners: '*.ts @rev' });
    expect(await get()).toMatchObject({ codeOwnerApproved: true });
    github({ codeowners: '*.ts @other' });
    expect(await get()).toMatchObject({ codeOwnerApproved: false });
    github({ codeowners: '*.ts @org/team' });
    expect(await get()).toMatchObject({ codeOwned: true, codeOwnerApproved: true });
    github();
    expect(await get()).toMatchObject({ codeOwned: false, codeOwnerApproved: true });
    // The author's own files are not gated on the author
    github({ codeowners: '*.ts @rev\n*.md @me' });
    expect(await get()).toMatchObject({ codeOwnerApproved: true });
    // Each owned file needs its own owner's approval
    github({ codeowners: '*.ts @rev\n*.md @other' });
    expect(await get()).toMatchObject({ codeOwnerApproved: false });
  });

  // @req FR:playbook-actions-git/github-pr-get.owned-by-others
  it('reports a changed file owned by someone other than the author', async () => {
    const get = async () => (await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value;
    // Changed files: src/a.ts and b.md
    for (const none of ['* @me', '# solo\n*.ts @ME\n*.md @me', '* @me\ndocs/ @other', 'docs/ @other', '# nobody yet']) {
      github({ codeowners: none });
      expect(await get()).toMatchObject({ codeOwnedByOthers: false });
    }
    github();
    expect(await get()).toMatchObject({ codeOwnedByOthers: false });
    for (const other of ['*.md @other', '* @me @org/team', '*.ts a@b.com', '* @me\n*.md @me @rev']) {
      github({ codeowners: other });
      expect(await get()).toMatchObject({ codeOwnedByOthers: true });
    }
  });

  // @req FR:playbook-actions-git/github-pr-get.output
  it('treats a missing CODEOWNERS as no code owners', async () => {
    github();

    const result = await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' });

    expect(result.value).toMatchObject({ codeOwners: [], codeOwned: false });
  });

  // @req FR:playbook-actions-git/github-pr-get.code-owners.read-error
  it('fails rather than skip the code-owner gate when CODEOWNERS can\'t be read', async () => {
    github();
    const answer = gh.getMockImplementation() as (file: string, args: string[]) => string;
    gh.mockImplementation(((file: string, args: string[]) => {
      if (args.join(' ').includes('contents/')) { throw new Error('HTTP 502: Bad Gateway'); }
      return answer(file, args);
    }) as any);
    expect((await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).code).not.toBe('Success');
  });

  // @req FR:playbook-actions-git/github-pr-get.viewer
  it('reports no signed-in user when the token can\'t read one', async () => {
    github();
    const answer = gh.getMockImplementation() as (file: string, args: string[]) => string;
    gh.mockImplementation(((file: string, args: string[]) => {
      if (args.join(' ').startsWith('api user')) { throw new Error('HTTP 403: Resource not accessible by integration'); }
      return answer(file, args);
    }) as any);
    const result = await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' });
    expect(result.code).toBe('Success');
    expect(result.value).toMatchObject({ viewer: '', authoredByViewer: false });
  });

  // @req FR:playbook-actions-git/github-pr-get.workflow-token
  it.each([
    ['in GitHub Actions with no signed-in user', 'true', true, true],
    ['outside GitHub Actions', undefined, true, false],
    ['with a signed-in user', 'true', false, false],
  ])('reports a workflow token only %s', async (_name, actions, noUser, expected) => {
    github();
    const answer = gh.getMockImplementation() as (file: string, args: string[]) => string;
    gh.mockImplementation(((file: string, args: string[]) => {
      if (args.join(' ').startsWith('api user')) {
        if (noUser) { throw new Error('HTTP 403'); }
        return 'me\n';
      }
      return answer(file, args);
    }) as any);
    const saved = process.env.GITHUB_ACTIONS;
    if (actions === undefined) { delete process.env.GITHUB_ACTIONS; } else { process.env.GITHUB_ACTIONS = actions; }
    try {
      const pr = (await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value as PRSnapshot;
      expect(pr.workflowToken).toBe(expected);
    } finally {
      if (saved === undefined) { delete process.env.GITHUB_ACTIONS; } else { process.env.GITHUB_ACTIONS = saved; }
    }
  });

  // @req FR:playbook-actions-git/github-pr-get.checks-passed.cancelled
  it('counts a cancelled check as failed', async () => {
    github({ view: { ...view, statusCheckRollup: [{ name: 'ci', status: 'COMPLETED', conclusion: 'CANCELLED' }] } });
    expect((await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value).toMatchObject({
      checks: [{ name: 'ci', state: 'fail' }], checksPassed: false, checksFailed: true,
    });
  });

  // @req FR:playbook-actions-git/github-pr-get.checks-passed.none
  // @req FR:playbook-actions-git/github-pr-get.checks-passed.none.unreadable
  // @req FR:playbook-actions-git/github-pr-get.checks-passed.none.dynamic
  it('waits for checks when the head has none yet and an active workflow would run on the PR', async () => {
    const withWorkflows = (files: Record<string, string | Error>) => {
      github({ view: { ...view, statusCheckRollup: [] } });
      const answer = gh.getMockImplementation() as (file: string, args: string[]) => string;
      gh.mockImplementation(((file: string, args: string[]) => {
        const a = args.join(' ');
        if (a.includes('actions/workflows')) { return [...Object.keys(files), 'dynamic/dependabot/dependabot-updates'].join('\n'); }
        const path = Object.keys(files).find((p) => a.includes(`contents/${p}?`));
        if (path) {
          const body = files[path];
          if (body instanceof Error) { throw body; }
          return body;
        }
        return answer(file, args);
      }) as any);
      return new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' }).then((r) => (r.value as any).checksPassed);
    };
    expect(await withWorkflows({ '.github/workflows/ci.yml': 'on: [pull_request]\n' })).toBe(false);
    expect(await withWorkflows({})).toBe(true);
    // Workflows that never run on this PR don't hold it
    expect(await withWorkflows({
      '.github/workflows/deploy.yml': 'on:\n  push:\n    branches: [main]\n',
      '.github/workflows/nightly.yml': 'on:\n  schedule:\n    - cron: "0 0 * * *"\n',
    })).toBe(true);
    // Can't read it: assume it runs
    expect(await withWorkflows({ '.github/workflows/ci.yml': new Error('HTTP 502') })).toBe(false);
  });

  // @req FR:playbook-actions-git/github-pr-get.checks-passed.none.orphan
  it('ignores a registered workflow whose file is missing on the base branch', async () => {
    github({ view: { ...view, statusCheckRollup: [] } });
    const answer = gh.getMockImplementation() as (file: string, args: string[]) => string;
    gh.mockImplementation(((file: string, args: string[]) => {
      const a = args.join(' ');
      if (a.includes('actions/workflows')) { return '.github/workflows/pr-lifecycle.yml'; }
      if (a.includes('contents/.github/workflows/pr-lifecycle.yml?')) { throw gh404(args); }
      return answer(file, args);
    }) as any);
    expect((await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value).toMatchObject({ checksPassed: true, checksBlocking: [] });
  });

  // @req FR:playbook-actions-git/github-pr-get.checks-passed.none.orphan
  it('waits for a workflow the PR adds, which has no file on the base branch yet', async () => {
    github({ view: { ...view, statusCheckRollup: [] } });
    const answer = gh.getMockImplementation() as (file: string, args: string[]) => string;
    gh.mockImplementation(((file: string, args: string[]) => {
      const a = args.join(' ');
      if (a.includes('actions/workflows')) { return '.github/workflows/new.yml'; }
      if (a.includes('contents/.github/workflows/new.yml?ref=main')) { throw gh404(args); }
      if (a.includes('contents/.github/workflows/new.yml?')) { return 'on: [pull_request]\n'; }
      return answer(file, args);
    }) as any);
    expect((await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value).toMatchObject({ checksPassed: false, checksBlocking: ['new.yml (no check reported yet)'] });
  });

  // @req FR:playbook-actions-git/github-pr-get.checks-passed.none.orphan
  // @req FR:playbook-actions-git/github-pr-get.checks-passed.none.unreadable
  it('still waits when a workflow file can\'t be read for a reason other than a 404', async () => {
    github({ view: { ...view, statusCheckRollup: [] } });
    const answer = gh.getMockImplementation() as (file: string, args: string[]) => string;
    gh.mockImplementation(((file: string, args: string[]) => {
      const a = args.join(' ');
      if (a.includes('actions/workflows')) { return '.github/workflows/ci.yml'; }
      if (a.includes('contents/.github/workflows/ci.yml?')) { throw new GitHubNotFoundError('GitHub resource not found', undefined, new Error('could not resolve host: api.github.com')); }
      return answer(file, args);
    }) as any);
    expect((await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value).toMatchObject({ checksPassed: false });
  });

  // @req FR:playbook-actions-git/github-pr-get.checks-blocking
  // @req FR:playbook-actions-git/github-pr-get.checks-blocking.awaited
  it('names each check that failed or is running, and each workflow that has not reported', async () => {
    github({ view: { ...view, statusCheckRollup: [
      { name: 'build', workflowName: 'CI', status: 'COMPLETED', conclusion: 'FAILURE' },
      { name: 'lint', status: 'IN_PROGRESS', conclusion: '' },
      { name: 'docs', status: 'COMPLETED', conclusion: 'SUCCESS' },
    ] } });
    expect((await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value).toMatchObject({ checksBlocking: ['CI / build (failed)', 'lint (running)'] });
    github({ view: { ...view, statusCheckRollup: [] } });
    const answer = gh.getMockImplementation() as (file: string, args: string[]) => string;
    gh.mockImplementation(((file: string, args: string[]) => {
      const a = args.join(' ');
      if (a.includes('actions/workflows')) { return '.github/workflows/ci.yml'; }
      if (a.includes('contents/.github/workflows/ci.yml?')) { return 'on: [pull_request]\n'; }
      return answer(file, args);
    }) as any);
    expect((await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value).toMatchObject({ checksPassed: false, checksBlocking: ['ci.yml (no check reported yet)'] });
  });

  // @req FR:playbook-actions-git/github-pr-get.checks-passed.none
  // @req FR:playbook-actions-git/github-pr-get.checks-passed.none.types
  it('reads a workflow trigger the way Actions does', () => {
    const pr = { headRef: 'feat/x', baseRef: 'main', files: ['src/a.ts'] };
    expect(workflowRunsOnPR('pull_request', pr)).toBe(true);
    expect(workflowRunsOnPR({ pull_request: { branches: ['dev'] } }, pr)).toBe(false);
    expect(workflowRunsOnPR({ pull_request: { paths: ['docs/**'] } }, pr)).toBe(false);
    expect(workflowRunsOnPR({ pull_request: { paths: ['**', '!src/**'] } }, pr)).toBe(false);
    expect(workflowRunsOnPR({ pull_request: { paths: ['**', '!src/**', 'src/a.ts'] } }, pr)).toBe(true);
    expect(workflowRunsOnPR({ pull_request_target: { 'paths-ignore': ['docs/**'] } }, pr)).toBe(true);
    expect(workflowRunsOnPR({ push: null }, pr)).toBe(true);
    expect(workflowRunsOnPR({ push: { branches: ['feat/**'] } }, pr)).toBe(true);
    expect(workflowRunsOnPR({ push: { tags: ['v*'] } }, pr)).toBe(false);
    expect(workflowRunsOnPR(['workflow_dispatch', 'release'], pr)).toBe(false);
    expect(workflowRunsOnPR({ pull_request: { types: ['closed'] } }, pr)).toBe(false);
    expect(workflowRunsOnPR({ pull_request: { types: ['labeled', 'synchronize'] } }, pr)).toBe(true);
  });

  // @req FR:playbook-actions-git/github-pr-get.checks-passed.workflow
  it('keeps same-named jobs in different workflows apart', async () => {
    github({ view: { ...view, statusCheckRollup: [
      { name: 'build', workflowName: 'A', status: 'COMPLETED', conclusion: 'FAILURE' },
      { name: 'build', workflowName: 'B', status: 'COMPLETED', conclusion: 'SUCCESS' },
    ] } });
    expect((await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value).toMatchObject({
      checks: [{ name: 'build', state: 'fail' }, { name: 'build', state: 'pass' }], checksPassed: false, checksFailed: true,
    });
  });

  // @req FR:pull-request-workflow/reconcile.own-checks
  it('ignores checks of the Catalyst PR workflow', async () => {
    github({ view: { ...view, statusCheckRollup: [
      { name: 'reconcile', workflowName: 'Catalyst PR', status: 'IN_PROGRESS', conclusion: '' },
      { name: 'build', workflowName: 'CI', status: 'COMPLETED', conclusion: 'SUCCESS' },
    ] } });
    expect((await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value).toMatchObject({
      checks: [{ name: 'build', state: 'pass' }], checksPassed: true, checksFailed: false,
    });
  });

  // @req FR:pull-request-workflow/reconcile.own-checks.name
  it.each([
    ['another workflow file takes the name', '.github/workflows/ci.yml\n.github/workflows/catalyst-pr.yml'],
    ['the head\'s runs can\'t be read', null],
  ])('counts checks named Catalyst PR when %s', async (_name, runs) => {
    github({ view: { ...view, statusCheckRollup: [
      { name: 'build', workflowName: 'Catalyst PR', status: 'COMPLETED', conclusion: 'FAILURE' },
    ] } });
    const answer = gh.getMockImplementation() as (file: string, args: string[]) => string;
    gh.mockImplementation(((file: string, args: string[]) => {
      if (args.join(' ').includes('actions/runs')) {
        if (runs === null) { throw new Error('HTTP 403'); }
        return runs;
      }
      return answer(file, args);
    }) as any);
    expect(((await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value as any).checksFailed).toBe(true);
  });

  // @req FR:pull-request-workflow/reconcile.own-checks
  it('does not wait for the Catalyst PR workflow when the head has no other check', async () => {
    github({ view: { ...view, statusCheckRollup: [] } });
    const answer = gh.getMockImplementation() as (file: string, args: string[]) => string;
    gh.mockImplementation(((file: string, args: string[]) => {
      const a = args.join(' ');
      if (a.includes('actions/workflows')) { return '.github/workflows/catalyst-pr.yml'; }
      if (a.includes('contents/.github/workflows/catalyst-pr.yml?')) { return 'name: Catalyst PR\non:\n  pull_request_target:\n'; }
      return answer(file, args);
    }) as any);
    expect(((await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value as any).checksPassed).toBe(true);
  });

  // @req FR:playbook-actions-git/github-pr-get.approved
  // @req FR:playbook-actions-git/github-pr-get.review-required
  it('follows GitHub\'s review decision when the repository sets review rules', async () => {
    const decided = async (reviewDecision: string, latestReviews = view.latestReviews) => {
      github({ view: { ...view, reviewDecision, latestReviews } });
      return (await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value as any;
    };
    // Two approvals required, one given
    expect(await decided('REVIEW_REQUIRED')).toMatchObject({ approved: false, reviewRequired: true });
    expect(await decided('APPROVED', [])).toMatchObject({ approved: true, reviewRequired: true });
    expect(await decided('CHANGES_REQUESTED')).toMatchObject({ approved: false, reviewRequired: true });
  });

  // @req FR:playbook-actions-git/github-pr-get.approved.default
  // @req FR:playbook-actions-git/github-pr-get.review-required
  it('takes one human approval when the repository sets no review rule', async () => {
    github({ view: { ...view, reviewDecision: '' } });
    expect((await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value).toMatchObject({ approved: true, reviewRequired: false });
  });

  // @req FR:playbook-actions-git/github-pr-get.no-shell
  it('runs gh without a shell', async () => {
    github();
    await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' });
    expect(gh).toHaveBeenCalled();
    expect(require('child_process').execSync).not.toHaveBeenCalled();
  });

  // @req FR:playbook-actions-git/common.validation
  it('rejects a bad PR number', async () => {
    expect((await new GitHubPRGetAction().execute({ pr: 0 })).code).toBe('GitHubPRGetConfigInvalid');
  });
});

/** Answer `gh pr view --json labels,assignees` with the PR's current values, and the rest as GitHub would */
const current = ({ labels = [] as string[], assignees = [] as string[] }) => {
  github();
  const snapshot = gh.getMockImplementation() as (file: string, args: string[]) => string;
  gh.mockImplementation(((file: string, args: string[]) =>
    args.join(' ').includes('--json labels,assignees')
      ? JSON.stringify({ labels: labels.map((name) => ({ name })), assignees: assignees.map((login) => ({ login })) })
      : snapshot(file, args)) as any);
};
const edits = () => calls().filter((c) => c.startsWith('pr edit'));

describe('GitHubPREditAction', () => {
  beforeEach(() => current({}));

  // @req FR:playbook-actions-git/github-pr-edit.@action
  it('is the github-pr-edit action, taking the PR number first', () => {
    expect(GitHubPREditAction.actionType).toBe('github-pr-edit');
    expect(GitHubPREditAction.primaryProperty).toBe('pr');
  });

  // @req FR:playbook-actions-git/github-pr-edit.input
  // @req FR:playbook-actions-git/github-pr-edit.output
  // @req FR:playbook-actions-git/github-pr-edit.no-shell
  it('edits labels and assignees in one gh call without a shell', async () => {
    current({ labels: ['d'], assignees: ['v'] });
    const result = await new GitHubPREditAction().execute({
      pr: 5, repository: 'o/r', addLabels: ['a b', 'c'], removeLabels: ['d'], addAssignees: ['u'], removeAssignees: ['v'],
    });

    expect(result.code).toBe('Success');
    expect(calls().filter((c) => c.startsWith('pr edit'))).toHaveLength(1);
    expect(gh.mock.calls[1][1]).toEqual([
      'pr', 'edit', '5', '-R', 'o/r',
      '--add-label', 'a b,c', '--remove-label', 'd', '--add-assignee', 'u', '--remove-assignee', 'v',
    ]);
    // The PR as it stands after the edit
    expect(result.value).toMatchObject({ number: 5, headSha: 'abc1234', checksPassed: false });
    expect(result.message).toBe('Edited PR (4 properties)');
  });

  // @req FR:playbook-actions-git/github-pr-edit.input
  it('edits the title, body, base, milestone, reviewers, and projects too', async () => {
    await new GitHubPREditAction().execute({
      pr: 5, repository: 'o/r', title: 'New', body: 'Text', base: 'dev', milestone: 'v1',
      addReviewers: ['r1', 'r2'], removeReviewers: ['r3'], addProjects: ['p'], removeProjects: ['q'],
    });

    expect(gh.mock.calls[0][1]).toEqual([
      'pr', 'edit', '5', '-R', 'o/r',
      '--title', 'New', '--body', 'Text', '--base', 'dev', '--milestone', 'v1',
      '--add-reviewer', 'r1,r2', '--remove-reviewer', 'r3', '--add-project', 'p', '--remove-project', 'q',
    ]);
  });

  // @req FR:playbook-actions-git/github-pr-edit.input
  it('clears the milestone', async () => {
    await new GitHubPREditAction().execute({ pr: 5, repository: 'o/r', removeMilestone: true });

    expect(gh.mock.calls[0][1]).toEqual(['pr', 'edit', '5', '-R', 'o/r', '--remove-milestone']);
  });

  // @req FR:playbook-actions-git/github-pr-edit.idempotent
  it('makes no edit call when nothing changes', async () => {
    const result = await new GitHubPREditAction().execute({ pr: 5, repository: 'o/r', addLabels: [], removeLabels: [] });

    expect(result.message).toBe('PR already up to date');
    expect(edits()).toEqual([]);
  });

  // @req FR:playbook-actions-git/github-pr-edit.idempotent
  it('skips a label or assignee already as asked, so an unchanged PR gets no edit', async () => {
    current({ labels: ['a'], assignees: ['u'] });

    const result = await new GitHubPREditAction().execute({
      pr: 5, repository: 'o/r', addLabels: ['a'], removeLabels: ['gone'], addAssignees: ['U'], removeAssignees: ['nobody'],
    });

    expect(result.message).toBe('PR already up to date');
    expect(calls().some((c) => c.startsWith('pr edit'))).toBe(false);
  });

  it('ignores blank entries', async () => {
    current({});
    await new GitHubPREditAction().execute({ pr: 5, repository: 'o/r', addLabels: ['', 'a', null, 'a'] as any });

    expect(calls().filter((c) => c.startsWith('pr edit'))).toEqual(['pr edit 5 -R o/r --add-label a']);
  });

  // @req FR:playbook-actions-git/github-pr-edit.assignees
  it('sets the exact assignees, leaving them alone when unset', async () => {
    current({ assignees: ['keep', 'drop'] });
    await new GitHubPREditAction().execute({ pr: 5, repository: 'o/r', assignees: ['keep', 'new'] });
    expect(calls().filter((c) => c.startsWith('pr edit'))).toEqual(['pr edit 5 -R o/r --add-assignee new --remove-assignee drop']);

    gh.mockClear();
    await new GitHubPREditAction().execute({ pr: 5, repository: 'o/r', assignees: null });
    expect(edits()).toEqual([]);
  });

  // @req FR:playbook-actions-git/common.validation
  it('rejects a bad PR number', async () => {
    expect((await new GitHubPREditAction().execute({ pr: -1 })).code).toBe('GitHubPREditConfigInvalid');
  });
});

describe('mergeRefusal', () => {
  const snap = (over: Partial<PRSnapshot> = {}): PRSnapshot => ({
    number: 5, title: 'T', url: 'u', author: 'me', isDraft: false, state: 'OPEN', headSha: 'abc1234def', headRef: 'b', baseRef: 'main',
    labels: [], assignees: [], reviews: [], checks: [{ name: 'ci', state: 'pass' }], threads: [],
    changedFiles: ['a.ts'], codeOwners: [], codeOwned: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN',
    reviewDecision: '', approved: false, reviewRequired: false, pendingCodeOwners: [], checksFailed: false, checksBlocking: [], checksPassed: true, threadsUnresolved: 0, threadsAwaitingAuthor: 0, openComments: [],
    viewer: 'me', authoredByViewer: true, workflowToken: false, labeledBy: {}, codeOwnerApproved: true, codeOwnersConfigured: false, codeOwnedByOthers: false, changesRequested: false, hashCommands: {}, latestHashCommands: {}, authorCommentedAt: '', labelsRemovedAt: {}, readyAt: '', baseGone: false, headLongLived: false, sameRepository: true, skippedChecks: [],
    checkSource: 'remote', localCiUrl: '', loopReview: false, loopPassUrl: '',
    ...over,
  });
  const code = (over: Partial<PRSnapshot>, sha?: string) => mergeRefusal(snap(over), sha)?.code;

  // @req FR:playbook-actions-git/github-pr-merge.gates
  // @req FR:playbook-actions-git/github-pr-merge.gates.code-owners
  it('allows a clean PR, with no code-owner approval when no owner covers a file', () => {
    expect(mergeRefusal(snap())).toBeUndefined();
    expect(mergeRefusal(snap({ checks: [{ name: 'a', state: 'skip' }, { name: 'b', state: 'pass' }] }))).toBeUndefined();
  });

  // @req FR:playbook-actions-git/github-pr-merge.gates.open
  it('never merges a PR that is closed or merged', () => {
    expect(code({ state: 'MERGED' })).toBe('PullRequestNotOpen');
    expect(code({ state: 'CLOSED' })).toBe('PullRequestNotOpen');
  });

  // @req FR:playbook-actions-git/github-pr-merge.gates.draft
  it('never merges a draft', () => {
    expect(code({ isDraft: true })).toBe('PullRequestNotPublished');
  });

  // @req FR:playbook-actions-git/github-pr-merge.gates.checks
  it('requires every check to pass', () => {
    expect(code({ checks: [{ name: 'ci', state: 'pending' }] })).toBe('PullRequestChecksNotPassing');
    expect(code({ checks: [{ name: 'ci', state: 'fail' }] })).toBe('PullRequestChecksNotPassing');
    expect(mergeRefusal(snap({ checks: [{ name: 'ci', state: 'fail' }] }))?.message).toContain('ci (failed)');
  });

  // @req FR:playbook-actions-git/github-pr-merge.gates.code-owners
  it('requires a code owner to approve when one covers a changed file', () => {
    const owned = { codeOwned: true, codeOwners: ['owner', 'other'], pendingCodeOwners: ['other'] };
    expect(code({ ...owned, codeOwnerApproved: false })).toBe('PullRequestNotCodeOwnerApproved');
    expect(mergeRefusal(snap({ ...owned, codeOwnerApproved: false }))?.message).toBe('A code owner needs to approve the PR (other).');
    expect(code({ ...owned, codeOwnerApproved: true })).toBeUndefined();
  });

  // @req FR:playbook-actions-git/github-pr-merge.gates.changes-requested
  it('refuses a PR with changes requested', () => {
    expect(code({ changesRequested: true })).toBe('PullRequestChangesRequested');
  });

  // @req FR:playbook-actions-git/github-pr-merge.gates.threads
  it('requires every thread resolved', () => {
    expect(code({ threadsUnresolved: 1 })).toBe('PullRequestHasUnresolvedThreads');
    expect(mergeRefusal(snap({ threadsUnresolved: 2 }))?.message).toBe('2 review threads are unresolved.');
  });

  // @req FR:playbook-actions-git/github-pr-merge.gates.comments
  it('refuses a PR with an open human comment and names it', () => {
    expect(mergeRefusal(snap({ openComments: ['u1', 'u2'] }))).toEqual({
      code: 'PullRequestHasOpenComments',
      message: '2 comments are open. Hide each as Resolved once addressed: u1, u2',
    });
    expect(mergeRefusal(snap({ openComments: ['u1'] }))?.message).toBe('1 comment is open. Hide it as Resolved once addressed: u1');
  });

  // @req FR:playbook-actions-git/github-pr-merge.gates.merge-state
  it('requires a merge state GitHub allows to merge', () => {
    expect(code({ mergeStateStatus: 'DIRTY' })).toBe('PullRequestNotMergeable');
    expect(code({ mergeStateStatus: 'BEHIND' })).toBe('PullRequestNotMergeable');
    expect(code({ mergeStateStatus: 'UNKNOWN' })).toBe('PullRequestNotMergeable');
    expect(code({ mergeStateStatus: 'BLOCKED' })).toBe('PullRequestNotMergeable');
    expect(code({ mergeStateStatus: 'CLEAN' })).toBeUndefined();
    expect(code({ mergeStateStatus: 'HAS_HOOKS' })).toBeUndefined();
    expect(code({ mergeStateStatus: 'UNSTABLE' })).toBeUndefined();
  });

  // @req FR:playbook-actions-git/github-pr-merge.gates.merge-state
  it('refuses a PR that conflicts with its base', () => {
    expect(code({ mergeable: 'CONFLICTING' })).toBe('PullRequestNotMergeable');
  });

  // @req FR:playbook-actions-git/github-pr-merge.gates.checks.local
  it('refuses a PR without a local CI pass comment in local mode, and says what to post', () => {
    const local = { checkSource: 'local' as const, checks: [{ name: 'Local CI', state: 'pending' as const }], checksPassed: false };
    expect(code(local)).toBe('PullRequestChecksNotPassing');
    expect(mergeRefusal(snap(local))?.message).toBe('No local CI pass for head abc1234. Post a comment that starts with "🤖 [AI] local CI passed" and names the head SHA.');
    expect(code({ checkSource: 'local', checks: [{ name: 'Local CI', state: 'pass' }], checksPassed: true })).toBeUndefined();
  });

  // @req FR:playbook-actions-git/github-pr-merge.gates.checks.local
  it('says what comment to post in remote-local mode when CI reported nothing, and lets real checks decide otherwise', () => {
    const fallback = { checkSource: 'remote-local' as const, checks: [{ name: 'Local CI', state: 'pending' as const }], checksPassed: false };
    expect(mergeRefusal(snap(fallback))?.message).toMatch(/^No local CI pass for head abc1234/);
    const running = { checkSource: 'remote-local' as const, checks: [{ name: 'build', state: 'pending' as const }], checksPassed: false };
    expect(mergeRefusal(snap(running))?.message).toBe("Some checks haven't passed: build (running).");
  });

  // @req FR:playbook-actions-git/github-pr-merge.head-sha
  it('refuses when the head is not the one the caller expects', () => {
    expect(code({}, 'def5678')).toBe('PullRequestHeadChanged');
    expect(code({}, 'abc1234')).toBeUndefined();
  });
});

describe('mergeBody', () => {
  // @req FR:playbook-actions-git/github-pr-merge.trailers
  // @req FR:playbook-actions-git/github-pr-merge.trailers.authors
  // @req FR:playbook-actions-git/github-pr-merge.trailers.catalyst
  // @req FR:playbook-actions-git/github-pr-merge.trailers.extra
  // @req FR:playbook-actions-git/github-pr-merge.trailers.unique
  it('lists only trailers: one co-author per person, then Catalyst, then the given trailers', () => {
    const body = mergeBody(
      [
        { messageHeadline: 'feat: A', messageBody: 'why\n\nCo-authored-by: Bot <bot@x.com>', authors: [{ name: 'Me', email: 'me@x.com' }] },
        { messageHeadline: 'fix: B', authors: [{ name: 'Me', email: 'ME@x.com' }, { name: 'Pal', email: 'pal@x.com' }] },
      ],
      ['Co-authored-by: Catalyst AI <catalyst-noreply@xerilium.com>', 'Co-authored-by: Bot <bot@x.com>', 'Reviewed-by: Rev <rev@x.com>'],
    );

    expect(body).toBe(
      'Co-authored-by: Me <me@x.com>\nCo-authored-by: Bot <bot@x.com>\nCo-authored-by: Pal <pal@x.com>\nCo-authored-by: Catalyst AI <catalyst-noreply@xerilium.com>\nReviewed-by: Rev <rev@x.com>',
    );
  });
});

describe('GitHubPRMergeAction', () => {
  // @req FR:playbook-actions-git/github-pr-merge.@action
  it('is the github-pr-merge action, taking the PR number first', () => {
    expect(GitHubPRMergeAction.actionType).toBe('github-pr-merge');
    expect(GitHubPRMergeAction.primaryProperty).toBe('pr');
  });

  // @req FR:playbook-actions-git/github-pr-merge.input
  // @req FR:playbook-actions-git/github-pr-merge.head-sha
  // @req FR:playbook-actions-git/github-pr-merge.no-bypass
  // @req FR:playbook-actions-git/github-pr-merge.no-shell
  it('reads the PR itself and squash-merges the head it read, never with --admin', async () => {
    github({ view: { ...view, statusCheckRollup: [{ name: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }] } });

    const result = await new GitHubPRMergeAction().execute({ pr: 5, repository: 'o/r' });

    expect(result.value).toEqual({ merged: true });
    // No --delete-branch: the repository's setting decides
    // @req FR:playbook-actions-git/github-pr-merge.delete-branch
    expect(calls().filter((c) => c.startsWith('pr merge'))).toEqual([
      'pr merge 5 -R o/r --squash --match-head-commit abc1234 --body Co-authored-by: Me <me@x.com>\nCo-authored-by: Catalyst AI <catalyst-noreply@xerilium.com>',
    ]);
    expect(calls().join()).not.toContain('--admin');
  });

  // @req FR:playbook-actions-git/github-pr-merge.trailers.catalyst
  // @req FR:playbook-actions-git/github-pr-merge.trailers.extra
  it('credits Catalyst and adds the given trailers to the squash commit', async () => {
    github({ view: { ...view, statusCheckRollup: [] } });

    await new GitHubPRMergeAction().execute({ pr: 5, repository: 'o/r', trailers: ['Co-authored-by: Pal <pal@x.com>'] });

    const merge = gh.mock.calls.map((c) => c[1] as string[]).find((a) => a[1] === 'merge')!;
    expect(merge.slice(merge.indexOf('--body'), merge.indexOf('--body') + 2)).toEqual([
      '--body', 'Co-authored-by: Me <me@x.com>\nCo-authored-by: Catalyst AI <catalyst-noreply@xerilium.com>\nCo-authored-by: Pal <pal@x.com>',
    ]);
  });

  // @req FR:playbook-actions-git/github-pr-merge.input
  // @req FR:playbook-actions-git/github-pr-merge.delete-branch
  it('merges with another method and deletes the branch on request', async () => {
    github({ view: { ...view, statusCheckRollup: [] } });

    await new GitHubPRMergeAction().execute({ pr: 5, repository: 'o/r', method: 'rebase', deleteBranch: true });

    expect(calls().filter((c) => c.startsWith('pr merge'))).toEqual([
      'pr merge 5 -R o/r --rebase --match-head-commit abc1234 --delete-branch',
    ]);
  });

  // @req FR:playbook-actions-git/github-pr-merge.gates
  // @req FR:playbook-actions-git/github-pr-merge.output
  // @req FR:playbook-actions-git/$pr-merge-result
  it('refuses with a code and a message, and does not call merge, when a rule is unmet', async () => {
    github();

    const result = await new GitHubPRMergeAction().execute({ pr: 5, repository: 'o/r' });

    expect(result.code).toBe('Success');
    expect(result.value).toMatchObject({ merged: false, code: 'PullRequestChecksNotPassing', message: expect.stringContaining('lint') });
    expect(result.message).toMatch(/\(Code: PullRequestChecksNotPassing\)$/);
    expect(calls().some((c) => c.startsWith('pr merge'))).toBe(false);
  });

  // @req FR:playbook-actions-git/github-pr-merge.head-sha
  it('refuses when the PR head is not the expected sha', async () => {
    github({ view: { ...view, statusCheckRollup: [] } });

    const result = await new GitHubPRMergeAction().execute({ pr: 5, repository: 'o/r', sha: 'def5678' });

    expect(result.value).toMatchObject({ merged: false, code: 'PullRequestHeadChanged' });
  });

  // @req FR:playbook-actions-git/github-pr-merge.refused
  it('returns a merge GitHub rejects with its reason instead of throwing', async () => {
    github({
      view: { ...view, statusCheckRollup: [] },
      merge: () => { throw new Error('Command failed: gh pr merge 5\nHead branch was modified'); },
    });

    const result = await new GitHubPRMergeAction().execute({ pr: 5, repository: 'o/r' });

    expect(result.code).toBe('Success');
    expect(result.value).toMatchObject({ merged: false, code: 'PullRequestMergeFailed', message: expect.stringContaining('modified') });
    expect((result.value as any).message).not.toContain('Command failed');
  });

  // @req FR:playbook-actions-git/common.validation
  it.each([
    [{ pr: 5, sha: 'nope' }],
    [{ pr: 5, method: 'fast-forward' }],
    [{ pr: 5, trailers: 'Co-authored-by: X <x@x.com>' }],
    [{ pr: 0 }],
  ])('rejects bad config %j', async (config) => {
    expect((await new GitHubPRMergeAction().execute(config as any)).code).toBe('GitHubPRMergeConfigInvalid');
  });
});

describe('merge policy additions', () => {
  // @req FR:playbook-actions-git/github-pr-get.output
  it('reports code owners configured only when a CODEOWNERS rule names an owner', async () => {
    const { hasOwnerRules } = await import('@playbooks/actions/git/pr-get-action');
    expect(hasOwnerRules('* @a')).toBe(true);
    expect(hasOwnerRules('# only a comment\n\n')).toBe(false);
    expect(hasOwnerRules('lonely-pattern')).toBe(false);
    expect(hasOwnerRules('')).toBe(false);
  });

  // @req FR:playbook-actions-git/github-pr-merge.input
  it('skips the code-owner rule only when the caller says the waiver applied', () => {
    const snap = { number: 5, state: 'OPEN', isDraft: false, headSha: 'abc1234', checks: [], codeOwners: ['x'], pendingCodeOwners: ['x'], codeOwnerApproved: false, changesRequested: false, threadsUnresolved: 0, openComments: [], mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' } as unknown as PRSnapshot;
    expect(mergeRefusal(snap)?.code).toBe('PullRequestNotCodeOwnerApproved');
    expect(mergeRefusal(snap, undefined, true)).toBeUndefined();
  });
});

describe('github-pr-gates waiver', () => {
  // @req FR:playbook-actions-git/github-pr-gates.waiver.output
  // @req FR:playbook-actions-git/github-pr-gates.code-owners
  it('passes an inactive PR without code-owner approval, and says the waiver applied', async () => {
    const { GitHubPRGatesAction } = await import('@playbooks/actions/git/pr-gates-action');
    github({ codeowners: '* @owner' });
    const base = gh.getMockImplementation()!;
    gh.mockImplementation(((file: string, args: string[]) => {
      const a = args.join(' ');
      if (a.includes('isCrossRepository')) { return JSON.stringify({ createdAt: '2020-01-01T00:00:00Z' }); }
      if (a.includes('contents/.xe/config/catalyst.json')) { return JSON.stringify({ 'pull-requests': { merge: { 'approval-waiver-days': { 'o/*': 7 } } } }); }
      if (a.startsWith('pr checks')) { return '[]'; }
      // The shared mock answers for o/r only
      return (base as any)(file, args.map((x) => x.replace('x/r', 'o/r')));
    }) as any);
    const run = (repository: string) => new GitHubPRGatesAction().execute({ pr: 5, repository, tests: true });
    expect((await run('o/r')).value).toEqual({ pass: true, waived: true });
    expect((await run('x/r')).value).toMatchObject({ pass: false, gate: 'code-owners', waived: false });
  });

  // @req FR:playbook-actions-git/github-pr-gates.input.snapshot
  it('uses the snapshot it is given instead of reading the PR again', async () => {
    const { GitHubPRGatesAction } = await import('@playbooks/actions/git/pr-gates-action');
    github({ codeowners: '* @owner' });
    const snapshot = (await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value as PRSnapshot;
    gh.mockClear();
    const result = await new GitHubPRGatesAction().execute({ pr: 5, repository: 'o/r', snapshot });
    expect(result.value).toMatchObject({ pass: false });
    expect(calls().some((c) => c.startsWith('pr view 5') && c.includes('latestReviews'))).toBe(false);
    expect((await new GitHubPRGatesAction().execute({ pr: 6, repository: 'o/r', snapshot })).code).toBe('GitHubPRGatesConfigInvalid');
  });
});

describe('local CI mode', () => {
  const rollup = { ...view, headRefOid: '4f12ddea9f345618bd0afd102f05d374a8abc4b0' };
  const quiet = { ...rollup, statusCheckRollup: [] };
  const me = { login: 'me', type: 'User' };
  const pass = (body: string, at: string, user = me) => ({ user, body, created_at: at, html_url: 'https://x/c1' });
  const read = async () => (await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value as PRSnapshot;

  // @req FR:playbook-actions-git/github-pr-get.local-ci
  // @req FR:playbook-actions-git/github-pr-get.local-ci.blocking
  // @req FR:playbook-actions-git/github-pr-get.local-ci.no-fail
  // @req FR:playbook-actions-git/github-pr-get.local-ci.output
  // @req FR:config-settings/$config-merge
  // @req FR:playbook-actions-git/github-pr-get.remote-local.fallback
  it('holds the PR until a local CI pass comment exists when CI reports nothing', async () => {
    github({ view: quiet, config: null });
    const snap = await read();
    expect(snap).toMatchObject({
      checkSource: 'remote-local', localCiUrl: '', checksPassed: false, checksFailed: false, skippedChecks: [],
      checks: [{ name: 'Local CI', state: 'pending' }],
    });
    expect(snap.checksBlocking).toEqual(['Local CI (no "🤖 [AI] local CI passed" comment for 4f12dde)']);
  });

  // @req FR:playbook-actions-git/github-pr-get.remote-local
  // @req FR:playbook-actions-git/github-pr-get.remote-local.no-override
  it('lets real GitHub checks decide, and never lets a local pass comment override them', async () => {
    const comment = { comments: [pass('🤖 [AI] local CI passed', '2026-11-26T07:00:00Z')] };
    github({ view: rollup, config: null, headAt: '2026-11-26T06:51:51Z', said: comment });
    const snap = await read();
    expect(snap).toMatchObject({ checkSource: 'remote-local', localCiUrl: '', checksPassed: false });
    expect(snap.checks.map((c) => c.name)).toEqual(['ci', 'lint', 'legacy']);
    expect(snap.checksBlocking).toEqual(['lint (running)']);

    const cancelled = { ...rollup, statusCheckRollup: [{ name: 'ci', workflowName: 'CI', status: 'COMPLETED', conclusion: 'CANCELLED' }] };
    github({ view: cancelled, config: null, headAt: '2026-11-26T06:51:51Z', said: comment });
    expect((await read()).checksPassed).toBe(false);
  });

  // @req FR:playbook-actions-git/github-pr-get.local-ci
  it('ignores every GitHub check in local mode, and holds the PR until a local CI pass comment exists', async () => {
    github({ view: rollup, config: LOCAL });
    const snap = await read();
    expect(snap).toMatchObject({ checkSource: 'local', checksPassed: false, checks: [{ name: 'Local CI', state: 'pending' }] });
    expect(calls().some((c) => c.includes('actions/runs') || c.includes('actions/workflows'))).toBe(false);
  });

  // @req FR:playbook-actions-git/github-pr-get.local-ci.fresh
  it('passes checks on a pass comment posted after the head commit, or naming the head SHA, when CI reports nothing', async () => {
    github({ view: quiet, config: null, headAt: '2026-11-26T06:51:51Z', said: { comments: [pass('🤖 [AI] local CI passed', '2026-11-26T07:00:00Z')] } });
    expect(await read()).toMatchObject({ checksPassed: true, checksBlocking: [], localCiUrl: 'https://x/c1', checks: [{ name: 'Local CI', state: 'pass' }] });
    expect(calls()).toContain('api repos/o/r/commits/4f12ddea9f345618bd0afd102f05d374a8abc4b0 --jq .commit.committer.date');

    github({ view: quiet, config: null, headAt: '2026-11-26T06:51:51Z', said: { comments: [pass('🤖 [AI] local CI passed', '2026-11-26T06:00:00Z')] } });
    expect((await read()).checksPassed).toBe(false);

    github({ view: quiet, config: null, said: { reviews: [{ ...pass('🤖 [AI] local CI passed on 4f12ddea', '2026-11-26T06:00:00Z'), state: 'COMMENTED', submitted_at: '2026-11-26T06:00:00Z' }] } });
    expect((await read()).checksPassed).toBe(true);
  });

  // @req FR:playbook-actions-git/github-pr-get.local-ci.author
  it("ignores a pass comment from anyone but the author or the signed-in user", async () => {
    github({ view: quiet, config: null, headAt: '2026-11-26T06:51:51Z', said: { comments: [pass('🤖 [AI] local CI passed', '2026-11-26T07:00:00Z', { login: 'other', type: 'User' })] } });
    expect((await read()).checksPassed).toBe(false);
  });

  // @req FR:playbook-actions-git/github-pr-get.local-ci
  it("gates on GitHub checks again when checks is remote", async () => {
    github({ view: rollup });
    expect(await read()).toMatchObject({ checkSource: 'remote', checksPassed: false, checks: [{ name: 'ci', state: 'pass' }, { name: 'lint', state: 'pending' }, { name: 'legacy', state: 'pass' }] });
  });

  // @req FR:playbook-actions-git/github-pr-gates.required-checks.local
  it('skips the required-checks gate in local mode, and applies it in remote-local mode', async () => {
    const { GitHubPRGatesAction } = await import('@playbooks/actions/git/pr-gates-action');
    github({ view: rollup, config: LOCAL });
    const base = gh.getMockImplementation()!;
    gh.mockImplementation(((file: string, args: string[]) => {
      if (args.join(' ').startsWith('pr checks')) { return JSON.stringify([{ name: 'ci', bucket: 'fail' }]); }
      return (base as any)(file, args);
    }) as any);
    expect((await new GitHubPRGatesAction().execute({ pr: 5, repository: 'o/r' })).value).toMatchObject({ pass: false, gate: 'verified' });
    expect(calls().some((c) => c.startsWith('pr checks'))).toBe(false);

    github({ view: rollup, config: null });
    const remote = gh.getMockImplementation()!;
    gh.mockImplementation(((file: string, args: string[]) => {
      if (args.join(' ').startsWith('pr checks')) { return JSON.stringify([{ name: 'ci', bucket: 'fail' }]); }
      return (remote as any)(file, args);
    }) as any);
    expect((await new GitHubPRGatesAction().execute({ pr: 5, repository: 'o/r' })).value).toMatchObject({ pass: false, gate: 'required-checks' });
  });
});

describe('loop review', () => {
  const head = { ...view, reviewDecision: '', headRefOid: '4f12ddea9f345618bd0afd102f05d374a8abc4b0' };
  const me = { login: 'me', type: 'User' };
  const LOOP = JSON.stringify({ pullRequests: { merge: { checks: 'remote', requireLoop: 'missing-codeowners' } } });
  const ALWAYS = JSON.stringify({ pullRequests: { merge: { checks: 'remote', requireLoop: 'always' } } });
  const pass = (body: string, at: string, user = me) => ({ user, body, created_at: at, html_url: 'https://x/loop' });
  const read = async () => (await new GitHubPRGetAction().execute({ pr: 5, repository: 'o/r' })).value as PRSnapshot;

  // @req FR:playbook-actions-git/github-pr-get.loop-review
  // @req FR:playbook-actions-git/github-pr-get.@json
  // @req FR:config-settings/$config-merge
  it('requires a clean pr-loop for missing-codeowners only when there are no code owners and no review is needed', async () => {
    github({ view: head, config: LOOP });
    expect((await read()).loopReview).toBe(true);

    github({ view: head });
    expect((await read()).loopReview).toBe(false);

    github({ view: head, config: LOOP, codeowners: '* @owner' });
    expect((await read()).loopReview).toBe(false);

    github({ view: { ...head, reviewDecision: 'REVIEW_REQUIRED' }, config: LOOP });
    expect((await read()).loopReview).toBe(false);
  });

  // @req FR:playbook-actions-git/github-pr-get.loop-review
  // @req FR:config-settings/$config-merge
  it('requires a clean pr-loop on every PR when requireLoop is always, and never when it is never or unknown', async () => {
    github({ view: head, config: ALWAYS, codeowners: '* @owner' });
    expect((await read()).loopReview).toBe(true);

    github({ view: { ...head, reviewDecision: 'REVIEW_REQUIRED' }, config: ALWAYS });
    expect((await read()).loopReview).toBe(true);

    for (const loop of ['never', true, 'sometimes']) {
      github({ view: head, config: JSON.stringify({ pullRequests: { merge: { checks: 'remote', requireLoop: loop } } }) });
      expect((await read()).loopReview).toBe(false);
    }
  });

  // @req FR:playbook-actions-git/github-pr-get.loop-review.pass
  it('reports the latest pr-loop pass comment for the head commit', async () => {
    github({ view: head, config: LOOP, said: { comments: [pass('🤖 [AI] pr-loop passed on 4f12ddea9f345618bd0afd102f05d374a8abc4b0', '2026-11-26T06:00:00Z')] } });
    expect((await read()).loopPassUrl).toBe('https://x/loop');

    github({ view: head, config: LOOP, said: { comments: [pass('🤖 [AI] pr-loop passed on 1111111', '2026-11-26T06:00:00Z')] } });
    expect((await read()).loopPassUrl).toBe('');

    github({ view: head, config: LOOP, said: { comments: [pass('🤖 [AI] pr-loop passed on 4f12ddea', '2026-11-26T06:00:00Z', { login: 'other', type: 'User' })] } });
    expect((await read()).loopPassUrl).toBe('');

    github({ view: head, config: LOOP, said: { comments: [pass('🤖 [AI] local CI passed on 4f12ddea', '2026-11-26T06:00:00Z')] } });
    expect((await read()).loopPassUrl).toBe('');
  });
});
