/**
 * Type definitions for GitHub resources and configurations
 * @module playbooks/actions/git/types
 */

// @req FR:playbook-actions-git/common.result-structure
// @req FR:playbook-actions-git/issues.create
// @req FR:playbook-actions-git/issues.comment
// @req FR:playbook-actions-git/pull-requests.create
// @req FR:playbook-actions-git/pull-requests.comment
// @req FR:playbook-actions-git/repository.info

/**
 * GitHub issue data
 */
export interface IssueData {
  /** Issue number */
  number: number;
  /** Issue URL */
  url: string;
  /** Issue title */
  title: string;
  /** Issue body (markdown) */
  body?: string;
  /** Issue state */
  state: 'open' | 'closed';
  /** Issue labels */
  labels?: string[];
  /** Issue assignees */
  assignees?: string[];
}

/**
 * GitHub pull request data
 */
export interface PRData {
  /** PR number */
  number: number;
  /** PR URL */
  url: string;
  /** PR title */
  title: string;
  /** PR body (markdown) */
  body?: string;
  /** PR state */
  state: 'open' | 'closed' | 'merged';
  /** Head branch name */
  head: string;
  /** Base branch name */
  base: string;
  /** Whether PR is a draft */
  draft?: boolean;
}

/**
 * GitHub comment data
 */
export interface CommentData {
  /** Comment ID */
  id: number;
  /** Comment URL */
  url: string;
  /** Comment body */
  body: string;
  /** Comment creation timestamp (ISO 8601) */
  createdAt: string;
}

/**
 * GitHub repository data
 */
export interface RepoData {
  /** Repository name */
  name: string;
  /** Repository owner */
  owner: string;
  /** Default branch name */
  defaultBranch: string;
  /** Repository visibility */
  visibility: 'public' | 'private' | 'internal';
  /** Repository URL */
  url: string;
  /** Most approvals the default branch requires; null when unread; set only when reviewRules is true */
  requiredApprovals?: number | null;
}

/**
 * Configuration for creating a GitHub issue
 */
export interface GitHubIssueCreateConfig {
  /** Issue title (primary) */
  title: string;
  /** Issue body in markdown format */
  body?: string;
  /** Issue labels */
  labels?: string[];
  /** Issue assignees (usernames) */
  assignees?: string[];
  /** Target repository (owner/repo format, defaults to current repository) */
  repository?: string;
}

/**
 * Configuration for commenting on a GitHub issue
 */
export interface GitHubIssueCommentConfig {
  /** Issue number (primary) */
  issue: number;
  /** Comment body */
  body: string;
  /** Target repository (owner/repo format, defaults to current repository) */
  repository?: string;
}

/**
 * Configuration for creating a GitHub pull request
 */
export interface GitHubPRCreateConfig {
  /** PR title (primary) */
  title: string;
  /** PR body in markdown format */
  body?: string;
  /** Head branch (source branch) */
  head: string;
  /** Base branch (target branch) */
  base: string;
  /** Whether to create as draft PR */
  draft?: boolean;
  /** Target repository (owner/repo format, defaults to current repository) */
  repository?: string;
}

/**
 * Configuration for commenting on a GitHub pull request
 */
export interface GitHubPRCommentConfig {
  /** PR number (primary) */
  pr: number;
  /** Comment body */
  body: string;
  /** Target repository (owner/repo format, defaults to current repository) */
  repository?: string;
  /** Marker type; when set, the comment starts with the Catalyst comment marker */
  type?: string;
  /** Marker severity (type `Review` only) */
  severity?: string;
  /** AI platform for the marker `platform` field */
  aiPlatform?: string;
  /** Review thread node ID; the body is posted as a reply in that thread */
  thread?: string;
  /** With `thread`: resolve it, or reopen it as needing discussion */
  threadState?: 'resolve' | 'discuss';
  /** Line comment file; needs `line` */
  path?: string;
  /** Line comment line (right side) */
  line?: number;
  /** Head commit SHA the line comments attach to; pins them when a push lands mid-run */
  commit?: string;
  /** More line comments, posted in one review with the one above */
  comments?: Array<{ path: string; line: number; body: string; type?: string; severity?: string }> | string;
}

/**
 * Configuration for reading the PR state comment
 */
// @req FR:playbook-actions-git/github-pr-state-get.input
export interface GitHubPRStateGetConfig {
  /** PR number (primary) */
  pr: number;
  /** Target repository (owner/repo format, defaults to current repository) */
  repository?: string;
}

/**
 * Configuration for writing the PR state comment
 */
