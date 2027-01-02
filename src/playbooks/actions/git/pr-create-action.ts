/**
 * GitHub pull request create action
 * @module playbooks/actions/git/pr-create-action
 */

// @req FR:playbook-actions-git/pull-requests.create
// @req FR:playbook-actions-git/common.validation
// @req FR:playbook-actions-git/common.result-structure

import { GitHubActionBase } from './base.js';
import type { GitHubPRCreateConfig, GitHubPRResult, PRData } from './types.js';
import { CatalystError } from '@core/errors.js';

/**
 * Action to create a new GitHub pull request
 */
export class GitHubPRCreateAction extends GitHubActionBase<GitHubPRCreateConfig, PRData> {
  static readonly actionType = 'github-pr-create';

  static readonly primaryProperty = 'title';

  protected validateConfig(config: GitHubPRCreateConfig): void {
    if (!config.title || config.title.trim() === '') {
      throw new CatalystError(
        'PR title is required and cannot be empty',
        'GitHubPRCreateConfigInvalid',
        'Provide a non-empty title for the pull request',
      );
    }

    if (!config.head || config.head.trim() === '') {
      throw new CatalystError(
        'Head branch is required and cannot be empty',
        'GitHubPRCreateConfigInvalid',
        'Provide the source branch name (head)',
      );
    }

    if (!config.base || config.base.trim() === '') {
      throw new CatalystError(
        'Base branch is required and cannot be empty',
        'GitHubPRCreateConfigInvalid',
        'Provide the target branch name (base)',
      );
    }
  }

  protected async executeGitHubOperation(
    config: GitHubPRCreateConfig,
  ): Promise<PRData> {
    const repoFlag = await this.getRepoFlag(config.repository);
    let command = `gh pr create ${repoFlag} --title ${this.escapeShellArg(config.title)} --head ${this.escapeShellArg(config.head)} --base ${this.escapeShellArg(config.base)}`;

    if (config.body) {
      command += ` --body ${this.escapeShellArg(config.body)}`;
    }
    if (config.draft) {
      command += ' --draft';
    }

    // gh pr create outputs only the PR URL; use gh pr view to get structured data
    const prUrl = this.executeCommand(command);
    const prNumber = this.extractNumberFromUrl(prUrl);
    const viewCommand = `gh pr view ${prNumber} ${repoFlag} --json number,url,title,body,state,headRefName,baseRefName,isDraft`;
    const output = this.executeCommand(viewCommand);
    const rawData = this.parseJSON<any>(output);

    return {
      number: rawData.number,
      url: rawData.url || rawData.html_url,
      title: rawData.title,
      body: rawData.body,
      state: (rawData.state as string).toLowerCase() as 'open' | 'closed' | 'merged',
      head: rawData.headRefName || rawData.head?.ref || config.head,
      base: rawData.baseRefName || rawData.base?.ref || config.base,
      draft: rawData.isDraft ?? rawData.draft,
    };
  }

  protected getSuccessMessage(data: PRData): string {
    return `Created PR #${data.number}: ${data.title}`;
  }

  protected formatResultValue(data: PRData): GitHubPRResult {
    return {
      number: data.number,
      url: data.url,
      title: data.title,
      state: data.state,
      head: data.head,
      base: data.base,
    };
  }
}
