import { execFileSync } from 'child_process';
import { GitHubPREditAction } from '@playbooks/actions/git/pr-edit-action';

jest.mock('child_process', () => ({ execSync: jest.fn(), execFileSync: jest.fn() }));
const gh = execFileSync as jest.MockedFunction<typeof execFileSync>;

describe('a PR a bot wrote', () => {
  // @req FR:playbook-actions-git/github-pr-edit.assignees.bot
  it('gets no bot assignee', async () => {
    gh.mockImplementation(((_: string, args: string[]) => (args.includes('view') ? JSON.stringify({ labels: [], assignees: [] }) : '')) as never);
    await new GitHubPREditAction().execute({ pr: 4, repository: 'o/r', addLabels: ['x'], assignees: ['app/dependabot', 'renovate[bot]', 'octo'] });
    const edit = gh.mock.calls.map((c) => c[1] as string[]).find((a) => a.includes('edit'))!;
    expect(edit.join(' ')).toContain('--add-assignee octo');
    expect(edit.join(' ')).not.toMatch(/dependabot|renovate/);
  });
});
