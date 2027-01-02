/**
 * Git & GitHub Playbook Actions
 *
 * This module provides playbook actions for local git state management
 * (gitignore-edit) and remote GitHub operations (issues, pull requests,
 * repositories, labels).
 *
 * @module playbooks/actions/git
 */

// @req FR:playbook-actions-git/issues.create
// @req FR:playbook-actions-git/issues.comment
// @req FR:playbook-actions-git/pull-requests.create
// @req FR:playbook-actions-git/pull-requests.comment
// @req FR:playbook-actions-git/github-pr-local-ci.@action
// @req FR:playbook-actions-git/repository.info
// @req FR:playbook-actions-git/gitignore-edit.@action
// @req FR:playbook-actions-git/labels.list
// @req FR:playbook-actions-git/labels.create
// @req FR:playbook-actions-git/labels.edit
// @req FR:playbook-actions-git/labels.delete

/**
 * Action Classes
 */
export { GitHubIssueCreateAction } from './issue-create-action.js';
export { GitHubIssueCommentAction } from './issue-comment-action.js';
export { GitHubPRCreateAction } from './pr-create-action.js';
export { GitHubPRCommentAction } from './pr-comment-action.js';
export { GitHubRepoAction } from './repo-action.js';
export { GitignoreEditAction } from './gitignore-edit-action.js';
export { GitHubLabelListAction } from './label-list-action.js';
export { GitHubLabelCreateAction } from './label-create-action.js';
export { GitHubLabelEditAction } from './label-edit-action.js';
export { GitHubLabelDeleteAction } from './label-delete-action.js';
export { GitHubLabelMergeAction } from './label-merge-action.js';
export { GitHubPRGetAction } from './pr-get-action.js';
export { GitHubPREditAction } from './pr-edit-action.js';
export { GitHubPRMergeAction } from './pr-merge-action.js';
export { GitHubPRLocalCIAction } from './pr-local-ci-action.js';
export { GitHubPRGatesAction } from './pr-gates-action.js';
export { GitHubPRListAction } from './pr-list-action.js';
export { GitHubCheckRunAction } from './check-run-action.js';

/**
 * Configuration Interfaces
 */
export type {
  GitHubIssueCreateConfig,
  GitHubIssueCommentConfig,
  GitHubPRCreateConfig,
  GitHubPRCommentConfig,
  GitHubRepoConfig,
  GitignoreEditConfig,
  GitHubLabelListConfig,
  GitHubLabelCreateConfig,
  GitHubLabelEditConfig,
  GitHubLabelDeleteConfig,
  GitHubLabelMergeConfig,
  GitHubPRGetConfig,
  GitHubPREditConfig,
  GitHubPRMergeConfig,
  GitHubPRLocalCIConfig,
  GitHubPRGatesConfig,
  GitHubPRListConfig,
  GitHubCheckRunConfig,
  PRListItem,
  PRSnapshot,
  PRMergeResult,
  PRLocalCIResult,
  PRGatesResult,
} from './types.js';

/**
 * Result Interfaces
 */
export type {
  GitHubIssueResult,
  GitHubPRResult,
  GitHubRepoResult,
  GitignoreEditResult,
  GitHubLabelResult,
  GitHubLabelMergeResult,
} from './types.js';

/**
 * Data Type Interfaces
 */
export type {
  IssueData,
  PRData,
  CommentData,
  RepoData,
  LabelData,
} from './types.js';

/**
 * Error Classes
 */
export {
  GitHubError,
  GitHubAuthError,
  GitHubNotFoundError,
  GitHubPermissionError,
  GitHubRateLimitError,
  GitHubNetworkError,
} from './errors.js';

/**
 * Base Class (for extensibility)
 */
export { GitHubActionBase } from './base.js';
