---
id: playbook-actions-git
title: Playbook Actions - Git
description: Git and GitHub action primitives — gitignore editing today; git CLI and GitHub repository/issue/pull-request automation across the feature.
dependencies:
  - config-settings
  - error-handling
  - github-provider
  - playbook-actions-io
  - playbook-definition
  - repo-labels
  - workflow-context
---

<!-- markdownlint-disable single-title -->

# Feature: Playbook Actions - Git

## Purpose

Playbooks need primitives for managing both local git state (gitignores today; git CLI operations like ls-files, rm --cached coming next) and remote GitHub state (repositories, issues, pull requests). This feature is the umbrella for the full git/GitHub ecosystem of playbook actions.

## Scenarios

### FR:common: Common Requirements for All GitHub Actions

Playbook author needs consistent behavior across all GitHub actions so that workflows interact with GitHub reliably and predictably.

- **FR:common.validation** (P2): All GitHub actions MUST validate configuration before execution
  - Missing required properties MUST throw CatalystError with code '{Action}ConfigInvalid'
  - Invalid property values MUST throw CatalystError with code '{Action}ConfigInvalid'
  - Provide clear guidance on what's required

- **FR:common.result-structure** (P1): All GitHub actions MUST return PlaybookActionResult with the following:
  > - @req FR:playbook-definition/types.action.interface
  - `code`: 'Success' if execution succeeded, error code otherwise
  - `message`: Human-readable execution status
  - `value`: Action-specific output (issue/PR/repository details)
  - `error`: CatalystError if execution failed, null otherwise

- **FR:common.template-interpolation** (P1): All GitHub actions MUST support `{{variable-name}}` template interpolation
  - Template engine performs interpolation BEFORE action execution
  - Actions receive config with variables already replaced

### FR:issues: Issue Management Actions

Playbook author needs to create GitHub issues and add comments from playbook workflows so that issue lifecycle can be managed programmatically.

- **FR:issues.create** (P1): System MUST provide `github-issue-create` action
  - Configuration interface:
    - `title` (string, required, primary): Issue title
    - `body` (string, optional): Issue body in markdown format
    - `labels` (string[], optional): Array of label names to apply
    - `assignees` (string[], optional): Array of GitHub usernames to assign
    - `repository` (string, optional): Repository in 'owner/repo' format (defaults to current repository)
  - Result value:
    - `number` (number): Issue number
    - `url` (string): Issue URL
    - `title` (string): Issue title
    - `state` (string): Issue state ('open' or 'closed')

- **FR:issues.comment** (P1): System MUST provide `github-issue-comment` action
  - Configuration interface:
    - `issue` (number | string, required, primary): Issue number
    - `body` (string, required): Comment body in markdown format
    - `repository` (string, optional): Repository in 'owner/repo' format (defaults to current repository)
    - `type` (string, optional): Marker type; when set, the comment starts with the Catalyst comment marker
    - `severity` (string, optional): Marker severity, for type Review only
    - `aiPlatform` (string, optional): AI platform written to the marker `platform` field
    - `thread` (string, optional): Review thread node ID to reply in
    - `threadState` (string, optional): `resolve` or `discuss`, with `thread`
    - `path` (string, optional) and `line` (number, optional): Line comment location
    - `comments` (object[], optional): More `{path, line, body}` line comments for the same review
  - Result value:
    - `id` (number): Comment ID
    - `url` (string): Comment URL
  - **FR:github-pr-comment.marker** (P1): Action MUST start the comment with the Catalyst comment marker when given a `type`
  - **FR:github-pr-comment.thread** (P2): Action MUST post the body as a reply in the review thread given as `thread` (node ID)
  - **FR:github-pr-comment.thread-resolve** (P2): Action MUST resolve the thread when `threadState` is `resolve`; the body MAY be empty
  - **FR:github-pr-comment.thread-discuss** (P2): Action MUST reopen the thread when `threadState` is `discuss`; the body MAY be empty
  - **FR:github-pr-comment.line** (P2): Action MUST post `path` + `line` (and any `comments`) as line comments in one `COMMENT` review; a `path` comment MUST have a non-blank body, and `commit` pins them to that head SHA

### FR:pull-requests: Pull Request Actions

Playbook author needs to manage pull request lifecycle programmatically so that PR creation, updates, and comments can be automated within workflows.

- **FR:pull-requests.create** (P1): System MUST provide `github-pr-create` action
  - Configuration interface:
    - `title` (string, required, primary): Pull request title
    - `head` (string, required): Branch name containing changes
    - `base` (string, required): Target branch name to merge into
    - `body` (string, optional): Pull request body in markdown format
    - `draft` (boolean, optional): Create as draft PR (default: false)
    - `repository` (string, optional): Repository in 'owner/repo' format (defaults to current repository)
  - Result value:
    - `number` (number): Pull request number
    - `url` (string): Pull request URL
    - `title` (string): Pull request title
    - `state` (string): Pull request state ('open', 'closed', or 'merged')
    - `head` (string): Source branch name
    - `base` (string): Target branch name

- **FR:pull-requests.comment** (P1): System MUST provide `github-pr-comment` action
  - Configuration interface:
    - `pr` (number | string, required, primary): Pull request number
    - `body` (string, required): Comment body in markdown format
    - `repository` (string, optional): Repository in 'owner/repo' format (defaults to current repository)
  - Result value:
    - `id` (number): Comment ID
    - `url` (string): Comment URL

### FR:repository: Repository Query Actions

Playbook author needs repository queries for feature workflow automation so that workflows can make decisions based on repository information.

- **FR:repository.info** (P1): System MUST provide `github-repo` action
  - Configuration interface:
    - `repository` (string, optional, primary): Repository in 'owner/repo' format (defaults to current repository)
    - `reviewRules` (boolean, optional): Also read the default branch's review rules; default `false`
  - Result value:
    - `owner` (string): Repository owner
    - `name` (string): Repository name
    - `defaultBranch` (string): Default branch name
    - `visibility` (string): Repository visibility ('public' or 'private')
    - `url` (string): Repository URL
  - **FR:repository.info.review-rules** (P2): Action MUST report the default branch's required approvals as `requiredApprovals` when `reviewRules` is `true`
    - Required approvals are the most that branch protection or any ruleset requires
    - **FR:repository.info.review-rules.none** (P2): Action MUST report 0 when the default branch has no protection and no ruleset requires a pull request review
    - **FR:repository.info.review-rules.unread** (P2): Action MUST report null when it can't read a rule that could require approvals

### FR:labels: Label Management Actions

Playbook author needs to read and change repository labels so that playbooks can keep a repository's labels in sync without a bash shell.

- **FR:labels.list** (P1): Git action library MUST provide `github-label-list` action returning every label with its usage
  - Configuration interface:
    - `repository` (string, optional, primary): Repository in 'owner/repo' format (defaults to current repository)
  - Result value: array of labels, each with:
    - `name` (string): Label name
    - `color` (string): Hex color without `#`
    - `description` (string): Label description (empty when unset)
    - `usage` (number): Count of issues plus pull requests carrying the label
  - **FR:labels.list.paginate** (P1): Action MUST page through every label, not just the first page
- **FR:labels.create** (P1): Git action library MUST provide `github-label-create` action
  - Configuration interface:
    - `name` (string, required, primary): Label name
    - `color` (string, optional): Hex color, with or without `#`
    - `description` (string, optional): Label description
    - `repository` (string, optional): Repository in 'owner/repo' format (defaults to current repository)
  - Result value: `name`, `color`, `description`
