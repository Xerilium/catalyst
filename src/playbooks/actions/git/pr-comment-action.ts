/**
 * GitHub pull request comment action
 * @module playbooks/actions/git/pr-comment-action
 */

// @req FR:playbook-actions-git/pull-requests.comment
// @req FR:playbook-actions-git/common.validation
// @req FR:playbook-actions-git/common.result-structure

import { GitHubActionBase } from './base';
import type { GitHubPRCommentConfig, CommentData } from './types';
import { CatalystError } from '@core/errors';
import { withCommentMarker } from './comment-marker';

/**
 * Result type for PR comment action (simplified to id and url)
 */
interface PRCommentResult {
  id: number;
  url: string;
}

/**
 * Action to add a comment to an existing GitHub pull request
 */
export class GitHubPRCommentAction extends GitHubActionBase<GitHubPRCommentConfig, CommentData> {
  static readonly actionType = 'github-pr-comment';

  static readonly primaryProperty = 'pr';

  protected validateConfig(config: GitHubPRCommentConfig): void {
    if (!config.pr || typeof config.pr !== 'number' || config.pr <= 0) {
      throw new CatalystError(
        'PR number is required and must be a positive integer',
        'GitHubPRCommentConfigInvalid',
        'Provide a valid pull request number',
      );
    }

    if (!config.body || config.body.trim() === '') {
      throw new CatalystError(
        'Comment body is required and cannot be empty',
        'GitHubPRCommentConfigInvalid',
        'Provide a non-empty comment body',
      );
    }
  }

  protected async executeGitHubOperation(
    config: GitHubPRCommentConfig,
  ): Promise<CommentData> {
    const repoFlag = await this.getRepoFlag(config.repository);
    // @req FR:pull-request-workflow/marker.single-source.actions
    const body = config.kind ? withCommentMarker(config.body, { kind: config.kind, severity: config.severity, by: config.aiPlatform }) : config.body;
    const command = `gh pr comment ${config.pr} ${repoFlag} --body ${this.escapeShellArg(body)}`;

    // gh pr comment outputs only the comment URL; use gh api to get structured data
    const commentUrl = this.executeCommand(command);
    const { commentId, repoOwner, repoName } = this.extractCommentIdFromUrl(commentUrl);
    const apiCommand = `gh api repos/${repoOwner}/${repoName}/issues/comments/${commentId}`;
    const output = this.executeCommand(apiCommand);
    const rawData = this.parseJSON<any>(output);

    return {
      id: rawData.id,
      url: rawData.html_url || rawData.url,
      body: rawData.body,
      createdAt: rawData.created_at || rawData.createdAt,
    };
  }

  protected getSuccessMessage(_data: CommentData): string {
    return `Added comment to PR`;
  }

  protected formatResultValue(data: CommentData): PRCommentResult {
    return {
      id: data.id,
      url: data.url,
    };
  }

  // Override execute to provide better success message with PR number
  async execute(config: GitHubPRCommentConfig) {
    const result = await super.execute(config);
    if (result.code === 'Success') {
      result.message = `Added comment to PR #${config.pr}`;
    }
    return result;
  }
}