// @req FR:playbook-actions-git/github-pr-state-set.input
export interface GitHubPRStateSetConfig {
  /** PR number (primary) */
  pr: number;
  /** Changes to apply, as an object or a JSON string */
  patch?: Record<string, unknown> | string;
  /** Target repository (owner/repo format, defaults to current repository) */
  repository?: string;
}

/**
 * Configuration for getting repository information
 */
export interface GitHubRepoConfig {
  /** Repository (owner/repo format, defaults to current repository) (primary) */
  repository?: string;
  /** Also read the default branch's review rules */
  reviewRules?: boolean;
}

/**
 * Result for GitHub issue operations
 */
export interface GitHubIssueResult {
  /** Issue number */
  number: number;
  /** Issue URL */
  url: string;
  /** Issue title */
  title: string;
  /** Issue state */
  state: string;
}

/**
 * Result for GitHub pull request operations
 */
export interface GitHubPRResult {
  /** PR number */
  number: number;
  /** PR URL */
  url: string;
  /** PR title */
  title: string;
  /** PR state */
  state: string;
  /** Head branch name */
  head: string;
  /** Base branch name */
  base: string;
}

/**
 * Result for GitHub repository operations
 */
export interface GitHubRepoResult {
  /** Repository name */
  name: string;
  /** Repository owner */
  owner: string;
  /** Default branch name */
  defaultBranch: string;
  /** Repository visibility */
  visibility: string;
  /** Repository URL */
  url: string;
  /** Most approvals the default branch requires; null when unread; set only when reviewRules is true */
  requiredApprovals?: number | null;
}


/**
 * Configuration for gitignore-edit action
 * @req FR:playbook-actions-git/gitignore-edit.@action
 * @req FR:playbook-actions-git/gitignore-edit.input
 */
export interface GitignoreEditConfig {
  /** Target `.gitignore` file path (supports template interpolation) */
  path: string;

  /** Section header (without leading `#`) under which add/remove apply */
  header: string;

  /** Patterns the section MUST contain */
  add?: string[];

  /** Patterns the section MUST NOT contain */
  remove?: string[];
}

/**
 * Gitignore-edit result structure included in action result value
 * @req FR:playbook-actions-git/gitignore-edit.output
 */
export interface GitignoreEditResult {
  /** Path where file was written (or would have been) */
  path: string;

  /** Number of bytes written (0 when no-op) */
  bytesWritten: number;

  /** `true` if file was written, `false` if no-op */
  changed: boolean;
}

/**
 * Repository label with how many issues and pull requests carry it
 * @req FR:playbook-actions-git/labels.list
 */
export interface LabelData {
  /** Label name */
  name: string;
  /** Hex color without `#` */
  color: string;
  /** Label description (empty when unset) */
  description: string;
  /** Issues plus pull requests carrying the label */
  usage: number;
}

/**
 * Configuration for listing repository labels
 * @req FR:playbook-actions-git/labels.list
 */
export interface GitHubLabelListConfig {
  /** Repository (owner/repo format, defaults to current repository) (primary) */
  repository?: string;
}

/**
 * Configuration for creating a label
 * @req FR:playbook-actions-git/labels.create
 */
export interface GitHubLabelCreateConfig {
  /** Label name (primary) */
  name: string;
  /** Hex color, with or without `#` */
  color?: string;
  /** Label description */
  description?: string;
  /** Target repository (owner/repo format, defaults to current repository) */
  repository?: string;
}

/**
 * Configuration for editing a label in place
 * @req FR:playbook-actions-git/labels.edit
 */
export interface GitHubLabelEditConfig {
  /** Current label name (primary) */
  name: string;
  /** New label name */
  newName?: string;
  /** Hex color, with or without `#` */
  color?: string;
  /** Label description */
  description?: string;
  /** Target repository (owner/repo format, defaults to current repository) */
  repository?: string;
}

/**
 * Configuration for deleting a label
 * @req FR:playbook-actions-git/labels.delete
 */
export interface GitHubLabelDeleteConfig {
  /** Label name (primary) */
  name: string;
  /** Target repository (owner/repo format, defaults to current repository) */
  repository?: string;
}

/**
 * Configuration for merging a duplicate label into another
 * @req FR:playbook-actions-git/labels.merge
 */
export interface GitHubLabelMergeConfig {
  /** Label to merge away (primary) */
  name: string;
  /** Label that replaces it */
  into: string;
  /** Target repository (owner/repo format, defaults to current repository) */
  repository?: string;
}

/**
 * Result for a label merge
 * @req FR:playbook-actions-git/labels.merge
 */
export interface GitHubLabelMergeResult {
  /** Label merged away */
  name: string;
  /** Label that replaced it */
  into: string;
  /** Issues and pull requests relabeled */
  moved: number;
}