- **FR:labels.edit** (P1): Git action library MUST provide `github-label-edit` action that changes a label in place, so issues and pull requests keep it
  - Configuration interface:
    - `name` (string, required, primary): Current label name
    - `newName` (string, optional): New label name
    - `color` (string, optional): Hex color, with or without `#`
    - `description` (string, optional): Label description
    - `repository` (string, optional): Repository in 'owner/repo' format (defaults to current repository)
  - Result value: `name` (after any rename), `color`, `description`
- **FR:labels.delete** (P1): Git action library MUST provide `github-label-delete` action that deletes a label without prompting
  - Configuration interface:
    - `name` (string, required, primary): Label name
    - `repository` (string, optional): Repository in 'owner/repo' format (defaults to current repository)
  - Result value: `name`
- **FR:labels.merge** (P1): Git action library MUST provide `github-label-merge` action that moves every item from one label to another, then deletes the first
  - Configuration interface:
    - `name` (string, required, primary): Label to merge away
    - `into` (string, required): Label that replaces it
    - `repository` (string, optional): Repository in 'owner/repo' format (defaults to current repository)
  - Result value: `name`, `into`, `moved` (number of issues and pull requests relabeled)
  - **FR:labels.merge.target** (P1): Action MUST fail before any change when the `into` label does not exist
  - **FR:labels.merge.resume** (P2): Action MUST skip items that already carry the `into` label
  - **FR:labels.merge.comma** (P2): Action MUST fail before any change when `name` contains a comma
  - **FR:labels.merge.pace** (P2): Action MUST pause about 0.8 seconds between label writes on a batch of more than 50 items, to stay under GitHub's secondary write limit
- **FR:labels.no-shell** (P1): Label actions MUST run `gh` without a shell, so they work on Windows without bash

### FR:github-pr-get: Pull Request Read

Playbook author needs a pull request's live state from its number alone so that a playbook can decide what to do without extra API calls.

- **FR:github-pr-get.@action** (P1): Interface: `github-pr-get`
- **FR:github-pr-get.input** (P1):
  - PR (number) — Required. PR number; primary property
  - Skip-Checks (string[]? or comma-separated string?) — Names of checks to ignore
  - Repository (string?) — Repository in 'owner/repo' format; defaults to the current repository
- **FR:github-pr-get.paginate** (P1): Action MUST page through every review thread, comment, and changed file, not just the first page
- **FR:github-pr-get.large-pr** (P1): Action MUST read pull requests with hundreds of files without an output size error: every `gh` call MUST allow at least 64 MB of output
  - **FR:github-pr-get.large-pr.all-calls** (P1): Catalyst MUST allow at least 64 MB of output on every synchronous `gh`, `git`, and package manager call
  - **FR:github-pr-get.large-pr.timeout** (P1): Every action MUST allow at least 5 minutes for a `gh` call that reads every page of a list (`--paginate`); other `gh` calls keep the 15 second limit
    - A timeout error MUST state the time limit that was reached

- **FR:github-pr-get.derived** (P1): Action MUST return each fact a playbook branches on as a separate field
  - **FR:github-pr-get.approved** (P1): Action MUST report a PR as approved when GitHub says its approvals meet the base branch's review rules
    - Review rules set how many approvals and code-owner approvals a PR needs
    - **FR:github-pr-get.approved.default** (P1): Action MUST report a PR with no review rule as approved when a human approves and no reviewer requests changes
    - **FR:github-pr-get.approved.any-commit** (P1): Action MUST count an approval given on any commit
      - GitHub dismisses stale approvals when the repository asks it to
  - **FR:github-pr-get.review-required** (P1): Action MUST report whether the repository's rules for the base branch require a review
  - **FR:github-pr-get.checks-passed** (P1): Action MUST report checks as passed when every check on the head commit passed or was skipped
    - **FR:github-pr-get.checks-passed.cancelled** (P1): Action MUST count a cancelled check as failed, as GitHub does for a required check
    - **FR:github-pr-get.checks-passed.none** (P1): Action MUST report checks as not passed when a PR workflow has no check on the head commit
      - A workflow runs on the PR when a `pull_request` or `pull_request_target` trigger matches its base branch and changed files, or a `push` trigger matches its head branch
    - **FR:github-pr-get.checks-passed.none.unreadable** (P1): Action MUST report checks as not passed when the head has no check and a workflow is unreadable
    - **FR:github-pr-get.checks-passed.none.dynamic** (P1): Action MUST consider only workflows with a file under `.github/workflows/`, since dynamic workflows (Dependabot, Copilot) have none
    - **FR:github-pr-get.checks-passed.none.types** (P1): Action MUST count a pull request trigger only when its activity types are unset or include `opened`, `synchronize`, or `reopened`
    - **FR:github-pr-get.checks-passed.none.orphan** (P1): Action MUST skip an active workflow with no file on the base branch and none on the PR head
    - **FR:github-pr-get.checks-passed.workflow** (P1): Action MUST track each check by its workflow and job name
  - **FR:github-pr-get.checks-blocking** (P1): Action MUST list each check that failed or is running by its workflow and name
    - **FR:github-pr-get.checks-blocking.awaited** (P1): Action MUST list each workflow that would run on the PR but has no check yet
  - **FR:github-pr-get.local-ci** (P1): Action MUST ignore every GitHub check when `pullRequests.merge.checks` is `local`, and report checks as passed only when a local CI pass comment exists
    - A local CI pass comment is a top-level comment or submitted review whose body starts with `⚛️ [Catalyst] local CI passed` (or the earlier `🤖 [AI]` form), ignoring case and leading space
    - **FR:github-pr-get.local-ci.author** (P1): Action MUST count only a comment by the PR author or the signed-in user, ignoring case
    - **FR:github-pr-get.local-ci.fresh** (P1): Action MUST count only a comment that names the head SHA, by at least its first 7 characters, or was posted after the head commit
      - The head commit's time is its committer date
      - **FR:github-pr-get.local-ci.fresh.unread** (P1): Action MUST count only a comment that names the head SHA when it can't read the head commit's time
    - **FR:github-pr-get.local-ci.blocking** (P1): Action MUST list the missing local CI pass comment, with the short head SHA, as the one blocking check
    - **FR:github-pr-get.local-ci.no-fail** (P1): Action MUST NOT report a check as failed in local mode, since a missing comment is not a failure
    - **FR:github-pr-get.local-ci.output** (P1): Action MUST report the check source and the URL of the comment it counted
  - **FR:github-pr-get.remote-local** (P1): Action MUST let GitHub checks decide when `pullRequests.merge.checks` is `remote-local` (the default) and any check reported or any workflow is awaited
    > - @req FR:github-pr-get.local-ci
    > - @req FR:config-settings/$config-merge
    - **FR:github-pr-get.remote-local.fallback** (P1): Action MUST count a local CI pass comment only when no check reported and no workflow is awaited
    - **FR:github-pr-get.remote-local.unstarted** (P1): Action MUST require a local CI pass comment when no check counts and a job was left out because it ran no steps, since CI never ran
    - **FR:github-pr-get.remote-local.no-override** (P1): Action MUST NOT let a local CI pass comment override a failed, cancelled, or running check
  - **FR:github-pr-get.loop-review** (P2): Action MUST report `loopReview` as true when `requireLoop` is `always`, or `missing-codeowners` with no code owners and no required review
    > - @req FR:config-settings/$config-merge
    > - @req FR:github-pr-get.@json
    > - @req FR:github-pr-get.review-required
    - **FR:github-pr-get.loop-review.pass** (P2): Action MUST report the URL of the latest pr-loop pass comment, counted by the local CI comment rules
      - A pr-loop pass comment is a top-level comment or submitted review whose body starts with `⚛️ [Catalyst] pr-loop passed` (or the earlier `🤖 [AI]` form), ignoring case and leading space
      > - @req FR:github-pr-get.local-ci.author
      > - @req FR:github-pr-get.local-ci.fresh
  - **FR:github-pr-get.code-owner-approved** (P1): Action MUST report code-owner approval when every changed file owned by a non-author user has an owner's approval
  - **FR:github-pr-get.changes-requested** (P1): Action MUST report changes as requested when any reviewer's latest review requests changes
  - **FR:github-pr-get.awaiting-author** (P1): Action MUST count an unresolved thread as waiting on the author when its last comment isn't the author's
    - **FR:github-pr-get.awaiting-author.self** (P1): Action MUST count a thread with only the author's comments as waiting on the author
    - **FR:github-pr-get.awaiting-author.marker** (P1): Action MUST count a thread whose last comment carries 🧭 as waiting on the author
    - **FR:github-pr-get.awaiting-author.partial** (P1): Action MUST count a thread as having only the author's comments only when it read every comment in the thread
  - **FR:github-pr-get.pending-code-owners** (P1): Action MUST report as pending every code owner, other than the author, whose latest review doesn't approve
  - **FR:github-pr-get.owned-by-others** (P1): Action MUST report whether a changed file has an owner other than the PR author, ignoring case
    - A team or email owner is never the author
  - **FR:github-pr-get.code-owners** (P1): Action MUST report the same code owners for each changed file that GitHub would request a review from
    > - @req FR:github-provider/codeowners
    - **FR:github-pr-get.code-owners.read-error** (P1): Action MUST fail when `CODEOWNERS` can't be read for any reason other than not being found
  - **FR:github-pr-get.viewer** (P2): Action MUST report an empty signed-in user, not fail, when the token can't read it
    - App and `GITHUB_TOKEN` tokens can't read the user
  - **FR:github-pr-get.workflow-token** (P1): Action MUST report a workflow token only when it runs in GitHub Actions and the token has no signed-in user
  - **FR:github-pr-get.labeled-by** (P1): Action MUST report the login of whoever applied each label last, by label name
  - **FR:github-pr-get.hash-commands** (P2): Action MUST report each user's latest comment for each hash command
    - A comment is a top-level comment, a submitted review, or an inline review comment
    - Inline review comments include file-level comments and thread replies
    - A hash command is a lowercase `#` hashtag on a line of its own, outside quotes and code, in a comment that isn't an agent's
    - **FR:github-pr-get.hash-commands.top-level** (P2): Action MUST count `#autopilot` only in a top-level comment or submitted review, never inline
    - **FR:github-pr-get.hash-commands.latest** (P2): Action MUST report the latest comment from anyone for each hash command
  - **FR:github-pr-get.author-commented** (P2): Action MUST report when the author last posted a top-level comment, submitted a review, or replied in the inline thread of the latest `#needs-info` command
  - **FR:github-pr-get.labels-removed** (P2): Action MUST report when each label was last removed
  - **FR:github-pr-get.ready-at** (P2): Action MUST report when the PR was last marked ready for review
  - **FR:github-pr-get.head-long-lived** (P2): Action MUST report whether the head branch is long-lived
  - **FR:github-pr-get.base-gone** (P2): Action MUST report the base branch as gone when it no longer exists and isn't long-lived
    - A long-lived branch is the repository's default branch or one listed in `pullRequests.longLivedBranches`
    > - @req FR:config-settings/$config-pull-requests
    - **FR:github-pr-get.base-gone.unread** (P2): Action MUST report the base branch as present when it can't tell whether the branch exists
    - **FR:github-pr-get.base-gone.config** (P2): Action MUST read the settings of a deleted base branch from the branch's last commit
  - **FR:github-pr-get.same-repository** (P2): Action MUST report whether the head branch is in the PR's own repository
  - **FR:github-pr-get.skip-checks** (P2): Action MUST leave out of every check fact a check named in Skip-Checks or in `pullRequests.reconcile.skipChecks`
    > - @req FR:config-settings/$config-reconcile
    - **FR:github-pr-get.skip-checks.no-steps** (P2): Action MUST also leave out a failed GitHub Actions job that ran no steps
    - **FR:github-pr-get.skip-checks.report** (P2): Action MUST report the name of each check it leaves out
    - **FR:github-pr-get.skip-checks.config** (P2): Action MUST read both settings from the PR's base branch, never its head
      > - @req FR:config-settings/$config-pull-requests
      > - @req FR:config-settings/$config-reconcile
