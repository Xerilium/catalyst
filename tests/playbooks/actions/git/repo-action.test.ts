// @req FR:playbook-actions-git/repository.info
// @req FR:playbook-actions-git/common.result-structure
// @req FR:playbook-actions-git/errors.graceful-failure

import { GitHubRepoAction } from '@playbooks/actions/git/repo-action.js';
import type { GitHubRepoConfig } from '@playbooks/actions/git/types.js';
import { execSync } from 'child_process';
import type { MockedFunction } from 'vitest';

vi.mock('child_process', () => ({
  execSync: vi.fn(),
}));

describe('GitHubRepoAction', () => {
  let action: GitHubRepoAction;
  const mockExecSync = execSync as MockedFunction<typeof execSync>;

  beforeEach(() => {
    action = new GitHubRepoAction();
    mockExecSync.mockClear();
  });

  describe('Success paths', () => {
    it('should get repository info with explicit repository parameter', async () => {
      mockExecSync.mockImplementation(() => {
        return JSON.stringify({
          name: 'repo',
          owner: { login: 'owner' },
          defaultBranchRef: { name: 'main' },
          visibility: 'PUBLIC',
          url: 'https://github.com/owner/repo',
        }) as any;
      });

      const config: GitHubRepoConfig = {
        repository: 'owner/repo',
      };

      const result = await action.execute(config);

      expect(result.code).toBe('Success');
      expect(result.message).toBe('Retrieved info for owner/repo');
      expect(result.value).toEqual({
        name: 'repo',
        owner: 'owner',
        defaultBranch: 'main',
        visibility: 'public',
        url: 'https://github.com/owner/repo',
      });
      expect(result.error).toBeUndefined();
    });

    it('should get repository info with default repository (no config)', async () => {
      mockExecSync.mockImplementation((command: string) => {
        if (command.includes('gh repo view')) {
          return JSON.stringify({
            nameWithOwner: 'default/repo',
            name: 'repo',
            owner: { login: 'default' },
            defaultBranchRef: { name: 'main' },
            visibility: 'PRIVATE',
            url: 'https://github.com/default/repo',
          }) as any;
        }
        return '{}' as any;
      });

      const config: GitHubRepoConfig = {};

      const result = await action.execute(config);

      expect(result.code).toBe('Success');
      expect(result.message).toBe('Retrieved info for default/repo');
      expect((result.value as any)?.name).toBe('repo');
      expect((result.value as any)?.owner).toBe('default');
    });
  });

  describe('Error handling', () => {
    it('should handle authentication error', async () => {
      mockExecSync.mockImplementation(() => {
        throw new Error('gh: Not logged in');
      });

      const result = await action.execute({});

      expect(result.code).toBe('GitHubRepoAuthenticationFailed');
      expect(result.error?.message).toContain('authentication');
      expect(result.error?.guidance).toContain('gh auth login');
    });

    it('should handle not found error', async () => {
      mockExecSync.mockImplementation(() => {
        throw new Error('could not resolve to a Repository');
      });

      const result = await action.execute({ repository: 'invalid/repo' });

      expect(result.code).toBe('GitHubRepoNotFound');
      expect(result.error?.message).toContain('not found');
    });

    it('should handle permission error', async () => {
      mockExecSync.mockImplementation(() => {
        throw new Error('Resource not accessible by personal access token');
      });

      const result = await action.execute({ repository: 'private/repo' });

      expect(result.code).toBe('GitHubRepoPermissionDenied');
      expect(result.error?.message).toContain('permission');
    });

    it('should handle rate limit error', async () => {
      mockExecSync.mockImplementation(() => {
        throw new Error('API rate limit exceeded');
      });

      const result = await action.execute({});

      expect(result.code).toBe('GitHubRepoRateLimitExceeded');
      expect(result.error?.message).toContain('rate limit');
    });

    it('should handle network error', async () => {
      mockExecSync.mockImplementation(() => {
        const error: any = new Error('Command failed');
        error.code = 'ETIMEDOUT';
        throw error;
      });

      const result = await action.execute({});

      expect(result.code).toBe('GitHubRepoNetworkError');
      expect(result.error?.message).toContain('timed out');
    });
  });

  describe('Review rules', () => {
    const repo = JSON.stringify({ name: 'repo', owner: { login: 'owner' }, defaultBranchRef: { name: 'main' }, visibility: 'PUBLIC', url: 'u' });
    /** Answer gh: rules is the rules API answer, branch the branch API answer, protection the classic reviews answer or an error */
    const answer = (rules: object[], branch: object, protection: object | Error) => mockExecSync.mockImplementation(((command: string) => {
      if (command.includes('gh repo view')) { return repo; }
      if (command.includes('/rules/branches/')) { return JSON.stringify(rules); }
      if (command.includes('/protection/required_pull_request_reviews')) { if (protection instanceof Error) { throw protection; } return JSON.stringify(protection); }
      if (command.includes('/branches/main')) { return JSON.stringify(branch); }
      return '{}';
    }) as any);
    const approvals = async () => ((await action.execute({ repository: 'owner/repo', reviewRules: true })).value as any)?.requiredApprovals;

    // @req FR:playbook-actions-git/repository.info.review-rules
    it('reports the most approvals a ruleset or branch protection requires', async () => {
      answer([{ type: 'pull_request', parameters: { required_approving_review_count: 1 } }], { protected: true }, { required_approving_review_count: 2 });
      expect(await approvals()).toBe(2);
      answer([{ type: 'pull_request', parameters: { required_approving_review_count: 3 } }], { protected: false }, new Error('HTTP 404'));
      expect(await approvals()).toBe(3);
    });

    // @req FR:playbook-actions-git/repository.info.review-rules.none
    it('reports 0 with no protection and no pull request rule', async () => {
      answer([{ type: 'deletion' }], { protected: false }, new Error('HTTP 404'));
      expect(await approvals()).toBe(0);
    });

    // @req FR:playbook-actions-git/repository.info.review-rules.unread
    it('reports null when it cannot read the protection rule', async () => {
      answer([], { protected: true }, new Error('HTTP 403'));
      expect(await approvals()).toBeNull();
    });

    // @req FR:playbook-actions-git/repository.info
    it('reads no review rules unless asked', async () => {
      answer([], { protected: false }, new Error('HTTP 404'));
      const result = await action.execute({ repository: 'owner/repo' });
      expect(result.value).not.toHaveProperty('requiredApprovals');
      expect(mockExecSync).toHaveBeenCalledTimes(1);
    });
  });

  describe('Primary property', () => {
    it('should have repository as primary property', () => {
      expect(GitHubRepoAction.primaryProperty).toBe('repository');
    });
  });
});
