/**
 * GitHub repository info action
 * @module playbooks/actions/git/repo-action
 */

// @req FR:playbook-actions-git/repository.info
// @req FR:playbook-actions-git/common.result-structure

import { GitHubActionBase } from './base.js';
import type { GitHubRepoConfig, GitHubRepoResult, RepoData } from './types.js';

/**
 * Action to get GitHub repository information
 */
export class GitHubRepoAction extends GitHubActionBase<GitHubRepoConfig, RepoData> {
  static readonly actionType = 'github-repo';

  static readonly primaryProperty = 'repository';

  protected validateConfig(_config: GitHubRepoConfig): void {
    // No required fields - repository is optional (defaults to current repository)
    // Validation passes automatically
  }

  protected async executeGitHubOperation(
    config: GitHubRepoConfig,
  ): Promise<RepoData> {
    // gh repo view takes repository as a positional argument, not -R flag
    const repo = config.repository || await this.getCurrentRepository();
    const command = `gh repo view ${this.escapeShellArg(repo)} --json name,owner,defaultBranchRef,visibility,url`;

    const output = this.executeCommand(command);
    const rawData = this.parseJSON<any>(output);

    const data: RepoData = {
      name: rawData.name,
      owner: rawData.owner?.login || rawData.owner,
      defaultBranch: rawData.defaultBranchRef?.name || rawData.defaultBranch || 'main',
      visibility: (rawData.visibility || 'public').toLowerCase(),
      url: rawData.url,
    };
    if (config.reviewRules === true) {
      data.requiredApprovals = this.requiredApprovals(repo, data.defaultBranch);
    }
    return data;
  }

  /**
   * The most approvals that a ruleset or branch protection requires on a branch;
   * null when a rule that could require approvals can't be read
   */
  // @req FR:playbook-actions-git/repository.info.review-rules
  // @req FR:playbook-actions-git/repository.info.review-rules.none
  // @req FR:playbook-actions-git/repository.info.review-rules.unread
  private requiredApprovals(repo: string, branch: string): number | null {
    const api = (path: string): unknown => this.parseJSON<unknown>(this.executeCommand(`gh api ${this.escapeShellArg(path)}`));
    const notFound = (error: unknown): boolean => {
      const e = error as { message?: string; cause?: { message?: string } };
      return /404|not found/i.test(`${e?.message ?? ''} ${e?.cause?.message ?? ''}`);
    };
    const count = (value: unknown): number => (typeof value === 'number' && value > 0 ? value : 0);
    const branchPath = `repos/${repo}/branches/${encodeURIComponent(branch)}`;
    try {
      const rules = api(`repos/${repo}/rules/branches/${encodeURIComponent(branch)}`);
      let most = 0;
      for (const rule of Array.isArray(rules) ? rules : []) {
        if (rule?.type === 'pull_request') {
          most = Math.max(most, count(rule.parameters?.required_approving_review_count));
        }
      }
      const info = api(branchPath) as { protected?: boolean } | null;
      if (info?.protected !== true) {
        return most;
      }
      try {
        const reviews = api(`${branchPath}/protection/required_pull_request_reviews`) as { required_approving_review_count?: unknown } | null;
        return Math.max(most, count(reviews?.required_approving_review_count));
      } catch (error) {
        // A protected branch with no review rule answers 404; any other failure leaves it unread
        return notFound(error) ? most : null;
      }
    } catch {
      return null;
    }
  }

  protected getSuccessMessage(data: RepoData): string {
    return `Retrieved info for ${data.owner}/${data.name}`;
  }

  protected formatResultValue(data: RepoData): GitHubRepoResult {
    return {
      name: data.name,
      owner: data.owner,
      defaultBranch: data.defaultBranch,
      visibility: data.visibility,
      url: data.url,
      ...(data.requiredApprovals !== undefined ? { requiredApprovals: data.requiredApprovals } : {}),
    };
  }
}