- **FR:github-pr-get.no-shell** (P1): Action MUST run `gh` without a shell, for cross-platform support
- **FR:github-pr-get.output** (P1): Pull request (@req FR:$pull-request)

### FR:github-pr-edit: Pull Request Edit

Playbook author needs to change any editable property of a pull request so that a playbook can keep a PR in the state it wants.

- **FR:github-pr-edit.@action** (P1): Interface: `github-pr-edit`
- **FR:github-pr-edit.input** (P1):
  - PR (number) — Required. PR number; primary property
  - Title (string?), Body (string?), Base (string?) — New values
  - Milestone (string?) — Milestone title to set; Remove-Milestone (bool?) clears it
  - Assignees (string[]?) — Exact assignee list; unset leaves the assignees as they are
  - Add-Labels, Remove-Labels, Add-Assignees, Remove-Assignees, Add-Reviewers, Remove-Reviewers, Add-Projects, Remove-Projects (string[]?)
  - Blocked-By (string[]?) — PRs or issues this one waits on, as `owner/repo#N`, `#N` or `N`
  - Dry-Run (bool?) — Report the changes without making them; defaults to `false`
  - Repository (string?) — Repository in 'owner/repo' format; defaults to the current repository
- **FR:github-pr-edit.blocked-by** (P2): Action MUST set each Blocked-By PR or issue as a native GitHub blocked-by dependency, skipping any the PR already has
  - **FR:github-pr-edit.blocked-by.self** (P2): Action MUST reject a blocker that is the PR itself with `GitHubPREditConfigInvalid`
- **FR:github-pr-edit.dry-run** (P2): Action MUST return each change it would make as `changes`, instead of making it, when Dry-Run is set
  - **FR:github-pr-edit.dry-run.projected** (P2): Action MUST return the labels and assignees as the edit would leave them when Dry-Run is set
- **FR:github-pr-edit.assignees** (P1): Action MUST add and remove assignees until the PR's assignees match Assignees exactly
- **FR:github-pr-edit.idempotent** (P1): Action MUST change only the properties, labels, and assignees that differ from the PR's current state
- **FR:github-pr-edit.no-shell** (P1): Action MUST run `gh` without a shell, for cross-platform support
- **FR:github-pr-edit.output** (P1): Pull request (@req FR:$pull-request), with `changes` (string) set only on a dry run

### FR:github-pr-merge: Pull Request Merge

Playbook author needs to merge a pull request from its number alone, under the standard GitHub merge rules, so that a playbook can merge without re-implementing those rules.