/**
 * Result for label create and edit operations
 * @req FR:playbook-actions-git/labels.create
 * @req FR:playbook-actions-git/labels.edit
 */
export interface GitHubLabelResult {
  /** Label name (after any rename) */
  name: string;
  /** Hex color without `#` */
  color?: string;
  /** Label description */
  description?: string;
}

/**
 * Live state of a pull request
 * @req FR:playbook-actions-git/$pull-request
 */
export interface PRSnapshot {
  number: number;
  title: string;
  url: string;
  author: string;
  isDraft: boolean;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  headSha: string;
  headRef: string;
  baseRef: string;
  labels: string[];
  assignees: string[];
  /** Latest review per reviewer */
  reviews: { author: string; state: string; bot: boolean }[];
  /** Latest run per check: pass, fail, pending, or skip (skipped/cancelled) */
  checks: { name: string; state: 'pass' | 'fail' | 'pending' | 'skip' }[];
  threads: { resolved: boolean; comments: { author: string; body: string }[] }[];
  changedFiles: string[];
  /** Users who own the changed files, per CODEOWNERS; teams are left out */
  codeOwners: string[];
  /** True when CODEOWNERS covers a changed file */
  codeOwned: boolean;
  /** True when a CODEOWNERS file has at least one owner rule */
  codeOwnersConfigured: boolean;
  /** True when a changed file has an owner other than the author; teams and emails count */
  codeOwnedByOthers: boolean;
  mergeable: string;
  mergeStateStatus: string;
  /** GitHub's review decision; empty when the repository sets no review rule */
  reviewDecision: string;
  /** Approvals meet the repository's review rules; with none, a human approved and no one requested changes */
  approved: boolean;
  /** The repository's rules for the base branch require a review */
  reviewRequired: boolean;
  /** Code owners whose latest review doesn't approve */
  pendingCodeOwners: string[];
  /** A reviewer's latest review requests changes */
  changesRequested: boolean;
  /** Every changed file that a user in CODEOWNERS owns has an owner who approved */
  codeOwnerApproved: boolean;
  /** A check on the head commit failed */
  checksFailed: boolean;
  /** Each check that failed or is running, and each workflow that has not reported a check yet */
  checksBlocking: string[];
  /** Every check on the head commit passed or was skipped */
  checksPassed: boolean;
  /** Unresolved review threads */
  threadsUnresolved: number;
  /** Unresolved threads waiting on the author: the last comment isn't the author's, every comment is, or the last carries 🧭 */
  threadsAwaitingAuthor: number;
  /** Signed-in GitHub user login */
  viewer: string;
  /** The signed-in user authored the PR, ignoring case */
  authoredByViewer: boolean;
  /** The run is in GitHub Actions and the token has no signed-in user */
  workflowToken: boolean;
  /** Login of whoever applied each label last, by label name */
  labeledBy: Record<string, string>;
  /** Each user's latest top-level comment or review holding each hash command, by lowercase hashtag then login */
  hashCommands: Record<string, Record<string, { url: string; at: string }>>;
  /** The latest top-level comment or review from anyone holding each hash command, by lowercase hashtag */
  latestHashCommands: Record<string, { user: string; url: string; at: string }>;
  /** When the author last posted a top-level comment or submitted a review; empty when never */
  authorCommentedAt: string;
  /** When each label was last removed, by label name */
  labelsRemovedAt: Record<string, string>;
  /** When the PR was last marked ready for review; empty when never */
  readyAt: string;
  /** The base branch no longer exists and isn't long-lived */
  baseGone: boolean;
  /** The head branch is long-lived: the default branch or one in `pullRequests.longLivedBranches` */
  headLongLived: boolean;
  /** The head branch lives in this repository, not a fork */
  sameRepository: boolean;
  /** Names of the checks left out of every check fact: skipped by name, or a failed job that ran no steps */
  skippedChecks: string[];
  /** Where the check facts come from: a local CI pass comment, or GitHub checks */
  checkSource: 'local' | 'remote' | 'remote-local';
  /** The local CI pass comment counted; empty when none or when the source is remote */
  localCiUrl: string;
  /** A clean pr-loop is required: `requireLoop` is `always`, or `missing-codeowners` with no code owners and no required review */
  loopReview: boolean;
  /** The pr-loop pass comment counted; empty when none or when loopReview is false */
  loopPassUrl: string;
}

/** Configuration for reading a pull request */
export interface GitHubPRGetConfig {
  /** PR number (primary) */
  pr: number;
  /** Names of checks to ignore, added to `pullRequests.reconcile.skipChecks` */
  skipChecks?: (string | null)[] | string;
  repository?: string;
}

