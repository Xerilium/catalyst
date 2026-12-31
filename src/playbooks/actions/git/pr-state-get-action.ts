/**
 * Read the PR state comment
 * @module playbooks/actions/git/pr-state-get-action
 */

import { GitHubActionBase } from './base';
import type { GitHubPRStateGetConfig } from './types';
import { PRStateStore } from './pr-state-store';
import { emptyState } from '../../../pr-state/format';
import type { PrState } from '../../../pr-state/format';
import { CatalystError } from '@core/errors';

/** State plus the comment it came from, when one exists */
export interface PRStateReadResult {
  state: PrState;
  id?: number;
  url?: string;
}

/** Check a PR number; shared by the get and set actions */
export function validatePR(pr: unknown): void {
  if (!pr || typeof pr !== 'number' || !Number.isInteger(pr) || pr <= 0) {
    throw new CatalystError(
      'PR number is required and must be a positive integer',
      'GitHubPRStateConfigInvalid',
      'Provide a valid pull request number',
    );
  }
}

/**
 * Action to read a pull request's state comment
 */
export class GitHubPRStateGetAction extends GitHubActionBase<GitHubPRStateGetConfig, PRStateReadResult> {
  // @req FR:playbook-actions-git/github-pr-state-get.@action
  static readonly actionType = 'github-pr-state-get';

  static readonly primaryProperty = 'pr';

  // @req FR:playbook-actions-git/common.validation
  protected validateConfig(config: GitHubPRStateGetConfig): void {
    validatePR(config.pr);
  }

  // @req FR:playbook-actions-git/github-pr-state-get.find
  // @req FR:playbook-actions-git/github-pr-state-get.empty
  // @req FR:playbook-actions-git/github-pr-state-get.closed
  protected async executeGitHubOperation(config: GitHubPRStateGetConfig): Promise<PRStateReadResult> {
    const repository = config.repository || (await this.getCurrentRepository());
    const store = new PRStateStore((args, input) => this.executeGh(args, undefined, input), repository, config.pr);
    const comment = store.list()[0];
    const state = comment ? PRStateStore.stateOf(comment) : emptyState();
    if (store.closed()) {
      state.status = 'closed';
    }
    return comment ? { state, id: comment.id, url: comment.html_url } : { state };
  }

  protected getSuccessMessage(data: PRStateReadResult): string {
    return data.id ? `Read PR state rev ${data.state.rev}` : 'PR has no state comment';
  }

  /** Leave the state out of the trace log */
  // @req NFR:playbook-actions-git/pr-state.secrets
  protected describeResult(value: unknown): unknown {
    const { id, state } = value as PRStateReadResult;
    return { id, rev: state.rev, status: state.status };
  }

  // @req FR:playbook-actions-git/github-pr-state-get.output
  // @req FR:playbook-actions-git/common.result-structure
  protected formatResultValue(data: PRStateReadResult): PRStateReadResult {
    return data;
  }
}