- **FR:github-pr-merge.@action** (P1): Interface: `github-pr-merge`
- **FR:github-pr-merge.input** (P1):
  - PR (number) — Required. PR number; primary property
  - Method (string?) — `squash`, `merge`, or `rebase`; defaults to `squash`
  - SHA (string?) — Head commit the caller expects; the merge is refused when the PR head differs
  - Delete-Branch (bool?) — Delete the head branch after the merge; defaults to the repository's setting
  - Code-Owner-Waived (bool?) — Skip the code-owner rule; set only by a caller that applied an approval waiver
  - Trailers (string[]?) — Git trailer lines for the merge commit, such as `Co-authored-by: Name <email>`
  - Hold-Labels (string[]?) — Labels that stop the merge; checked on every attempt
  - Retries (number?) — Most attempts, first included; defaults to `3`
  - Retry-Delay-Seconds (number?) — Wait between attempts; defaults to `5`
  - Dry-Run (bool?) — Report whether the PR would merge without merging it; defaults to `false`
  - Skip-Checks (string[]? or comma-separated string?) — Names of checks to ignore
  - Repository (string?) — Repository in 'owner/repo' format; defaults to the current repository
- **FR:github-pr-merge.gates** (P1): Action MUST refuse the merge unless every standard merge rule holds
  - **FR:github-pr-merge.gates.open** (P1): Action MUST refuse a PR that isn't open
  - **FR:github-pr-merge.gates.draft** (P1): Action MUST refuse a draft PR
  - **FR:github-pr-merge.gates.checks** (P1): Action MUST refuse a PR unless every check passes or is skipped
    - **FR:github-pr-merge.gates.checks.local** (P1): Action MUST refuse a PR without a local CI pass comment when the check source is `local`, or `remote-local` with CI reporting nothing, and say what comment to post
      > - @req FR:github-pr-get.local-ci
  - **FR:github-pr-merge.gates.code-owners** (P1): Action MUST refuse a PR without code-owner approval when code owners are configured for files changed in the PR
    > - @req FR:github-pr-get.code-owner-approved
  - **FR:github-pr-merge.gates.changes-requested** (P1): Action MUST refuse a PR when a reviewer's latest review requests changes
    > - @req FR:github-pr-get.changes-requested
  - **FR:github-pr-merge.gates.threads** (P1): Action MUST refuse a PR with an unresolved review thread
  - **FR:github-pr-merge.gates.merge-state** (P1): Action MUST refuse a PR unless GitHub reports its merge state as `CLEAN`, `HAS_HOOKS`, or `UNSTABLE`
    - A PR that conflicts with its base is `DIRTY`
- **FR:github-pr-merge.head-sha** (P1): Action MUST merge only the head commit it read, failing the merge if a push lands in between
- **FR:github-pr-merge.delete-branch** (P2): Action MUST leave head-branch deletion to the repository's setting unless Delete-Branch is set
- **FR:github-pr-merge.trailers** (P1): Action MUST write only trailers in the body of a squash or merge commit
  - **FR:github-pr-merge.trailers.catalyst** (P1): Action MUST include the Catalyst trailer
    > - @req FR:workflow-context/commit.trailer
  - **FR:github-pr-merge.trailers.authors** (P1): Action MUST include one `Co-authored-by` trailer per commit author and co-author of the PR
  - **FR:github-pr-merge.trailers.extra** (P2): Action MUST include the given Trailers
  - **FR:github-pr-merge.trailers.unique** (P2): Action MUST list each person once
- **FR:github-pr-merge.hold-labels** (P1): Action MUST refuse a PR that has any of the Hold-Labels
  > - @req FR:repo-labels/catalog.paused
  > - @req FR:repo-labels/catalog.wip
- **FR:github-pr-merge.retry** (P1): Action MUST try again, up to Retries attempts, when GitHub hasn't settled or the base branch moved
  - **FR:github-pr-merge.retry.unknown** (P1): Action MUST retry when GitHub reports the merge state as `UNKNOWN`
  - **FR:github-pr-merge.retry.server** (P1): Action MUST retry when `gh` reports an HTTP 5xx status
  - **FR:github-pr-merge.retry.base-race** (P1): Action MUST retry when GitHub says the base branch was modified
  - **FR:github-pr-merge.retry.conflict** (P1): Action MUST report an HTTP 409 as a failed merge without another attempt
  - **FR:github-pr-merge.retry.recheck** (P1): Action MUST read the PR again and apply every merge rule and Hold-Label before each attempt
  - **FR:github-pr-merge.retry.read** (P1): Action MUST retry a failed PR read when the failure is one it retries for a merge
- **FR:github-pr-merge.already-merged** (P1): Action MUST report a PR that is already merged as merged
- **FR:github-pr-merge.dry-run** (P2): Action MUST return `PullRequestWouldMerge`, instead of merging, when Dry-Run is set and every rule holds
- **FR:github-pr-merge.skip-checks** (P2): Action MUST ignore the checks named in Skip-Checks on every read of the PR
  > - @req FR:github-pr-get.skip-checks
- **FR:github-pr-merge.no-bypass** (P1): Action MUST NOT skip a merge rule, bypass branch protection, or use admin merge
- **FR:github-pr-merge.refused** (P1): Action MUST return a refused merge as `Merged: false` with its Code and Message, never throw
- **FR:github-pr-merge.no-shell** (P1): Action MUST run `gh` without a shell, for cross-platform support
- **FR:github-pr-merge.output** (P1): Merge result (@req FR:$pr-merge-result)

### FR:github-pr-list: Pull Request List

Playbook author needs the open pull requests of a repository, or the one for the current branch, so that a playbook can act on several PRs or find its own.

- **FR:github-pr-list.@action** (P1): Interface: `github-pr-list`
- **FR:github-pr-list.input** (P1):
  - State (string?) — `open`, `closed`, or `all`; defaults to `open`
  - Base (string?) — Only PRs into this branch
  - Head (string?) — Only PRs from this branch
  - Current-Branch (bool?) — Only the PR for the checked-out branch; defaults to `false`
  - Repository (string?) — Repository in 'owner/repo' format; defaults to the current repository
- **FR:github-pr-list.paginate** (P1): Action MUST return every matching PR, not just the first page
- **FR:github-pr-list.current-branch** (P2): Action MUST return an empty list, not fail, when the checked-out branch has no PR
- **FR:github-pr-list.no-shell** (P1): Action MUST run `gh` without a shell, for cross-platform support
- **FR:github-pr-list.output** (P1): PRs (@req FR:$pr-list-item), oldest first

### FR:github-check-run: Check Run Write

Playbook author needs to publish a pass or fail result on a commit so that branch protection can require it.

- **FR:github-check-run.@action** (P1): Interface: `github-check-run`
- **FR:github-check-run.input** (P1):
  - Name (string) — Required. Check name; primary property
  - SHA (string) — Required. Commit to attach the check to
  - Conclusion (string) — Required. `success`, `failure`, or `neutral`
  - Title (string?), Summary (string?) — Shown on the check; Summary defaults to Title
  - Dry-Run (bool?) — Report the check without writing it; defaults to `false`
  - Repository (string?) — Repository in 'owner/repo' format; defaults to the current repository
- **FR:github-check-run.upsert** (P1): Action MUST update the commit's existing check run of that name instead of adding another
  - **FR:github-check-run.upsert.app** (P1): Action MUST update only a check run that GitHub Actions wrote
- **FR:github-check-run.idempotent** (P2): Action MUST skip the write when the existing check run's conclusion and summary already match
- **FR:github-check-run.dry-run** (P2): Action MUST report the check it would write, instead of writing it, when Dry-Run is set
- **FR:github-check-run.token** (P1): Action MUST run `gh` with `CATALYST_CHECKS_TOKEN` as its token when that variable is set
  > - @req FR:config-settings/$config-env
