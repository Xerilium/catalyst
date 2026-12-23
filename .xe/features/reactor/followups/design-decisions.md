# Design Decisions: Reactor Suggested tasks

## Sessions report suggested tasks; Reactor starts them

- **Decision**: A session ends its report with one `REACTOR-FOLLOWUP: {repo, kind, title, brief}` line per item, like `REACTOR-QUESTION`. Reactor parses the lines, lists them, and starts a fresh session per item.
- **Date**: 2026-12-23
- **Why**: A session under the guard cannot start a session. A structured line needs no new channel and works in a cloud run. The owner no longer leaves PR comments that ask the sweeper to start separate work.
- **Rejected**:
  - Letting the session open the issue or PR itself. It would widen the guard for every run.
  - Parsing free text in the report. It breaks on a wording change.
- **Evidence**: `FR:reactor/sweep-driver/decision.rebase.ask`, `FR:reactor/sweep-driver/run.followups`.

## Extends the suggested task items already saved to the PR context

- **Decision**: The Suggested tasks section of the PR context stays the store the owner reads. This feature adds structure, a stable id, and a start action to it.
- **Date**: 2026-12-23
- **Why**: Items are already saved as text. One place avoids two lists of the same thing.
- **Rejected**: A second list with no link to the context comment.
- **Evidence**: `FR:reactor/sweep-driver/context.comment`.

## Approval is one click; auto-start is narrow and off by default

- **Decision**: Each suggested task waits for `Start`. With `queue.followups.auto` on `safe`, only same-repo `pr` suggested tasks that open a draft start by themselves, at most one per source PR and 3 per hour. Other repos, the Catalyst repo, issues, and `catalyst-fix` never start by themselves.
- **Date**: 2026-12-23
- **Why**: A session finds these items on its own judgment, and a loop of sessions that create PRs costs capacity and review time. A draft in the same repo is cheap to close. Another repo or Catalyst core has a wider blast radius and needs a person.
- **Rejected**:
  - Auto-start for sister repos. A wrong item lands in a repo the owner is not looking at.
  - Auto-start by default. The owner turns it on once they trust the reports.
  - Suggested tasks that start suggested tasks. They would grow with no owner in the loop (`FR:start.session.nospawn`).

## Repo allow-list comes from Reactor's known repos

- **Decision**: A target repo is allowed when it is the repo of the PR, a known repo of Reactor, or the Catalyst repo. Host enforces it; the prompt never widens it.
- **Date**: 2026-12-23
- **Why**: A report is agent output and can name any repo. The known repos are the ones the owner already chose.
- **Rejected**: Any repo the owner can reach with `gh`. A prompt injection in a PR could point work at a private repo.
- **Evidence**: `FR:reactor/queue/policy.repos`.

## Fresh session, same guard, same cap

- **Decision**: Each suggested task runs with no source context, in a worktree of the target repo, through `/catalyst:fix`, `/catalyst:change`, or `/catalyst:create`, under the usual deny list and hook. It counts in the session limit and run cap, shows in Monitoring and History, and links back from the source PR.
- **Date**: 2026-12-23
- **Why**: The source session is deep in one PR and carries its assumptions. The brief states the finding once. Reusing the guard and governor adds no new way to bypass them.
- **Rejected**: A separate runner or a looser guard for suggested tasks.
- **Evidence**: `FR:reactor/sweep-driver/switch.never`, `FR:reactor/sweep-driver/governor.sessions`.

## Idempotency by stable id and a tracking marker

- **Decision**: The id comes from repo, kind, and normalized title, and is kept in `~/.xe/reactor/followups.json`. The session writes `<!-- reactor-followup:{id} -->` in what it creates. A restart never restarts a `Queued`, `Running`, or `Done` item; a `Running` item with no session becomes `Failed`.
- **Date**: 2026-12-23
- **Why**: Reports repeat across reruns and PRs. A restart must not start a duplicate PR. The marker lets Reactor see work that exists even if its own file is lost.
- **Rejected**: Dedupe by title in the target repo alone. It misses a renamed item and cannot tell Reactor's work from the owner's.

## Missing repo is cloned into the cache area

- **Decision**: When the target repo has no checkout, Host clones it into `~/.xe/reactor/repos/{owner}/{repo}` and then starts the session. A failed clone fails the suggested task with a plain cause.
- **Date**: 2026-12-23
- **Why**: The sweep driver already uses the cache clone for repos with no owner checkout. The owner's checkout is never touched.
- **Evidence**: `FR:reactor/sweep-driver/run.worktree.repo`.

## Owner suggested tasks from the Comment box skip approval and are never deduped silently

- **Decision**: The Comment box offers `Start suggested task` with a repo picker and a kind picker; the comment text is the brief. Reactor posts the comment with the Reactor prefix, then starts the fresh session. No approval click is needed, and the auto setting does not apply. A match shows with `Start anyway` and `Cancel`. The allow-list still applies.
- **Date**: 2026-12-23
- **Why**: The owner's click is the approval. Merging their request away in silence would look like Reactor ignored them. The allow-list stays because it guards the repo, not the intent.
- **Rejected**:
  - Routing the owner's suggested task through the waiting list. It adds a second click for an explicit request.
  - Letting the owner name any repo. The allow-list is one rule for both sources.
- **Evidence**: `FR:reactor/board-page/act.comment`, `FR:reactor/sweep-driver/context.comment.prefix`.