/** Configuration for editing a pull request */
export interface GitHubPREditConfig {
  /** PR number (primary) */
  pr: number;
  title?: string;
  body?: string;
  base?: string;
  /** Milestone title to set */
  milestone?: string;
  removeMilestone?: boolean;
  addLabels?: (string | null)[];
  removeLabels?: (string | null)[];
  /** Exact assignee list; the action adds and removes assignees to match */
  assignees?: (string | null)[] | null;
  addAssignees?: (string | null)[];
  removeAssignees?: (string | null)[];
  addReviewers?: (string | null)[];
  removeReviewers?: (string | null)[];
  addProjects?: (string | null)[];
  removeProjects?: (string | null)[];
  /** PRs this one waits on, as `owner/repo#N`, `#N` or `N`; set as native GitHub blocked-by dependencies */
  blockedBy?: (string | number | null)[];
  /** Report the changes without making them */
  dryRun?: boolean;
  repository?: string;
}

/** Configuration for merging a pull request */
export interface GitHubPRMergeConfig {
  /** PR number (primary) */
  pr: number;
  /** Merge method; defaults to squash */
  method?: 'squash' | 'merge' | 'rebase';
  /** Head commit the caller expects; the merge is refused when the PR head differs */
  sha?: string;
  /** Skip the code-owner rule; set only by a caller that applied an approval waiver */
  codeOwnerWaived?: boolean;
  /** Delete the head branch after the merge; unset leaves it to the repository's setting */
  deleteBranch?: boolean;
  /** Git trailer lines to add to the merge commit, after the PR commits' co-authors */
  trailers?: string[];
  /** Labels that stop the merge, checked on every attempt */
  holdLabels?: (string | null)[];
  /** Most attempts, first included; defaults to 3 */
  retries?: number;
  /** Seconds to wait between attempts; defaults to 5 */
  retryDelaySeconds?: number;
  /** Report whether the PR would merge without merging it */
  dryRun?: boolean;
  /** Names of checks to ignore, added to `pullRequests.reconcile.skipChecks` */
  skipChecks?: (string | null)[] | string;
  repository?: string;
}

/**
 * Result of a merge attempt
 * @req FR:playbook-actions-git/$pr-merge-result
 */
export interface PRMergeResult {
  merged: boolean;
  /** Why the merge was refused, when it was */
  code?: string;
  /** Friendly explanation of the refusal */
  message?: string;
}

/** Configuration for checking the Autopilot merge policy on a pull request */
export interface GitHubPRGatesConfig {
  /** PR number (primary) */
  pr: number;
  /** Run the repository's Playwright tests and Catalyst check on the head commit */
  tests?: boolean;
  repository?: string;
  /** The PR as `github-pr-get` read it; read fresh when unset */
  snapshot?: PRSnapshot;
}

/**
 * Outcome of the Autopilot merge policy
 * @req FR:playbook-actions-git/$pr-gates-result
 */
export interface PRGatesResult {
  pass: boolean;
  /** The gate that failed, when one did */
  gate?: string;
  code?: string;
  message?: string;
  /** The approval waiver applied */
  waived: boolean;
}

/** Configuration for listing pull requests */
export interface GitHubPRListConfig {
  state?: 'open' | 'closed' | 'all';
  /** Only PRs into this branch */
  base?: string;
  /** Only PRs from this branch */
  head?: string;
  /** Only the PR for the checked-out branch */
  currentBranch?: boolean;
  repository?: string;
}

/** A pull request in a list */
export interface PRListItem {
  number: number;
  title: string;
  headRef: string;
  baseRef: string;
  state: string;
}

/** Configuration for writing a check run */
export interface GitHubCheckRunConfig {
  /** Check name (primary) */
  name: string;
  /** Commit to attach the check to */
  sha: string;
  conclusion: 'success' | 'failure' | 'neutral';
  title?: string;
  summary?: string;
  /** Display the check without writing it */
  dryRun?: boolean;
  repository?: string;
}

/** Configuration for running a PR's CI locally and posting the pass comment */
export interface GitHubPRLocalCIConfig {
  /** PR number (primary) */
  pr: number;
  /** Report whether it would run, without running or posting */
  dryRun?: boolean;
  repository?: string;
}

/**
 * Outcome of a local CI run
 * @req FR:playbook-actions-git/$pr-local-ci-result
 */
export interface PRLocalCIResult {
  /** At least one step ran */
  ran: boolean;
  /** Every step that ran passed; set only when `ran` */
  passed?: boolean;
  /** Why nothing ran, or why a pass posted no comment */
  reason?: string;
  /** Job and step that failed */
  failedStep?: string;
  /** The end of the failed step's output */
  outputTail?: string;
  /** The comment posted; empty when none */
  commentUrl?: string;
  /** Each job and step not run, with why */
  skipped: string[];
}