- **FR:github-check-run.no-shell** (P1): Action MUST run `gh` without a shell, for cross-platform support
- **FR:github-check-run.app-token** (P1): Action MUST skip the check run, with no `gh` call, when no GitHub App token is available
  - A GitHub App token is available when `CATALYST_CHECKS_TOKEN` is set or the action runs in GitHub Actions (`GITHUB_ACTIONS` is `true`)
  - A user token cannot write check runs; the merge gates check threads and code owners on their own, so a local run loses nothing
  > - @req FR:config-settings/$config.env.checks-token

### FR:github-pr-gates: Pull Request Merge Policy

Playbook author needs the Autopilot merge policy checked from a pull request's number alone, so that a playbook can hold a PR that breaks a policy gate the standard merge rules don't cover.

- **FR:github-pr-gates.@action** (P1): Interface: `github-pr-gates`
- **FR:github-pr-gates.input** (P1):
  - PR (number) — Required. PR number; primary property
  - Tests (bool?) — Run the repository's tests on the PR's head commit; defaults to `false`
  - Repository (string?) — Repository in 'owner/repo' format; defaults to the current repository
  - Snapshot (object?) — The PR as `github-pr-get` returns it
  - **FR:github-pr-gates.input.snapshot** (P2): Action MUST check the Snapshot it is given instead of reading the PR again
- **FR:github-pr-gates.order** (P1): Action MUST check the gates in the order below and stop at the first failure
- **FR:github-pr-gates.config** (P1): Action MUST read `pullRequests.merge` from `.xe/config/catalyst.json` on the PR's base branch, never its head
  - **FR:github-pr-gates.config.keys** (P1): Action MUST read `excludeRepos` (string[]), `approvalWaiverDays` (map of repository to days), and `strictCheck` (bool)
    > - @req FR:config-settings/$config-merge
  - **FR:github-pr-gates.config.default** (P1): Action MUST treat a missing key as an empty list, an empty object, or `false`
  - **FR:github-pr-gates.config.match** (P2): Action MUST match each repository entry as `owner/repo`, where `*` stands for any owner or any repository
  - **FR:github-pr-gates.config.invalid** (P1): Action MUST fail the gates when the config exists but is not a JSON object
- **FR:github-pr-gates.excluded** (P1): Action MUST fail the gates for a repository on the never-merge list
- **FR:github-pr-gates.code-owners** (P1): Action MUST fail the gates without a human approval when anyone but the author owns a changed file
  > - @req FR:github-pr-get.owned-by-others
  - **FR:github-pr-gates.code-owners.author** (P1): Action MUST pass this gate when no changed file has an owner other than the author
  - **FR:github-pr-gates.code-owners.file** (P1): Action MUST also fail the gates when a changed file's owners did not approve
    > - @req FR:github-pr-get.code-owner-approved
- **FR:github-pr-gates.waiver** (P1): Action MUST skip both code-owner gates for a published PR in a waiver repository inactive for the listed days
  - **FR:github-pr-gates.waiver.activity** (P1): Action MUST count a commit, a review, or a comment by anyone but a bot as activity
    - **FR:github-pr-gates.waiver.activity.ready** (P1): Action MUST count marking the PR ready for review as activity
  - **FR:github-pr-gates.waiver.unread** (P1): Action MUST apply no waiver when it can't read the PR's activity
  - **FR:github-pr-gates.waiver.output** (P1): Action MUST report whether the waiver applied
- **FR:github-pr-gates.required-checks** (P1): Action MUST fail the gates when a required check is pending, failed, cancelled, or skipped
  - **FR:github-pr-gates.required-checks.source** (P1): Action MUST read the required checks from `gh pr checks --required`, never guess
  - **FR:github-pr-gates.required-checks.optional** (P2): Action MUST ignore a skipped check that is not required
  - **FR:github-pr-gates.required-checks.local** (P1): Action MUST skip this gate when `checks` is `local`
    > - @req FR:github-pr-get.local-ci
- **FR:github-pr-gates.tests** (P1): Action MUST run the repository's tests only when Tests is set
  - **FR:github-pr-gates.tests.after-code-owners** (P1): Action MUST run them only after the code-owner gates pass or are waived
  - **FR:github-pr-gates.tests.worktree** (P1): Action MUST run them in a fresh worktree of the head commit
    - **FR:github-pr-gates.tests.worktree.cleanup** (P1): Action MUST remove the worktree after the tests
  - **FR:github-pr-gates.tests.no-token** (P1): Action MUST run the tests without any GitHub token (`CATALYST_CHECKS_TOKEN`, `GH_TOKEN`, `GITHUB_TOKEN`) when it runs in GitHub Actions
    - The token can merge PRs, and the code under test comes from the PR, so it must not read the token
  - **FR:github-pr-gates.tests.install** (P1): Action MUST install dependencies with the repository's own package manager, never creating another manager's lockfile
    - **FR:github-pr-gates.tests.install.yarn-berry** (P1): Action MUST install with `--immutable` instead of `--frozen-lockfile` when the `packageManager` field names Yarn 2 or later
  - **FR:github-pr-gates.tests.fork** (P1): Action MUST fail the gates instead of running a fork PR's code
  - **FR:github-pr-gates.tests.no-shell** (P1): Action MUST run `gh` and `git` without a shell
- **FR:github-pr-gates.playwright** (P1): Action MUST fail the gates when the repository has Playwright tests and they fail or log a console error
  - **FR:github-pr-gates.playwright.detect** (P1): Action MUST treat a repository as having Playwright tests when it has a `playwright.config.*` file or a `@playwright/test` dependency
  - **FR:github-pr-gates.playwright.command** (P2): Action MUST run the `test:e2e`, `e2e`, or `playwright` script, else `npx playwright test`
  - **FR:github-pr-gates.playwright.console** (P1): Action MUST treat a `console.error` or an uncaught page error in the output as a failure
    - **FR:github-pr-gates.playwright.console.titles** (P2): Action MUST skip a line that names a test, marked by Playwright's `›` title separator
- **FR:github-pr-gates.catalyst-check** (P1): Action MUST fail the gates when the repository has `@xerilium/catalyst` installed and `npx catalyst check` returns an error
  - **FR:github-pr-gates.catalyst-check.detect** (P1): Action MUST treat Catalyst as installed when `@xerilium/catalyst` is in the `dependencies` or `devDependencies` of `package.json`
  - **FR:github-pr-gates.catalyst-check.strict** (P2): Action MUST also fail the gates on a warning when `strictCheck` is `true`
- **FR:github-pr-gates.verified** (P1): Action MUST fail the gates with the code `NotVerified` when Tests is not set
  - **FR:github-pr-gates.verified.unrun** (P1): Action MUST fail the gates with the code `NotVerified` when it can't prepare the PR for its tests
- **FR:github-pr-gates.refused** (P1): Action MUST return a failed gate as `Pass: false` with its Gate, Code, and Message, never throw
- **FR:github-pr-gates.output** (P1): Gates result (@req FR:$pr-gates-result)

### FR:github-pr-local-ci: Pull Request Local CI

Playbook author needs the local CI pass comment added when a PR lacks it, so that a playbook resolves a missing comment itself instead of returning a failure.

- **FR:github-pr-local-ci.@action** (P1): Interface: `github-pr-local-ci`
- **FR:github-pr-local-ci.input** (P1):
  - PR (number) — Required. PR number; primary property
  - Dry-Run (bool?) — Report whether it would run, without running or posting; defaults to `false`
  - Repository (string?) — Repository in 'owner/repo' format; defaults to the current repository
- **FR:github-pr-local-ci.needed** (P1): Action MUST do nothing, and say why, unless the check source is `local`, or `remote-local` with CI reporting nothing, and the PR has no local CI pass comment
  > - @req FR:github-pr-get.local-ci
