// @req FR:playbook-actions-git/pull-requests.comment
// @req FR:playbook-actions-git/common.validation
// @req FR:playbook-actions-git/common.result-structure
// @req FR:playbook-actions-git/errors.graceful-failure

import { GitHubPRCommentAction } from '@playbooks/actions/git/pr-comment-action.js';
import type { GitHubPRCommentConfig } from '@playbooks/actions/git/types.js';
import { execSync } from 'child_process';
import type { MockedFunction } from 'vitest';

vi.mock('child_process', () => ({
  execSync: vi.fn(),
}));

describe('GitHubPRCommentAction', () => {
  let action: GitHubPRCommentAction;
  const mockExecSync = execSync as MockedFunction<typeof execSync>;

  beforeEach(() => {
    action = new GitHubPRCommentAction();
    mockExecSync.mockClear();
  });

  describe('Success paths', () => {
    it('should add comment with all parameters', async () => {
      // gh pr comment returns URL, then gh api returns JSON
      mockExecSync.mockImplementation((command: string) => {
        if ((command as string).includes('gh pr comment')) {
          return 'https://github.com/owner/repo/pull/123#issuecomment-999\n' as any;
        }
        // gh api repos/owner/repo/issues/comments/999
        return JSON.stringify({
          id: 999,
          html_url: 'https://github.com/owner/repo/pull/123#issuecomment-999',
          body: 'This is a comment on the PR',
          created_at: '2024-01-01T00:00:00Z',
        }) as any;
      });

      const config: GitHubPRCommentConfig = {
        pr: 123,
        body: 'This is a comment on the PR',
        repository: 'owner/repo',
      };

      const result = await action.execute(config);

      expect(result.code).toBe('Success');
      expect(result.message).toBe('Added comment to PR #123');
      expect(result.value).toEqual({
        id: 999,
        url: 'https://github.com/owner/repo/pull/123#issuecomment-999',
      });
      expect(result.error).toBeUndefined();
    });

    it('should add comment with minimal parameters (pr, body)', async () => {
      mockExecSync.mockImplementation((command: string) => {
        if (command.includes('gh repo view')) {
          return JSON.stringify({ nameWithOwner: 'owner/repo' }) as any;
        }
        if (command.includes('gh pr comment')) {
          return 'https://github.com/owner/repo/pull/456#issuecomment-777\n' as any;
        }
        // gh api repos/owner/repo/issues/comments/777
        return JSON.stringify({
          id: 777,
          html_url: 'https://github.com/owner/repo/pull/456#issuecomment-777',
          body: 'Minimal comment',
          created_at: '2024-01-01T00:00:00Z',
        }) as any;
      });

      const config: GitHubPRCommentConfig = {
        pr: 456,
        body: 'Minimal comment',
      };

      const result = await action.execute(config);

      expect(result.code).toBe('Success');
      expect(result.message).toBe('Added comment to PR #456');
      expect((result.value as any)?.id).toBe(777);
    });
  });

  describe('Validation', () => {
    it('should return error for missing PR', async () => {
      const config: any = {
        body: 'Comment without PR number',
      };

      const result = await action.execute(config);

      expect(result.code).toBe('GitHubPRCommentConfigInvalid');
      expect(result.error?.message).toContain('PR');
    });

    it('should return error for invalid PR (zero)', async () => {
      const config: GitHubPRCommentConfig = {
        pr: 0,
        body: 'Test',
      };

      const result = await action.execute(config);

      expect(result.code).toBe('GitHubPRCommentConfigInvalid');
      expect(result.error?.message).toContain('PR');
    });

    it('should return error for missing body', async () => {
      const config: any = {
        pr: 123,
      };

      const result = await action.execute(config);

      expect(result.code).toBe('GitHubPRCommentConfigInvalid');
      expect(result.error?.message).toContain('body');
    });

    it('should return error for empty body', async () => {
      const config: GitHubPRCommentConfig = {
        pr: 123,
        body: '   ',
      };

      const result = await action.execute(config);

      expect(result.code).toBe('GitHubPRCommentConfigInvalid');
      expect(result.error?.message).toContain('body');
    });
  });

  describe('Error handling', () => {
    it('should handle authentication error', async () => {
      mockExecSync.mockImplementation(() => {
        throw new Error('gh: Not logged in');
      });

      const result = await action.execute({ pr: 123, body: 'Test' });

      expect(result.code).toBe('GitHubPRCommentAuthenticationFailed');
      expect(result.error?.message).toContain('authentication');
      expect(result.error?.guidance).toContain('gh auth login');
    });

    it('should handle not found error', async () => {
      mockExecSync.mockImplementation(() => {
        throw new Error('could not resolve to a PullRequest');
      });

      const result = await action.execute({ pr: 999, body: 'Test', repository: 'invalid/repo' });

      expect(result.code).toBe('GitHubPRCommentNotFound');
      expect(result.error?.message).toContain('not found');
    });

    it('should handle permission error', async () => {
      mockExecSync.mockImplementation(() => {
        throw new Error('Resource not accessible by personal access token');
      });

      const result = await action.execute({ pr: 123, body: 'Test' });

      expect(result.code).toBe('GitHubPRCommentPermissionDenied');
      expect(result.error?.message).toContain('permission');
    });

    it('should handle rate limit error', async () => {
      mockExecSync.mockImplementation(() => {
        throw new Error('API rate limit exceeded');
      });

      const result = await action.execute({ pr: 123, body: 'Test' });

      expect(result.code).toBe('GitHubPRCommentRateLimitExceeded');
      expect(result.error?.message).toContain('rate limit');
    });

    it('should handle network error', async () => {
      mockExecSync.mockImplementation(() => {
        const error: any = new Error('Command failed');
        error.code = 'ETIMEDOUT';
        throw error;
      });

      const result = await action.execute({ pr: 123, body: 'Test' });

      expect(result.code).toBe('GitHubPRCommentNetworkError');
      expect(result.error?.message).toContain('timed out');
    });
  });

  describe('Primary property', () => {
    it('should have pr as primary property', () => {
      expect(GitHubPRCommentAction.primaryProperty).toBe('pr');
    });
  });
});