- **FR:github-pr-local-ci.author-only** (P1): Action MUST do nothing unless the signed-in user authored the PR
- **FR:github-pr-local-ci.same-repo** (P1): Action MUST do nothing for a PR whose head is in a fork, so it never runs a fork's code
- **FR:github-pr-local-ci.run** (P1): Action MUST run every `run` step of each CI workflow job that runs on the PR, in order, in a temporary worktree at the PR's head commit, and stop at the first failing step
  - **FR:github-pr-local-ci.run.worktree** (P1): Action MUST remove the worktree when it finishes, whether or not a step failed
  - **FR:github-pr-local-ci.run.step** (P1): Action MUST run each step with `bash -e -c` in the step's `working-directory`, with the workflow, job, and step `env`
  - **FR:github-pr-local-ci.run.own-workflow** (P1): Action MUST NOT run the workflow that runs `catalyst pr`
- **FR:github-pr-local-ci.skipped** (P1): Action MUST skip, and report as skipped, each job that calls another workflow, runs on Windows, or has a `container`, `services`, a `strategy.matrix`, or an `if`, each `uses` step, and each step it can't resolve or run on its own
  - **FR:github-pr-local-ci.skipped.expression** (P1): Action MUST skip a step whose `run` still contains `${{`
  - **FR:github-pr-local-ci.skipped.none** (P1): Action MUST NOT post a pass comment when no step ran, unless no CI workflow runs on the PR
    - **FR:github-pr-local-ci.skipped.none.no-workflow** (P1): Action MUST post a pass comment that says no CI workflow runs on the PR when no workflow job applies to it, so a PR that CI ignores never waits for a comment
  - **FR:github-pr-local-ci.skipped.job** (P1): Action MUST NOT post a pass comment when it skipped a whole job
    - **FR:github-pr-local-ci.skipped.job.empty** (P1): Action MUST treat a job with no step it can run as a skipped job
    - **FR:github-pr-local-ci.skipped.job.report** (P1): Action MUST name each skipped job that kept it from posting the pass comment
- **FR:github-pr-local-ci.pass-comment** (P1): Action MUST post a top-level PR comment that starts with `⚛️ [Catalyst] local CI passed` and names the full head SHA when every step that ran passed
  - **FR:github-pr-local-ci.marker** (P1): Action MUST start the pass comment with the Catalyst comment marker of type `CI`
  - **FR:github-pr-local-ci.pass-comment.head-moved** (P1): Action MUST NOT post the comment when the PR head changed during the run
- **FR:github-pr-local-ci.no-comment-on-fail** (P1): Action MUST NOT post the comment when a step failed, and MUST return the failed step and the tail of its output
- **FR:github-pr-local-ci.dry-run** (P2): Action MUST return what it would run, instead of running or posting, when Dry-Run is set
- **FR:github-pr-local-ci.no-shell** (P1): Action MUST run `gh` and `git` without a shell, for cross-platform support
- **FR:github-pr-local-ci.output** (P1): Local CI result (@req FR:$pr-local-ci-result)

### FR:github-pr-state-get: PR State Read

Agent needs to read a PR's state so that it can continue the work where the last session stopped.

- **FR:github-pr-state-get.@action** (P2): Interface: `github-pr-state-get`
- **FR:github-pr-state-get.input** (P2):
  - PR (number) — Required. PR number; primary property
  - Repository (string?) — `owner/repo`; defaults to the current repository
- **FR:github-pr-state-get.remote** (P1): Action MUST read state through the GitHub API only
  - Rationale: Cloud sessions have no local checkout.
  > - @req FR:common.validation
- **FR:github-pr-state-get.find** (P1): Action MUST select the oldest comment that starts with the marker and comes from a trusted author
  - **FR:github-pr-state-get.find.trusted** (P1): Action MUST trust only an author whose association is `OWNER`, `MEMBER`, or `COLLABORATOR`, or whose account type is `Bot`
- **FR:github-pr-state-get.empty** (P2): Action MUST return an empty open state when the PR has no state comment
- **FR:github-pr-state-get.closed** (P2): Action MUST report status `closed` when the PR is merged or closed
- **FR:github-pr-state-get.output** (P2): State (@req FR:$pr-state), with the comment `id` and `url` when the comment exists
  > - @req FR:common.result-structure

### FR:github-pr-state-set: PR State Write

Agent needs to record what it decided, found, and left open on a PR so that the next session, person, or program can act on it.

- **FR:github-pr-state-set.@action** (P2): Interface: `github-pr-state-set`
- **FR:github-pr-state-set.input** (P2):
  - PR (number) — Required. PR number; primary property
  - Patch (@req FR:$state-patch) — Required. The changes to apply; a patch of `{"status":"closed"}` closes the state
  - Repository (string?) — `owner/repo`; defaults to the current repository
- **FR:github-pr-state-set.remote** (P1): Action MUST write state through the GitHub API only
- **FR:github-pr-state-set.create** (P2): Action MUST create the state comment when the PR has none
  - **FR:github-pr-state-set.create.race** (P2): Action MUST merge its state into the older state comment when another writer created one first
    - **FR:github-pr-state-set.create.race.pointer** (P3): Action MUST replace its own newer comment body with a link to the older comment
- **FR:github-pr-state-set.merge** (P1): Action MUST merge the patch into the current state section by section
  - **FR:github-pr-state-set.merge.items** (P1): Action MUST replace the list item that has the same `id`
    - **FR:github-pr-state-set.merge.items.new** (P1): Action MUST add an item with a new `id` at the end of its section
  - **FR:github-pr-state-set.merge.single** (P2): Action MUST replace the last report, the session, and the last sweep as a whole
  - **FR:github-pr-state-set.merge.keep** (P1): Action MUST leave sections the patch does not name unchanged
- **FR:github-pr-state-set.validate** (P2): Action MUST reject a patch whose `phase`, `owner`, `blockers`, or `lastSweep` does not match `FR:$pr-state`
  - **FR:github-pr-state-set.validate.nowrite** (P2): Action MUST NOT write when it rejects a patch
- **FR:github-pr-state-set.idempotent** (P1): Action MUST NOT edit the comment when the merged state equals the current state
- **FR:github-pr-state-set.revision** (P2): Action MUST increase `rev` by one and set `updated` on each edit
- **FR:github-pr-state-set.concurrency** (P1): Action MUST read the comment again before it edits, and merge again when the comment changed since the first read
  - **FR:github-pr-state-set.concurrency.verify** (P1): Action MUST read the comment after it edits and retry when its revision is not there
  - **FR:github-pr-state-set.concurrency.retry** (P2): Action MUST stop with an error after 3 failed attempts
- **FR:github-pr-state-set.redact** (P1): Action MUST replace secrets in every string with `[REDACTED]` before it writes
  - **FR:github-pr-state-set.redact.shapes** (P1): Action MUST detect these secret shapes:
    - GitHub tokens: `ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`, and `github_pat_`
    - AWS access key IDs: `AKIA` and `ASIA`
    - `Bearer` tokens
    - JWTs
    - Private key blocks
    - The value of a `password`, `passwd`, `secret`, `token`, or `key` assignment
  - **FR:github-pr-state-set.redact.count** (P3): Action MUST return the number of values it redacted
- **FR:github-pr-state-set.size** (P1): Action MUST keep the comment body at or below 60,000 characters
  - **FR:github-pr-state-set.size.order** (P2): Action MUST shorten in this order until the body fits: last report detail, resolved threads, resolved blockers, done follow-ups, oldest decisions
  - **FR:github-pr-state-set.size.keep** (P1): Action MUST NOT remove the marker, the session, open threads, open blockers, or open follow-ups
  - **FR:github-pr-state-set.size.fail** (P2): Action MUST stop with an error when the body still does not fit
  - **FR:github-pr-state-set.size.mark** (P3): Action MUST set `truncated` to the number of items it shortened or removed
- **FR:github-pr-state-set.close** (P2): Action MUST set status `closed` when the PR is merged or closed, or when the patch sets status `closed`
  - **FR:github-pr-state-set.close.keep** (P1): Action MUST NOT delete a state comment
- **FR:github-pr-state-set.output** (P2): State (@req FR:$pr-state) as written, with the comment `id`, `url`, `changed` (boolean), and `redacted` (number)

### FR:errors: Error Handling

Playbook author needs graceful failure handling and actionable error messages so that GitHub operation failures are diagnosable and recoverable.

- **FR:errors.graceful-failure** (P2): All GitHub actions MUST handle failures gracefully
  > - @req FR:error-handling/catalyst-error
  - Map underlying errors to playbook-specific CatalystError codes
  - Error codes MUST follow pattern: `{Action}{ErrorType}`
  - Examples: `GitHubIssueCreateAuthenticationFailed`, `GitHubPRCreateNotFound`

- **FR:errors.actionable-messages** (P2): All error messages MUST include actionable guidance
  - Authentication errors: Provide steps to authenticate with GitHub CLI
  - Not found errors: Explain what resource wasn't found
  - Permission errors: Explain required permissions
  - Network errors: Suggest checking connectivity

- **FR:errors.output-too-large** (P1): Actions MUST report `gh` output over the limit as its own error, not a network error
  - Error code: `{Action}OutputTooLarge`
  - Message: states that `gh` output exceeded the buffer limit; guidance: reduce the data requested or report a Catalyst bug

- **FR:errors.access-validation** (P2): System MUST validate GitHub access before operations
  - Check authentication status before operations
  - Provide clear guidance if not authenticated or access denied

### FR:gitignore-edit: Gitignore Section Editing

Playbook author needs to add or remove patterns within a named section of a `.gitignore` file so that workflows can manage groups of related patterns (build outputs, generated artifacts, IDE caches) without disturbing other sections or duplicating entries.

- **FR:gitignore-edit.@action** (P1): Interface: `gitignore-edit`
- **FR:gitignore-edit.input** (P1):
  - Path (string) — Target `.gitignore` file path; supports template interpolation; primary property
  - Header (string) — Required. Section header (without leading `#`) under which the action's add/remove operations apply
  - Add (string[]?) — Patterns the section MUST contain
  - Remove (string[]?) — Patterns the section MUST NOT contain
- **FR:gitignore-edit.section-model** (P1): A section starts at `# {Header}` (case-insensitive match against the header text after `#`) and ends at the first of: next `#` comment line, blank line, or EOF
  - Lines inside the section between the header and the terminator are the section's patterns
  - Removing all patterns from a section MUST also delete the header line
- **FR:gitignore-edit.add** (P1): For each pattern in Add not already present in the matched section, append the pattern to the section. Atomic write is inherited from file-write.
  > - @req FR:playbook-actions-io/file.write-action.atomic-write
  - If the section does not exist, create it: write `# {Header}\n` followed by each Add pattern on its own line
  - If file does not exist, create it with the new section as its only contents
- **FR:gitignore-edit.remove** (P1): For each pattern in Remove present in the matched section, delete the matching line from the section
  - Removing a pattern that is NOT present in the section MUST be a no-op (idempotent)
  - When the section becomes empty as a result, delete the header line as well
- **FR:gitignore-edit.idempotent** (P1): When no Add patterns are missing AND no Remove patterns are present, the action MUST be a no-op (no write, file unchanged)
- **FR:gitignore-edit.errors** (P2): Action MUST surface failures via CatalystError. File-write error mapping is inherited from file-write.
  > - @req FR:error-handling/catalyst-error
  > - @req FR:playbook-actions-io/file.write-action.error-handling
  - File-write errors (FilePermissionDenied, FileInvalidPath, FileDiskFull) propagate as-is
  - Missing Path → `GitignoreEditConfigInvalid`
  - Missing Header → `GitignoreEditConfigInvalid`
  - Both Add and Remove missing/empty → `GitignoreEditConfigInvalid`
- **FR:gitignore-edit.output** (P1): Object with Path (string), Bytes-Written (number, 0 when no-op), Changed (bool — `true` if file was written, `false` if no-op)

### Non-functional Requirements

**NFR:performance**: Performance

- **NFR:performance.validation-speed**: Action configuration validation MUST complete in <10ms
- **NFR:performance.operation-speed**: GitHub operations SHOULD complete within 5 seconds under normal conditions
- **NFR:performance.timeouts**: System MUST enforce reasonable timeouts to prevent hanging

**NFR:reliability**: Reliability

- **NFR:reliability.no-token-leakage**: GitHub actions MUST NOT leak sensitive data (tokens) in error messages
- **NFR:reliability.actionable-errors**: Error messages MUST include actionable guidance for all error scenarios
- **NFR:reliability.resource-cleanup**: System MUST properly clean up resources on failure

**NFR:security**: Security

- **NFR:security.no-token-logging**: System MUST never log or expose authentication tokens
- **NFR:security.input-validation**: System MUST validate all user inputs before execution
- **NFR:security.no-sensitive-errors**: Error messages MUST NOT include sensitive information

**NFR:pr-state**: PR State

- **NFR:pr-state.size**: PR state actions MUST keep the comment under GitHub's 65,536-character comment limit
- **NFR:pr-state.secrets**: PR state actions MUST NOT log the patch or the state body
  > - @req NFR:security.no-token-logging

## Data Model

- **FR:$pull-request** (P1): **`PRSnapshot`** — A pull request's live state
  - `number` (int), `title` (string), `url` (string), `author` (string) — Author login
  - `isDraft` (bool)
  - `state` (string)
    - Allowed: `OPEN`, `CLOSED`, `MERGED`
  - `headSha` (string), `headRef` (string), `baseRef` (string)
  - `labels` (string[]), `assignees` (string[])
  - `reviews` ({ `author` (string), `state` (string), `bot` (bool) }[]) — Latest review per reviewer
  - `checks` ({ `name` (string), `state` (string) }[]) — Latest run per check
    - Allowed state: `pass`, `fail`, `pending`, `skip`
  - `threads` ({ `resolved` (bool), `comments` ({ `author` (string), `body` (string) }[]) }[]) — Every review thread
  - `changedFiles` (string[])
  - `codeOwners` (string[]) — Users other than the author who own the changed files, per `CODEOWNERS`; teams are left out
  - `codeOwned` (bool) — `true` when `CODEOWNERS` covers a changed file
  - `codeOwnersConfigured` (bool) — `true` when a `CODEOWNERS` file has at least one owner rule
  - `codeOwnedByOthers` (bool) — Per FR:github-pr-get.owned-by-others
  - `mergeable` (string), `mergeStateStatus` (string) — As GitHub reports them
  - `reviewDecision` (string) — As GitHub reports it; empty when the repository sets no review rule
  - `approved` (bool) — Per FR:github-pr-get.approved
  - `reviewRequired` (bool) — Per FR:github-pr-get.review-required
  - `pendingCodeOwners` (string[]) — Per FR:github-pr-get.pending-code-owners
  - `checksFailed` (bool) — A check on the head commit failed
  - `checksPassed` (bool) — Per FR:github-pr-get.checks-passed
  - `checksBlocking` (string[]) — Per FR:github-pr-get.checks-blocking
  - `changesRequested` (bool) — Per FR:github-pr-get.changes-requested
  - `codeOwnerApproved` (bool) — Per FR:github-pr-get.code-owner-approved
  - `threadsUnresolved` (int)
  - `threadsAwaitingAuthor` (int) — Per FR:github-pr-get.awaiting-author
  - `viewer` (string) — Signed-in GitHub user login; empty per FR:github-pr-get.viewer
  - `authoredByViewer` (bool) — The signed-in user authored the PR, ignoring case
  - `workflowToken` (bool) — Per FR:github-pr-get.workflow-token
  - `labeledBy` (Record<string, string>) — Per FR:github-pr-get.labeled-by; label name to login
  - `hashCommands` (Record<string, Record<string, { `url` (string), `at` (string) }>>) — Per FR:github-pr-get.hash-commands; lowercase hashtag without `#`, then user login, to the latest comment that holds it
  - `latestHashCommands` (Record<string, { `user` (string), `url` (string), `at` (string) }>) — Per FR:github-pr-get.hash-commands.latest; lowercase hashtag without `#` to the latest comment from anyone that holds it
  - `authorCommentedAt` (string) — Per FR:github-pr-get.author-commented; empty when the author hasn't commented
  - `labelsRemovedAt` (Record<string, string>) — Per FR:github-pr-get.labels-removed; label name to time
  - `readyAt` (string) — Per FR:github-pr-get.ready-at; empty when never marked ready
  - `baseGone` (bool) — Per FR:github-pr-get.base-gone
  - `headLongLived` (bool) — Per FR:github-pr-get.head-long-lived
  - `sameRepository` (bool) — Per FR:github-pr-get.same-repository
  - `skippedChecks` (string[]) — Per FR:github-pr-get.skip-checks.report
  - `checkSource` (string) — `local` or `remote`, per FR:github-pr-get.local-ci
  - `localCiUrl` (string) — The local CI pass comment counted, per FR:github-pr-get.local-ci.output; empty when none or when `remote`
  - `loopReview` (bool) — Per FR:github-pr-get.loop-review
  - `loopPassUrl` (string) — Per FR:github-pr-get.loop-review.pass; empty when none

- **FR:$pr-list-item** (P1): **`PRListItem`** — One pull request in a list
  - `number` (int), `title` (string)
  - `headRef` (string) — Head branch name
  - `baseRef` (string) — Base branch name
  - `state` (string)

- **FR:$pr-merge-result** (P1): **`PRMergeResult`** — The outcome of `github-pr-merge`
  - `merged` (bool)
  - `code` (string?) — Why the merge was refused; set only when not merged
    - Allowed: `PullRequestNotOpen`, `PullRequestNotPublished`, `PullRequestHeadChanged`, `PullRequestChecksNotPassing`, `PullRequestNotCodeOwnerApproved`, `PullRequestChangesRequested`, `PullRequestHasUnresolvedThreads`, `PullRequestNotMergeable`, `PullRequestMergeFailed`, `PullRequestHeld`, `PullRequestWouldMerge`
  - `message` (string?) — Friendly explanation; set only when not merged

- **FR:$pr-local-ci-result** (P1): **`PRLocalCIResult`** — The outcome of `github-pr-local-ci`
  - `ran` (bool) — At least one step ran
  - `passed` (bool?) — Every step that ran passed; set only when `ran`
  - `reason` (string?) — Why nothing ran, or why a pass posted no comment
  - `failedStep` (string?) — Job and step that failed
  - `outputTail` (string?) — The end of the failed step's output
  - `commentUrl` (string?) — The comment posted; empty when none
  - `skipped` (string[]) — Each job and step not run, with why

- **FR:$pr-gates-result** (P1): **`PRGatesResult`** — The outcome of `github-pr-gates`
  - `pass` (bool)
  - `gate` (string?) — The gate that failed; set only when not passed
    - Allowed: `excluded`, `config`, `code-owners`, `required-checks`, `playwright`, `catalyst-check`, `verified`
  - `code` (string?) — Why the gate failed
    - Allowed: `RepositoryExcluded`, `MergeConfigInvalid`, `CodeOwnerApprovalMissing`, `RequiredCheckNotPassing`, `PlaywrightFailed`, `CatalystCheckFailed`, `ForkNotRun`, `NotVerified`
  - `message` (string?) — Friendly explanation; set only when not passed
  - `waived` (bool) — `true` when the approval waiver applied

- **FR:$pr-state** (P1): **`PrState`** — The working state of one pull request.
  - `v` (int) — Format version. Allowed: 1
  - `rev` (int) — Revision; starts at 0 for an empty state
  - `status` (string) — Allowed: open, closed. Default: open
  - `updated` (string?) — ISO 8601 time of the last edit
  - `truncated` (int?) — Items shortened or removed by the last edit
  - `rollout` (string?) — Repository path of the rollout file that holds the run state, in a Catalyst repo
  - `decisions` (StateItem[]) — Choices made on the PR, with the reason in `text`
  - `threads` (StateItem[]) — Review threads and questions; `status` open or resolved
  - `blockers` (StateItem[]) — What stops the PR; `status` open or resolved
  - `followUps` (StateItem[]) — Work left for later; `status` open or done
  - `report` (Report?) — The last report a session gave
  - `session` (Session?) — The last session that wrote the state
  - `phase` (string?) — The step the PR is in. Allowed: review, update, waiting, ready
  - `owner` (string?) — Opaque ID of the agent or person who acts next; Validation: 1-100 characters, never a local path, user name, or email
  - `lastSweep` (LastSweep?) — The last sweep pass over the PR
  - Validation: unknown fields are allowed and kept
- **FR:$state-item** (P1): **`StateItem`** — One entry in a list section.
  - `id` (string) — Stable key the caller picks, unique in its section; Validation: 1-100 characters
  - `text` (string) — Human-readable entry
  - `status` (string?) — Allowed: open, resolved, done. Default: open
  - `url` (string?) — Link to the thread, issue, or commit
- **FR:$report** (P2): **`Report`** — The last report a session gave.
  - `summary` (string) — One-line result
  - `detail` (string?) — Full report; removed first when the body is too large
  - `at` (string) — ISO 8601 time
- **FR:$session** (P1): **`Session`** — The session that wrote the state.
  - `id` (string) — Opaque session ID; never a local path, user name, or email
  - `kind` (string) — Allowed: local, cloud
  - `url` (string?) — Link to the session, when it has one
  - `at` (string) — ISO 8601 time
- **FR:$last-sweep** (P2): **`LastSweep`** — One sweep pass over a PR.
  - `at` (string) — ISO 8601 time
  - `outcome` (string) — Allowed: reviewed, updated, clean, skipped, blocked
  - `head` (string?) — Full SHA of the PR head the pass saw
- **FR:$state-patch** (P1): **`StatePatch`** — The changes a caller applies.
  - `decisions`, `threads`, `blockers`, `followUps` (StateItem[]?) — Items to add or replace
  - `report` (Report?) — Replaces the last report
  - `session` (Session?) — Replaces the session
  - `phase`, `owner` (string?) — Replace the same field
  - `lastSweep` (LastSweep?) — Replaces the last sweep
  - Validation: any other field replaces the same field in the state, except `v`, `rev`, `updated`, and `truncated`, which the writer owns

## Architecture Constraints

- **Moves to Arc in 0.5**: This feature moves to Arc in 0.5. The PR state actions and data model move with it.

## External Dependencies

- **Node.js >= 18**: Runtime environment
- **GitHub API access**: Authentication and network connectivity to GitHub
