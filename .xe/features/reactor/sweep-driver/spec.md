---
id: reactor/sweep-driver
title: Reactor Sweep Driver
description: Runs the pending AI actions on its own within a capacity budget, with a registry, a gauge, and a monitoring view.
dependencies:
  - reactor/actions
  - reactor/github-connection
  - reactor/queue
  - reactor/queue-feed
---

<!-- markdownlint-disable single-title -->

# Feature: Reactor Sweep Driver

## Purpose

Let Reactor run the agent work itself: it runs each AI action the owner asks for at once, sweeps the PRs that need it in the background while Auto-sweep is on, keeps the work inside a capacity budget, and shows what runs and where. Each run is an ephemeral session in its own worktree. A run never merges by hand, takes a PR out of draft, or adds Autopilot.

## Scenarios

### Auto-sweep and the queue

These two controls are apart. Every other requirement agrees with them.

- **FR:auto.role** (P0): The PR list MUST refresh at start-up and on schedule, with no setting; Auto-sweep On or Off MUST decide only whether a refresh queues new work
- **FR:queue.refresh** (P0): A manual Refresh MUST rebuild the queue with Auto-sweep on or off
  - **FR:run.threads** (P0): After a sweep run, Host MUST read the PR itself and queue one more pass for each head while threads stay open on a PR of the owner
- **FR:queue.process** (P0): From start-up, Host MUST start each queued item as soon as a session slot is free, with Auto-sweep on or off
  - **FR:queue.process.waits** (P0): A PR with a cooldown or a retry wait MUST NOT be queued until the wait ends
  - **FR:queue.process.holds** (P0): Only capacity, Pause, Stop and save, a quit, and a cause shown as a notice MAY delay a queued item
- **FR:queue.pause** (P0): Pause of the queue MUST start nothing new, let each run finish, and hold until Resume, across quit and restart; turning Auto-sweep off or on MUST NOT change it

### FR:switch: Turn background sweeps on or off

Project Maintainer needs one switch for Auto-sweep, the background sweeps, so that no sweep starts on its own until the owner allows it.

- **FR:switch.@http** (P1): Interface: HTTP on the loopback address
  > - @req FR:reactor/queue-feed/fresh.@http
  - **FR:switch.@http.get** (P1): `GET /api/driver` answers the switch, the run state, and the capacity (`FR:$driver-view`)
  - **FR:switch.@http.pause** (P1): `POST /api/driver/pause` and `POST /api/driver/resume` set the run state
- **FR:switch.config** (P1): Host MUST read the switch from the policy key `queue.agent.auto`, which keeps its name from when the switch was called Auto-run
  - **FR:switch.config.default** (P1): Host MUST treat a missing key as off
  - **FR:switch.config.file** (P1): Host MUST keep all driver settings in the user-level file `~/.xe/config/reactor.json`
    > - @req FR:reactor/queue-feed/fresh.config.user
- **FR:switch.state** (P1): Host MUST show one state of the queue: `running`, `paused` (by the owner, or by the driver itself), or `waiting` (for capacity, a check, or another host that runs the driver), with the reason; the page names `waiting` `Waiting for capacity`
  - **FR:switch.state.who** (P1): Host MUST answer who paused (`owner`, or `unknown` for a pause an older build saved with no reason) and what holds new runs (`load`, `check`, `lock`, `cause` for a systemic cause (`FR:breaker.fatal`), or `stop` while the host quits); only the owner pauses Auto-sweep
  - **FR:switch.state.check** (P1): Host MUST hold new runs with the hold `check` and the reasons of the failed required checks while a required check of `FR:preflight.check` fails, from a check it keeps fresh at start, every 60 seconds, and on each `GET /api/driver/preflight`
  - **FR:switch.state.persist** (P2): Host MUST keep the pause flag in `~/.xe/reactor/driver.json` across restarts
  - **FR:switch.state.pause** (P1): Host MUST start or resume no background sweep and no retry while paused, MUST let each run that goes finish, and MUST still run the first try of each request the owner asks for
    - **FR:switch.state.keep** (P1): Host MUST NOT stop a run that is going when the owner pauses
- **FR:switch.never** (P1): Host MUST NOT let a run merge by hand, take a PR out of draft, add or remove a label, or push to the default branch
  - **FR:switch.never.review-request** (P0): A run MUST NOT request or re-request a review; only the owner does, in Reactor
  - **FR:switch.never.prompt** (P1): Host MUST keep these rules out of the prompt, which is the command alone, and MUST refuse those steps by the tool lists and the guard (`FR:switch.never.tools`, `FR:switch.never.hook`), because Catalyst owns the rules of a run
  - **FR:run.trailer** (P1): Every run MUST end each commit message with exactly one `Co-authored-by: Catalyst Reactor <catalyst-noreply@xerilium.com>` line in place of a `Catalyst AI` line: a run on this computer MUST get it in `CATALYST_DRIVER_TRAILER` in its environment, and a cloud run in its prompt
  - **FR:switch.never.curl** (P1): The deny list MUST refuse a curl or wget to a GitHub API host, with or without a header, and MUST NOT refuse a header sent to the app under test
  - **FR:switch.never.owner-only** (P0): A run and a chat MUST NOT delete a repo or change its visibility, run `gh secret`, `gh release`, or `gh gist`, publish a package, or pipe text into a shell
  - **FR:switch.never.tools** (P1): Host MUST pass every run a deny list that refuses a merge, a push to the default branch, a plain force push, `gh pr ready`, any label change, `gh label` writes, and any `gh api` call that merges, readies, or labels, with the guard hook (`FR:switch.never.hook`) as the exact check
  - **FR:run.refused** (P1): A step that the permission system or the guard refuses MUST NOT end the run: the agent gets the reason and goes on, and the run ends by its own result; a run that was refused 8 steps MUST be stopped and ended as failed, and its error MUST say in one plain sentence that the AI session kept trying steps Reactor does not allow, with no command, tool, or script in it
    - ~~**FR:run.refused.first**~~: [deprecated: FR:run.refused] Host stopped a run at its first refused step
    - **FR:run.refused.noretry** (P0): A run that was refused a step MUST NOT be tried again: no retry of a request, no resolve wait or higher effort, no rerun; the work is not claimed again until the doctor recorded a fix (`FR:doctor.refused`)
    - **FR:run.refused.soft** (P0): The instructions of a run MUST say not to try the steps that Reactor does itself (a label change, a workflow start)
  - ~~**FR:release**~~: [deprecated: FR:handoff.hold] Driver MUST start no automatic work (worklist, status update, or a request no one asked for) on a PR whose turn is another person's (a row with `assignee`)
  - **FR:handoff.hold** (P1): Driver MUST start no automatic work (worklist, status update, or a request no one asked for) on a PR the owner handed off (a row with `handedOff`); a GitHub assignee alone MUST NOT skip, stop, or hold any work
  - ~~**FR:release.handoff**~~: [deprecated: FR:handoff.stop] When the PR goes to another person, by a hand-off or a new assignee on GitHub, Driver MUST stop its runs as Stop does and drop the requests, comments, resolves, and reruns that exist then, also when the change happened while Reactor was closed
  - **FR:handoff.stop** (P1): When the owner hands a PR off, Driver MUST stop its runs as Stop does and drop the requests, comments, resolves, and reruns that exist then, also when the change happened while Reactor was closed
  - **FR:release.asked** (P1): Driver MUST run a request the owner makes on a PR that is already handed off, also after a restart
  - **FR:release.unheld** (P1): Driver MUST either start a queued action of the owner or show the real reason it waits, and a new ask by the owner MUST clear its used tries, cooldowns, and park
  - **FR:bot.rebase** (P1): For a conflict on a bot PR (an author that ends in `[bot]`), Driver MUST first ask the bot to rebase with its own command and the owner's token, MUST start the AI resolve only when the PR still conflicts after the wait or the bot cannot be asked, and MUST write a History entry for each step
    - **FR:bot.rebase.check** (P1): After the ask Driver MUST read the PR from GitHub every minute for 10 minutes and stop at once when the PR no longer conflicts or is closed; it MUST start the AI resolve only when the last read says `CONFLICTING`, and when GitHub could not say, it MUST start none and write a History entry, since the next status check asks again
    - **FR:bot.rebase.gate** (P1): Driver MUST ask only `dependabot[bot]` and `renovate[bot]` to rebase, not any account whose name ends in `[bot]`
    - **FR:bot.rebase.persist** (P1): Driver MUST save the wait for a bot in its state file and keep it across a restart, so a restart never asks a bot to rebase twice
  - **FR:release.wip** (P2): A run that Driver releases ends as Stop does, and the WIP label that Reactor added comes off while a label that was there before stays
  - **FR:switch.never.hook** (P1): Host MUST enforce the deny list with a `PreToolUse` hook that checks each Bash command and the script that an `npm`, `pnpm`, or `yarn` script command runs; the hook MUST also refuse a change by `Edit`, `Write`, `MultiEdit`, or `NotebookEdit` to a file outside the working folder of the run
  - **FR:switch.never.hook.hardening** (P0): The hook MUST resolve symlinks before it checks a path, MUST refuse a push to the real default branch of the repo (main and master only when it is unknown), a `gh alias`, `eval`, any read of the GitHub token, and a denied command inside a `bash -c` or `sh -c` string; it MUST also read each command with quotes and backslashes removed, accept options before the git verb, and refuse a push of every ref or a glob refspec, a graphql query it cannot read, a workflow or Claude session start, a git config, alias, or remote change, and any read of the environment or a credential file
    - **FR:switch.never.hook.alternative** (P1): The refusal of the hook MUST give the rule and MUST tell the agent to go another way, or to leave the step out and say so, and not to retry it
    - **FR:switch.never.hook.heredoc** (P0): The body of a quoted heredoc that goes to a program that is no shell is data: the hook MUST NOT read it as shell when the program only stores or sends it (`cat`, `tee`, `gh`, `git`, `jq`), and MUST NOT apply the shell syntax rules (`eval`, alias, function) to it when an interpreter reads it (`node`, `python`, `ruby`, `perl`), whose other rules stay; a heredoc with an unquoted delimiter, one that a shell reads, one whose output is run, and any heredoc in a command that also starts a shell MUST be checked whole
    - **FR:switch.never.hook.closed** (P0): The hook MUST fail closed: a missing Node.js, a crash, or input it cannot read MUST block the step
      - **FR:switch.never.hook.writes** (P0): The hook MUST refuse a Bash command that writes (a redirect, `tee`, `cp`, `mv`, `rm`, `ln`) outside the working folder and the temp folders, or that writes to a target it cannot read, and MUST always refuse a write to the Reactor data folder and its hooks, except inside the working folder
    - **FR:switch.never.hook.enabled** (P0): The settings Host passes a run and a chat MUST set `disableAllHooks` to false, so no other settings file turns the hook off
  - **FR:switch.worktree** (P0): Host MUST start a resolve, assist, or comment run in its own folder of the PR branch with the permission prompt skipped (`--permission-mode bypassPermissions`) while the deny list (`FR:switch.never.tools`) and the hook still refuse; a review and a sweep keep the tool list they had
  - **FR:switch.memory** (P1): The hook MUST allow a file change in `~/.claude/projects/{slug of the run folder}`, the memory folder of the session itself, and MUST refuse every other path outside the run folder, except as `FR:switch.scratchpad` says
  - **FR:switch.scratchpad** (P2): The hook MUST allow a file change in a session scratchpad, `/tmp/claude-{uid}/.../scratchpad`, after it resolves links
  - **FR:switch.untrusted** (P0): A PR is untrusted unless it is in the repo itself and the signed-in owner wrote it or took it over; any doubt is untrusted. A run or a chat on an untrusted PR MUST NOT run code of the PR by itself
    - **FR:switch.untrusted.tools** (P0): A run on an untrusted PR MUST get only a read-and-report tool list, with no bare `Bash`, `Edit`, or `Write` and no added tool of the owner or the doctor, and MUST run with the permission mode `default`; the guard MUST refuse a `gh api` write other than a comment, a review, a reply, or a reaction
      - **FR:switch.untrusted.tools.hook** (P0): The guard MUST refuse every tool and command off the list, whatever allow rules the user has, every `gh` or `jq` flag it does not know, and any form that sends a file or a variable out, reaches another host, or runs a program from a file
      - **FR:switch.untrusted.tools.guide** (P1): A run on an untrusted PR MUST be told the path of the review playbook Reactor ships, so it does not run the review skill
    - **FR:switch.untrusted.tools.note** (P1): Page MUST give the Sweep and Assist items of a PR the owner did not write the hint `AI reviews and comments only. Assign to me to let it change code.` on the item, with no text block in a menu or a card
      - **FR:switch.untrusted.tools.read** (P0): On an untrusted PR the guard MUST refuse a `git` command that does not only read (`status`, `log`, `diff`, `show`, `blame`, `grep`, `ls-files`, `ls-tree`, `cat-file`, `rev-parse`, `rev-list`, `merge-base`, `shortlog`, `describe`), and the write flags of `git` and `find`
    - **FR:switch.untrusted.settings** (P0): Its agent MUST load the user settings only, with no project or local settings and no MCP configuration from a file
    - **FR:switch.untrusted.install** (P0): Host MUST NOT install or build in its folder, and MUST run only the Catalyst that ships with Reactor there; a live server MUST NOT start for it
    - **FR:switch.untrusted.pm** (P0): The guard MUST refuse `npm`, `npx`, `pnpm`, `pnpx`, `yarn`, `bun`, `bunx`, and `corepack`
    - **FR:switch.untrusted.base** (P1): For an untrusted PR, a status update and the merge step MUST run the Catalyst that ships with Reactor in a checkout of the default branch of the repo, never in a checkout of the PR head, so no playbook or config of the PR is read
    - **FR:switch.untrusted.catalyst** (P1): The guard MUST refuse a `catalyst` command other than `catalyst pr report` in a run on an untrusted PR
    - **FR:switch.untrusted.bots** (P1): A PR of a known bot that the owner took over MUST count as trusted when its head branch is in the same repo
    - **FR:switch.untrusted.takeover** (P0): `Assign to me` MUST take over the PR of anyone whose head branch is in the same repo, and a taken-over PR MUST count as trusted, so AI may change and run its code
    - **FR:switch.untrusted.unknown** (P1): The host MUST try the ownership read twice, and when both fail MUST fail the work, say that it could not check who wrote the PR, and allow a retry
    - **FR:switch.untrusted.instructions** (P2): A run on an untrusted PR of the same repo MUST get the `CLAUDE.md` of the default branch as instructions
  - **FR:doctor** (P0): Reactor MUST find the cause of a failure of its own, such as a refusal of a step, a rebase or prep failure, a session crash, a stall, or a loop of cancels, before a person looks at it; a question about the content of a PR is no such failure
    - **FR:doctor.known** (P0): Step 1 MUST classify by known signature and apply the known-safe fix by itself: a refusal of a file tool or a command that the deny list does not forbid adds that tool to the file `runtime.json` under `~/.xe/reactor` and turns on the skipped prompt in the folder of a run; Host MUST log `driver.doctor` with the signature, the action, and the result The doctor MUST NOT turn on the bypass of the permission prompt (`doctor.nobypass`).
    - **FR:doctor.never** (P0): The doctor MUST NOT change the deny list (merge, ready, labels, a push to the default branch, a plain force push), a secret, a sign-in, or the code of Reactor; a refusal by the guard fixes nothing and asks nothing: the agent gets the reason and goes on
    - **FR:doctor.nobypass** (P0): The doctor MUST NOT turn the permission bypass on by itself; a fix of a verdict changes only the allow list
    - **FR:doctor.ai** (P1): For an unknown signature Host MUST start one AI session in the Reactor folder with the tools `Read`, `Grep`, and `Glob` only, no shell, no edit, no web, and no write to GitHub, which reads the logs, `runs.json`, the transcript of the failed run, and the config, and ends with one `REACTOR-VERDICT-JSON:` line: the cause, the evidence, and one fix or one question
    - **FR:doctor.fix.set** (P0): Host MUST apply a fix of a verdict only from this set: allow `Edit`, `Write`, `MultiEdit`, `NotebookEdit`, or `Bash` in the folder of a run, raise the effort to `medium`, `high`, `xhigh`, or `max`, retry, clear a cooldown or park, or read the board again; a verdict that asks for anything else MUST be refused and become one question
    - **FR:doctor.bound** (P1): Host MUST start at most one doctor session for each signature in an hour, and one at a time
    - **FR:doctor.slot** (P1): The doctor session MUST start only when no work waits and none runs; a known fix of step 1 uses no session
    - **FR:doctor.history** (P1): Each action of the doctor MUST write one History entry that names it, such as `Doctor: allowed \`Edit\` in the folder of a run after 3 refusals`
    - **FR:doctor.refused** (P0): After a refused run the doctor MUST decide first; when it applied a fix, the work returns to its group as normal pending work (a resolve session, a worklist item free of its park, a saved comment), and when it could not fix, Host MUST write one notice and re-run nothing
    - **FR:doctor.escalate** (P1): Only when the fix of the doctor did not help, or none exists, MUST Host write one notice with the cause and `Try again`, or one Needs decision row with its buttons, never the raw refusal and never a question with no button to answer it
    - **FR:doctor.park** (P0): When the same failure parks a work, Host MUST ask the doctor about it; an applied fix MUST lift the park and start the work again by itself
    - **FR:doctor.report** (P1): For an unknown or repeating failure the doctor MUST write a short bug report with the cause, the evidence, and the suggested fix, to a file in the Reactor folder that only the owner can read; secrets, home paths, and email addresses MUST be taken out; the details of the notice MUST show it with a Copy action; the doctor MUST NOT write it to GitHub or change code
- **FR:notice.copy** (P1): The text of a notice MUST say what happened in plain words and then the one thing to do, name a PR by its friendly name (`FH 640`), keep each sentence under 25 words, and MUST NOT blame (`fault of Reactor`), show a raw command or script, or cut a word; one failed run makes one notice, which says what happened, offers `Try again` as an action that starts the work again, keeps the run log in its details, and MUST NOT ask a question or claim that an OK is needed
  - **FR:notice.action** (P0): Each notice of work that is blocked MUST offer one action that works from the notice itself: a failed run, a failed rebase, a failed status update, a Catalyst that is not ready, and a queue that does not start offer `Try again`, which lifts the wait and the park of that work
  - **FR:switch.never.writer** (P1): Host MUST keep its own GitHub writer to approve and the labels of `FR:reactor/actions/label`
- **FR:switch.never.review** (P0): No run MUST approve a PR or request changes, and a chat MUST NOT until the owner typed an ask for it in that chat, with `gh pr review`, `gh api`, GraphQL, or `curl`; a comment review and a thread reply stay open
- **FR:switch.never.labels** (P1): A run and a chat MUST be able to read the labels with `gh api`, and every label write MUST stay refused
- **FR:switch.publish** (P0): The guard MUST refuse each comment, review, and reply of a run or a chat that does not start with `🤖 [AI]` or `⚛️ [Catalyst]`, or that it cannot read, and MUST say how to send it again
  - **FR:switch.publish.owner** (P0): The guard MUST refuse a mention of the signed-in owner, and a re-review status on a PR the owner wrote
  - **FR:switch.publish.file** (P1): A body file that the same command writes from a heredoc with `cat` or `tee` before it posts it MUST be checked by the heredoc text
- **FR:checks.rerun** (P0): While the queue is not paused, Host MUST rerun the failed jobs of GitHub Actions once for each head of an Autopilot PR of the owner with a failed check, write it to the write log and History, and show the PR as waiting on CI, never as a decision
  - **FR:checks.rerun.hold** (P0): No automatic sweep MUST start on the PR while that rerun is the only thing it waits on, for at most 30 minutes
  - **FR:checks.rerun.again** (P0): A check that fails again on that head, or a rerun GitHub refuses, MUST make the PR sweep work, never an ask of the owner
  - **FR:checks.rerun.ask** (P0): A run report whose only ask is a rerun of CI or a workflow MUST create no question and no blocker
- **FR:park.install** (P0): A sweep that parks because the dependencies of a PR do not install MUST become one AI run for that head that starts with no install and fixes the cause, only on a PR the owner wrote or an Autopilot PR
- **FR:merge** (P1): Host MUST merge a PR only with `npx catalyst pr {number}` at the end of a sweep run: no `gh pr merge`, no merge through the GitHub API, and no merge playbook run on its own
  > - @req FR:reactor/queue-feed/private.write
  - **FR:merge.autopilot** (P1): Host MUST allow that step only for a PR with the Autopilot label
  - ~~**FR:merge.label.board**~~: [deprecated: FR:merge.label.fresh] Host MUST NOT read a PR when the last board read shows no Autopilot label
  - ~~**FR:merge.label.owner**~~: [deprecated: FR:merge.label.fresh] Host MUST attempt the step for a PR whose Autopilot the owner asked for
  - **FR:merge.label.fresh** (P0): Host MUST decide the Autopilot label from the fresh read of the PR, never from the board, and MUST log a skip, not a refusal, for a PR without it
  - **FR:merge.asked** (P0): The system prompt of a PR chat MUST tell the agent to run `npx catalyst pr {number}` as typed when the owner asks for it on an Autopilot PR, and to merge no other way
  - **FR:merge.ready** (P0): While the queue is not paused, Host MUST run the step, with no AI, for each PR of the owner that the board shows with Autopilot and that `catalyst pr` can merge, one at a time, with no other run on that PR
    - **FR:merge.ready.takeover** (P1): The merge step MUST try a taken-over bot PR with Auto-sweep off
    - **FR:merge.ready.after** (P1): Host MUST try the merge again as soon as a run on the PR ends and the WIP label is off
      - **FR:merge.ready.after.chat** (P0): After a chat turn that made a commit, and only then, Host MUST read the PR again and then try the merge; any new commit on the PR MUST try it again
    - **FR:merge.ready.prefilter** (P0): Host MUST skip a PR before that step only for a draft, a merge state of `BLOCKED`, `BEHIND`, `DIRTY`, or `DRAFT`, an open review thread, requested changes, a conflict, or a draft review of the owner
  - **FR:merge.ready.retry** (P0): Host MUST try such a PR again when it changes, and else every 30 minutes, until it leaves the board
    - **FR:merge.ready.retry.backoff** (P1): Host MUST double that wait, up to 4 hours, each time the PR, with no change, gets the same refusal again
  - **FR:merge.ready.refresh** (P0): A manual Refresh MUST try the step again for each ready PR, changed or not
    - **FR:merge.ready.refresh.one** (P0): A manual Refresh of one PR MUST try the step for that PR, with Auto-sweep on or off, and MUST show in its activity feed
    - **FR:merge.ready.refresh.outcome** (P0): The feed MUST say whether that Refresh changed the PR, and whether the merge step runs or why it does not
  - **FR:merge.waits** (P1): A step that does not merge MUST show its reason on the PR as `Merge waits: {reason}` and write it once to History
    - **FR:merge.waits.watch** (P1): A merge that waits only on a running check MUST be watched with no click: first read near the usual CI time of the repo, then every few minutes, and the reason MUST say so
    - **FR:merge.waits.loop** (P0): A refusal for a missing clean pr-loop MUST queue the pr-loop command of the repo, once for each head, and Host MUST try the merge again after it
    - **FR:merge.waits.catalyst** (P0): The reason of a PR that `catalyst pr` refuses MUST be the message that `catalyst pr` printed
    - **FR:merge.waits.full** (P1): Host MUST keep the full reason for its own logic, and clip it only where it is shown
  - **FR:merge.bar** (P0): Host MUST add no merge gate of its own: `catalyst pr` decides, except per FR:merge.label.fresh and FR:merge.bar.interim
  - **FR:merge.read** (P0): Host MUST NOT run the step while a person wrote a comment or a review after the last sweep of the PR started
    - **FR:merge.read.sweep** (P0): Host MUST queue one sweep of the PR for such a comment, and run the step as usual after it
      - **FR:merge.read.sweep.once** (P0): Host MUST NOT queue a second sweep for the same comment time after the first one ran or was stopped by the owner, MUST queue at most one more, at least 1 hour later, after it failed, and MUST hold that sweep while a question on the PR is open
    - **FR:merge.read.person** (P1): A comment or review of a bot, of an agent, or of Reactor MUST NOT count, and Host MUST NOT match the words of a comment
      - **FR:merge.read.empty** (P0): A review with the state `COMMENTED` and no text MUST NOT count: GitHub makes one for each reply in a thread
    - **FR:merge.read.keep** (P1): Host MUST keep which comment a sweep read well after the run record is gone
    - **FR:merge.bar.interim** (P1): Until the Catalyst release of each repo has FR:pull-request-workflow/autopilot.gates.review-pending, Host MUST refuse a PR with a draft review of the owner, and no PR for its assignees
  - ~~**FR:merge.gates**~~: [deprecated: FR:merge.bar] Host MUST allow that step only when every gate is green and the PR is not a draft
    - ~~**FR:merge.gates.none**~~: [deprecated: FR:merge.bar] A PR with no checks MUST NOT be refused for that: the step runs, and `catalyst pr` decides
  - ~~**FR:merge.hold**~~: [deprecated: FR:merge.bar] Host MUST check for a hold right before that step: a comment of the owner or the chief of staff that asks to wait, or a hold label
    - ~~**FR:merge.hold.agent**~~: [deprecated: FR:merge.bar] A comment that Reactor or an agent wrote under the login of the owner MUST NOT hold a merge, and the context comment of Reactor MUST hold none
  - **FR:merge.install** (P2): Host MUST set `NODE_AUTH_TOKEN` from `gh auth token` for that step when the install fails without it
  - ~~**FR:merge.install.missing**~~: [deprecated: FR:merge.bundled] When the step cannot run because the repo has no Catalyst of its own, Host MUST say so once for the repo, with the fix
  - **FR:merge.bundled** (P0): A repo has its own Catalyst only when its `package.json` declares `@xerilium/catalyst` and the installed one has the `pr` command; else Host MUST run `pr` of the Catalyst that ships with Reactor
    - **FR:merge.bundled.clean** (P0): That step MUST run in a Reactor worktree, so the checkout of the owner stays unchanged
    - **FR:merge.bundled.stale** (P0): Host MUST NOT run a shipped Catalyst whose built merge playbooks differ from its source, and MUST say how to build it
    - **FR:merge.bundled.none** (P1): With no shipped Catalyst, Host MUST say once for the repo why it cannot merge, with the fix, and MUST NOT try a merge in that repo again for 24 hours
  - **FR:merge.audit** (P2): Host MUST log each merge step with the request id
  - **FR:merge.audit.cause** (P1): A merge step that fails MUST log its reason and the redacted output
  - **FR:merge.allow** (P1): Host MUST read the allow and deny lists of a run from `queue.agent.allow` and `queue.agent.deny`, with `npx catalyst pr` in the default allow list
  - **FR:merge.noshim** (P1): Host MUST NOT block `gh` inside `npx catalyst pr` or the reconcile playbook
- **FR:switch.audit** (P2): Host MUST log each claim, start, stop, retry, and failure with the request id, and each pause by the owner
  > - @req FR:reactor/queue-feed/fresh.log

### FR:run: Run the pending AI actions

Project Maintainer needs each Review, Sweep, Assist, and Autopilot request and each saved comment to run at once so that an AI action never waits for a switch.

- **FR:run.@function** (P1): Interface: `SweepExecutor` with `name`, `canRun(work)`, and `run(work, ctx)`, where `ctx` has an abort signal and a spawn report
  - **FR:run.@function.swap** (P1): Host MUST run work only through the executor interface
- **FR:run.now** (P1): Host MUST run each request the owner asks for as soon as the governor admits it, whether Auto-sweep is on, off, or paused
  - **FR:run.now.preempt** (P1): While a status update runs on the PR of a request the owner asked for, Host MUST stop that status update at once, note it in the History, and start the request when it ends; Host MUST NOT stop an AI run for a request
  - **FR:run.now.override** (P1): A Start anyway of the owner MUST start the items queued at the click even when CPU, memory, sessions or servers are over their limits, once for each item and for two minutes; it never passes a failed check, a sign-in hold, or a pause
  - **FR:run.now.load** (P1): A request the owner asked for MUST start whatever the CPU or memory hold says and whatever status checks run, and MUST wait only for the session limit or for memory at 90% or more; a request that waits for memory MUST say `Waiting for memory: N% used` on its row with a Start anyway action that starts the waiting requests once
  - **FR:request.trail** (P1): Host MUST keep, for each request, its states with the time and the reason of each (`requested`, `claimed`, `started`, `held`, `released`, `failed`, `done`, `cancelled`, `dropped`), answer them on `GET /api/driver/requests?key=`, and list each ended request in `queue.finished` with its trail; a request MUST never leave the queue with no recorded reason, and one out of the pending work MUST still show as a waiting item with its cause
- **FR:request.trail.by** (P2): The trail of a request MUST record who ended it (`owner`, `quit`, `limiter`, `superseded`, or `system`) with the cause, `queue.finished[]` and the activity row MUST carry `by` and `reason`, and a row that ended with no recorded cause MUST say `noReason` and never show a guessed one
- **FR:view.block** (P1): While a setup check or the AI test fails, Host MUST answer `block` on the driver view: `kind` setup, `level` full when every AI action is held and partial when only a place such as cloud is, a short `label` of the action to take, and the `fix` detail; a sign-in problem stays on `signIn`
- **FR:view.block.check** (P2): `block` MUST name the failed check in `check`: `claude`, `limits`, `cloud`, or `ai` for the AI test
- **FR:view.quota.detail** (P2): `quota` MUST carry a plain `detail` for a Details link: which GitHub quota hit, its remaining and limit request counts (`resource`, `remaining`, `limit`), and when it resets
  - **FR:view.quota.severity** (P1): Host MUST give the quota a `severity`: `critical` when its reset is more than 15 minutes away or it was hit again within the hour, and `warn` otherwise
- **FR:cloud.dir** (P2): Host MUST keep the base clones of cloud runs in one folder, `queue.agent.cloudDir` (an absolute path or one that starts with `~`), default `cloud` in the Reactor folder, and MUST answer it as `cloudDir` (`path`, `default`, `custom`) on the driver view
- **FR:view.quota** (P1): While the GitHub quota holds reads, Host MUST answer `quota` with its reset time and a plain detail
- **FR:view.aiqueued** (P2): While Auto-sweep is off and Claude Code is not signed in, Host MUST answer `aiQueued`, the count of AI actions queued
- **FR:signin.kind** (P1): While runs wait because Claude Code is not signed in, Host MUST answer `signIn` on the driver view: `expired` when `claude auth status` still names a sign-in method, or an AI check or run passed earlier on this computer, and `none` when neither is true or Host cannot tell
- **FR:signin.start** (P1): Host MUST start `claude auth login` on `POST /api/driver/sign-in` and on a Resume that the sign-in blocks, answer `signingIn` while it runs, then check again and resume by itself when the sign-in is valid; Host MUST NOT answer the trust dialog or edit the Claude settings file
- **FR:signin.notice** (P1): Host MUST show one `Sign in` notice (`Sign-in expired. Sign in to resume AI actions.` or `Sign in to Claude Code to use AI actions.`) in the group `ai.signin`, with the action that starts the sign-in, for a failed sign-in check, a failed AI test about the sign-in, or a hold for a sign-out, and MUST resolve it when the sign-in works; a failed AI test that only says Claude Code is missing MUST NOT repeat it
  - **FR:quick.cap** (P1): Host MUST run actions with no AI (status updates) 3 at a time (reason unknown, kept). The places grow to `queue.agent.quickSlots` (1-12, 12 with no setting) only while the queue takes longer to clear than the sweep period (`FR:pace.drain`) and CPU, memory, and the GitHub quota have room; otherwise the base returns, and CPU or memory at its limit leaves one. A setting under 3 is the cap. Owner requests start before the worklist, then the oldest first. This limit protects the CPU, the disk, and the GitHub quota of the machine, because each action prepares a folder and installs and reads the PR. The commit that set the 3 (`20fb4bf2`) records no reason, so what it protects is inferred
  - **FR:pace.drain** (P1): Host MUST measure the median and the 90th percentile of the last 60 runs that ended well, for status updates and for AI runs, estimate the minutes to clear the queue as the queued count times the median over the places of its lane (the slower lane counts), and expose it as `flyout.sweepRun.drainMin`; with fewer than 5 runs it MUST use 3 minutes for a status update and 10 for an AI run
  - **FR:quick.cap.view** (P1): With `queue.agent.quickSlotsAuto` on (the default), `queue.agent.quickSlots` is the ceiling; with it off, the number is the places, lowered to one only at a CPU or memory limit. The view (`flyout.quickSlots`) and `driver.snapshot` MUST carry `{effective, base, ceiling, auto, reason}`, where `reason.code` is `backlog`, `quota-low`, `cpu-high`, `mem-high`, `base`, or `fixed`, with `drainMin`, `periodMin`, `cpuPct`, `memPct`, and the GitHub requests left as `quotaRemaining` when known
  - **FR:auto.check.skip** (P1): Host MUST NOT start a status check for a PR in the same state (head, comment counts, blockers, labels) as at its last clean check, for 6 hours, and MUST check again when the state changed
  - **FR:queue.reason** (P1): Each item of the queue MUST carry `since` (when it entered) and `nextReason` (`request`, `pinned`, `blocker`, `priority`, or `waited`, the reason of its place), and the row detail `queued` carries both
  - **FR:queue.reason.each** (P1): Each waiting item MUST carry one plain `why` and its `position` (`n` of `of`) among the items that wait in the same lane, status checks or AI work
  - **FR:run.phases** (P1): Host MUST measure the time of each phase of a run (`prepare` the folder, `prep` fetch and rebase, `install`, and `run` the agent or `catalyst pr`), save it on the run record as `phases` in ms, log it as `driver.phases` when the run ends, and put the median of each phase for status updates and AI runs in `driver.snapshot` as `phases`, so the dominant cost is measurable
  - **FR:quick.cap.rate** (P1): Host MUST read the GitHub quota before it starts an action with no AI, hold it while GitHub allows few requests with the reason in `driver.wait`, and start it again by itself when the quota recovers
- **FR:run.wait.log** (P2): When work is queued and none starts, Host MUST write the reason to the log once as `driver.wait`, and again only when the reason changes
  > - @req FR:reactor/actions/dispatch.record
- **FR:run.input** (P1): Pending work (@req FR:reactor/actions/$dispatch-request) — each queued request, and each saved comment (@req FR:reactor/queue/$pr-comment)
- ~~**FR:run.order.tier**~~: [deprecated: FR:run.order.lanes] Host MUST take work in this order: status updates, resolve runs and their reruns, work the owner asked for, then the Auto-sweep worklist in an update lane and a review lane; the update lane goes by tier (approved Autopilot PRs, other approved PRs, unapproved Autopilot PRs, other PRs), each oldest first, and a PR with a run now takes no slot
- **FR:run.order.lanes** (P1): Host MUST take work in this order: status updates, resolve runs and their reruns, work the owner asked for, then the Auto-sweep worklist in an update lane and a review lane, and a PR with a run now takes no slot
- **FR:run.order.balance** (P1): When both lanes have work, Host MUST start `UPDATE_REVIEW_RATIO` (2) updates, then 1 review, and repeat; a lane with no work gives every slot to the other, and a slot freed by a finished run takes the next pick of the same cycle
- ~~**FR:run.order.urgency**~~: [deprecated: FR:run.order.score] Within status updates, updates, and reviews, Host MUST start work in this order: work that waited past `FR:run.order.starve`, pinned PRs, PRs with a release blocker or release priority label, then the rest, each by its tier and age; what the owner asked for still goes first
- **FR:run.order.score** (P1): Within status updates, updates, and reviews, Host MUST start work that waited past `FR:run.order.starve`, then pinned PRs, then the rest in priority score order (@req FR:reactor/queue/list.rank); what the owner asked for still goes first
  - **FR:run.order.score.unblock** (P1): Host MUST give a PR that others wait on a place just above the best PR it blocks, also for a dependency only the Host knows
- **FR:run.order.starve** (P0): Auto-sweep work that waited more than 4 hours MUST go before all other Auto-sweep work, so no PR starves behind newer work
- **FR:run.timeout.status** (P1): A status update MUST stop after 10 minutes (or the local limit, when shorter), so a hung one never holds one of the few status places
- **FR:run.limit.repeat** (P1): Host MUST NOT start more than 4 AI runs of one kind on one PR in an hour unless the owner asks for one, and MUST say in plain words why it paused and which action runs it now
- **FR:run.claim** (P1): Host MUST claim a request before it starts a run
  - **FR:run.claim.once** (P1): Host MUST NOT start two runs for one PR at once, of any kind
  - **FR:run.claim.reconcile** (P2): Host MUST return a claimed request that has no live run to queued at start
- **FR:run.tick** (P2): Host MUST look for work every 10 seconds and when an action is saved
  - **FR:run.tick.single** (P2): Host MUST NOT run two looks at once
- **FR:run.backend** (P1): Host MUST try the backends in this order: the Agent SDK, `claude -p`
  - **FR:run.backend.fallback** (P1): Host MUST try the next backend only when a launch fails
    - **FR:run.backend.runfail** (P1): Host MUST NOT try the next backend when a run fails
  - **FR:run.backend.stub** (P3): Host MUST report a backend that is not built as one that cannot launch
- **FR:run.comment** (P2): Host MUST run a saved comment as an Assist request with the comment as context
- **FR:monitor.github** (P1): Host MUST count each request it sends to the GitHub API and give Monitoring the requests of the last hour and of each of the last 24 hours, how many of the last hour GitHub answered `304`, and the quota used (limit minus remaining) of each resource with its reset time
- **FR:run.session.early** (P2): Host MUST record the Claude session id of a local run as soon as its output names it, and MUST list it as `sessionId` on the run in `GET /api/runs`, running or ended; the working folder stays out of the list
- **FR:stale.wip** (P1): Host MUST take the WIP label off the owner's own PR (Your work in progress) with no AI, after a board read, when the label is older than 24 hours, the PR has no commit in 24 hours, no run of Reactor holds it, and no agent session is on it, through the safe write path, and MUST write it to History naming the label, its age, and the age of the last commit, with the cause when it cannot
  - **FR:stale.wip.once** (P2): Host MUST try one PR at most once an hour
- **FR:wip** (P1): Host MUST own the WIP label of a PR during each AI run, with the same label and the same meaning as the Catalyst sweep playbook (someone works on it, and automation skips it): Reactor is another worker, and the agent never touches the label
  - **FR:wip.start** (P1): Before an AI run that can change a PR starts (assist, comment, resolve, rerun, steps, sweep on the owner's or a bot's PR; never a review, a status update, or a run on another person's PR), Host MUST add the WIP label to the PR with the owner's own GitHub token when the PR lacks it, and MUST record that Reactor added it on the run (`wip` in `GET /api/runs`)
  - **FR:wip.held** (P1): Host MUST NOT start an AI run on a PR that already has the WIP label when Reactor did not add it; the work goes back to pending with one note, and tries again later, never in a loop
  - **FR:wip.held.park** (P1): A request held by the WIP label of someone else MUST park at the first hold, with one run record, no retry, and its cause in the row, until the label or the PR changes, four hours pass, or the owner asks for the work again; a run on a PR held this way MUST write nothing to the PR or its branch
  - **FR:wip.held.quiet** (P0): A hold by the WIP label of someone else MUST be an expected state, not a failure: no notice, no failed History line, no doctor run, and the row says `held by the WIP label`
  - **FR:wip.stale** (P0): A WIP label that Reactor added and could not remove MUST NOT raise a notice; Host MUST keep it in the log and in History and remove it in a later pass, and `POST /api/driver/wip/remove` with `{key}` MUST still remove it on request
  - **FR:wip.nolabel** (P1): A repo that has no WIP label MUST be reported once, in the log and in History as information, not a failure, and Host MUST NOT try to add the label there again for 6 hours
    - **FR:wip.nolabel.add** (P1): Host MUST offer a notice with one `Add label` action that creates the label in that repo, and MUST NOT create it without that click
  - **FR:wip.held.status** (P0): A status update MUST read the WIP label and never add it, and MUST NOT run on a PR that has the label of someone else, so `catalyst pr` writes nothing to such a PR
  - **FR:wip.end** (P1): When a run ends, whatever its status, Host MUST remove the WIP label before the run counts as handled, only when Reactor added it for that run and no other run of Reactor is live on the PR; when another run is live, that run takes over the label
  - **FR:wip.leak** (P1): Host MUST treat a WIP label that was added while a run of Reactor held the PR (at or after the run started, up to two minutes after it ended) as that run's marker and remove it once no run is live on the PR, with one History entry; a label added outside every run is the owner's and stays
  - **FR:wip.survive** (P1): A run let go at quit keeps the label. The next host removes it when the adopted run ends, and at start removes the label that Reactor added for each run that is gone
  - **FR:wip.fail** (P1): Host MUST NOT fail or block a run when the label cannot be added or removed, including a repo with no such label; Host MUST log `driver.wip` and write one History note with the cause
  - **FR:wip.prompt** (P1): The prompt of a run MUST carry no WIP rule: Reactor owns the WIP label, and the guard refuses a label change by a run (`FR:switch.never.hook`)
  - **FR:wip.cost** (P2): Host MUST use at most three GitHub calls to add the label (the PR's labels, the label, the add) and one to remove it, and no extra PR read
- **FR:queued.subs** (P1): Host MUST place each item of Queued for AI in the subgroup that `FR:reactor/queue/groups.pending.sub` names, hide an empty subgroup, and keep an item whose try failed in its subgroup with the cause
- **FR:snapshot.counts** (P1): Host MUST count the queue: runs now and the AI sessions among them, requests that wait, worklist items, parked PRs, and the board rows of each group (a pinned PR counts in `pinned` only), and MUST list each PR of Sweep in progress with what holds it there: a run of Reactor, an agent session, or a WIP label
  - **FR:snapshot.why** (P1): Host MUST give each item that waits the cause in plain words: a hold of the governor or of a gate, a run on the PR, a wait after a failed try, a parked PR, no change since the run that handled it, a cooldown, a wait for a board read after the check, or the minutes to the next look
  - **FR:snapshot.log** (P1): Host MUST write the queue to the log as `driver.snapshot` at the start, every minute, and on `POST /api/driver/snapshot`, which also answers it
  - **FR:snapshot.view** (P1): The driver view MUST carry the queue as `queue`
- **FR:talk.desktop** (P2): `POST /api/driver/desktop {runId}` MUST open the saved session of the run in Claude Desktop from the working folder of the run, answer 404 for no such run, and 409 with a plain reason for a cloud run, a run with no saved session or no recorded folder, or a folder gone that Reactor cannot make again
  - **FR:talk.desktop.restore** (P2): When the working folder of the run is gone and lies under the worktrees root, Host MUST make the worktree of the PR again at the same path before it opens the session
  - **FR:talk.desktop.refuse** (P2): Host MUST NOT make a folder outside the worktrees root, and MUST NOT pass a session id that is not a plain id to the program
- **FR:monitor.volume** (P2): Host MUST give Monitoring the used and total size of the volume that holds the worktrees (`workspace.volume`, in MB), and leave it out when the volume cannot be read
- **FR:monitor.worktrees.fresh** (P2): Host MUST give the size limit from the setting at each read of the view
- **FR:monitor.worktrees** (P2): Host MUST give Monitoring the disk use of the worktrees alone and the size limit that trims them
- **FR:github.calls** (P1): Host MUST make no GitHub call that it can answer from data it has read: it reads the signed-in user and the default branch of a repo once in 10 minutes, not at each run
- **FR:run.session** (P2): Host MUST record the id of the Claude session on the run record (`sessionId`) when the run ends
- **FR:run.worktree** (P1): Host MUST run each run in its own git worktree on a run-local branch `reactor/run-{run id}`, under the fixed root `~/.xe/reactor/worktrees`
  - **FR:run.worktree.owner** (P1): Host MUST NOT change the owner's checkout, the owner's branches, or a remote PR branch; it removes only the worktrees and branches it made
  - **FR:run.worktree.repo** (P1): Host MUST take the worktree from the owner's checkout only when its `origin` remote names the PR's `owner/repo`, and from a cache clone at `~/.xe/reactor/repos/{owner}/{repo}` otherwise
  - **FR:run.worktree.checkouts** (P2): Host MUST find the owner's checkout in the folder of `queue.checkouts`, and use the cache clone when none is set
  - **FR:run.worktree.prune** (P3): Host MUST prune the worktree entries of the source repo when it removes a worktree
  - **FR:run.worktree.checkout** (P0): When the clone, the fetch of the PR head, or the worktree of a PR fails, the run MUST fail with the cause and log it; an empty folder is only for a key that names no PR
  - **FR:run.worktree.hooks** (P1): No git hook MUST run for a git command that Reactor runs on its worktrees, or for any git command in a run on an untrusted PR
  - **FR:run.worktree.keep** (P1): Host MUST keep the worktree and its run-local branch of a PR when a run ends, whatever its end state; only the worktree of a status update, which has a path of its own per run, goes when the run ends
  - **FR:run.worktree.forced** (P2): After a force-push, the kept worktree of the PR MUST reset to the new head, and only commits past the head that Reactor put there last count as work that is not pushed
  - **FR:run.worktree.reuse** (P1): A run of a PR with a kept worktree MUST fetch the PR head into it and reset it to that head, with no new clone and no new worktree; a kept worktree with uncommitted changes or commits that are not pushed MUST NOT be reset, and the run takes a worktree of its own, with a History entry that says why
  - **FR:run.worktree.merged** (P1): Host MUST remove the worktrees of a PR once the PR is merged or closed, that is, when it is no longer an open PR of the board
  - **FR:run.worktree.size** (P2): Host MUST keep the worktrees under the size set by `queue.agent.worktreeGB` (default 20 GB), and past it MUST remove the least recently used first, never one a live run uses
  - **FR:run.worktree.size.real** (P1): The size cleanup MUST wait for a measured size, MUST remove nothing more when a size is unknown, MUST lower the kept total after each removal, and MUST NOT add up separate scans of children to get the total
  - **FR:run.worktree.sweep** (P1): Host MUST run the worktree cleanup after each board read, on a timer of its own never, and MUST make no GitHub call in it: it reads the open PRs of the board it has and the local state of each worktree only
  - **FR:run.worktree.safe** (P1): Host MUST NOT remove a worktree that has uncommitted changes or commits that are not pushed, whatever removes it (merged, orphan, size, or a refused read of its state); it MUST skip it and add one History entry for it that names the PR and says why
    - **FR:run.worktree.safe.unique** (P0): Host MUST NOT delete a branch with commits found nowhere else
  - **FR:run.worktree.orphan** (P1): Host MUST remove, at start and after each board read, each folder under the root that matches no open PR of the board and no live run, and each `reactor/run-*` branch of its source repos that no worktree holds
  - **FR:run.worktree.stable** (P1): Host MUST put the worktree of each PR and action kind at the same path on every run, `{root}/{owner}_{repo}_{number}-{kind}`, and remove a leftover worktree at that path before it adds one; a status update keeps a path of its own per run
  - **FR:run.worktree.lock** (P1): The host MUST hold the folder of each run an earlier host left for as long as that run lives, so no new run starts in it and the cleanup leaves it; two runs of one PR at once, or a folder with unsaved work, MUST each get a folder of their own
  - **FR:run.worktree.one** (P1): Host MUST keep one worktree for each PR, named `owner_repo_n`, used by every kind of run (sweep, assist, review, comment, chat), created on first use and reset to the PR head before each run; a run that finds it held, or holding unsaved work, takes a short-lived worktree with a suffix that is removed when the run ends; any other name in the worktree folder (a run kind, a random suffix, an unknown folder) is a leftover and goes
  - **FR:run.worktree.age** (P1): Host MUST remove the worktree of a PR that had no run for the cleanup age (`queue.agent.worktreeDays`, 7 by default; 0 keeps all) and the worktree of a merged or closed PR, never one with a live run and never one with unsaved work
  - **FR:run.worktree.bound** (P1): Host MUST do bounded work in a cleanup pass (20 removals), at start and after each board read, so an old backlog goes over several passes; each pass that removes worktrees writes one History entry (`Cleaned N worktrees`); it removes nothing outside the worktree folder
  - **FR:run.worktree.clean** (P1): Host MUST offer Clean up now in Settings > Storage (`POST /api/driver/clean-worktrees`): one pass of up to 100 removals with the same safety rules
  - **FR:run.worktree.os** (P1): Host MUST build each path with the path rules of the OS and the home folder the OS names
- **FR:run.followups** (P2): Host MUST save the suggested task items of the agent's final report to the PR context (`FR:context.comment`) and add a History note (`FR:$note`)
- **FR:run.timeout.flag** (P1): Host MUST NOT stop a run on this computer when it passes the wall clock in `queue.agent.timeoutMin` (default 15 minutes) and MUST show no notice for it (the safety limit in `FR:run.timeout.local` is separate); a cloud run past its wall clock ends only its tracking (`FR:cloud.track.timeout`)
- **FR:run.timeout.local** (P0): Host MUST stop a run on this computer, an adopted run included, that passes `queue.agent.localTimeoutMin` (default 60, range 5-1440), counted from its start or its adoption, and MUST end it as a timeout with the cause `The run went past its time limit of {n} min, so Reactor stopped it.`, so a hung agent never holds a slot
- **FR:run.result.exit** (P0): Host MUST stop the process tree of a run that is still there 30 s after its result, and the run MUST end with that result, so a process that stays after its turn never holds a slot
  - **FR:run.result.tasks** (P0): While a background agent or workflow that the run started has not ended, Host MUST keep the input of the run open and MUST NOT start that 30 s wait, and the wait starts at the next result after the last one ends
    - **FR:run.result.group** (P1): When the process of a run ends, Host MUST end the other processes of its process group
- **FR:run.retry** (P1): Host MUST retry a failed action at most `queue.agent.maxRetries` times (default 3, range 0-5), never forever, whether the owner or Auto-sweep asked for it
  - **FR:run.retry.count** (P1): Host MUST count every failed or timed-out run of a request, a saved comment included, and keep the count across restarts in `~/.xe/reactor/driver.json`
  - **FR:run.retry.giveup** (P1): Host MUST park an action once it has failed `maxRetries + 1` times, or at once on a failure that no retry can mend: mark the last run `gaveup`, mark a dispatch request `failed`, keep a saved comment, and show it as failed in History; a parked worklist item comes back only by `FR:park`
    - **FR:run.retry.giveup.comment** (P1): Host MUST keep a saved comment that gave up stopped until the owner edits it, as for `FR:run.cancel.comment`
  - **FR:run.retry.prune** (P2): Host MUST drop the count of a request or saved comment that is no longer pending
  - **FR:run.retry.backoff** (P2): Host MUST wait 30 seconds before it retries a request
  - **FR:run.retry.reason** (P2): Host MUST record why a run failed: the cause (`FR:cause`), else the error line of the agent (its result, its listed errors, or the last error line it wrote), with each token and home folder hidden and trimmed to 200 characters, never a prompt; `The agent reported an error.` MUST be only the fallback when the agent gave no line
  - **FR:run.retry.cancel.persist** (P0): Host MUST save the wait of `FR:run.retry.cancel` in its state file and keep it across a restart, so a restart never starts held work at once
  - **FR:run.retry.cancel** (P0): Host MUST NOT start the same work again within 60 s of a run that was cancelled with nothing run (a rebase conflict, a repo with no Catalyst of ours), 2 times as long for each cancel in a row up to 30 min, and MUST log `driver.loop` when it holds work for that cause; a good resolve run, or a run that ends done, ends the wait
- **FR:run.cancel** (P1): Host MUST stop a run only when the owner stops it in Monitoring, with a polite stop first and a forced stop after 5 seconds, on every OS; a cleared request, a pause, or a limit MUST NOT stop a run
  - **FR:run.cancel.comment** (P1): Host MUST NOT start a saved comment again after the owner stops its run, until the owner edits the comment, across restarts too
    - **FR:run.cancel.tool** (P0): A stop, a cancel, or a quit MUST end the whole process tree of a command Reactor runs for a run, such as `catalyst pr`, `gh`, or an install
- **FR:run.stop** (P1): Host MUST start no new run after the driver stops
  - **FR:run.stop.quit** (P1): App MUST stop the driver before it quits, and the driver MUST let each local run go with no stop (`FR:run.survive`); it waits up to 2.5 seconds only for a run that cannot outlive the app
    - **FR:run.stop.quit.ask** (P1): App MUST ask with a native check before it quits while runs on this machine are active: `{n} runs are active. They keep working after you quit, and Reactor picks them up when it opens again.` with `Cancel` `Quit when done` and `Quit`; Cancel keeps the app and its runs
    - **FR:run.stop.quit.done** (P1): Quit when done MUST start no new run, let the local runs and the sweep in flight finish, then quit, and MUST NOT stop or kill any run; the view answers `draining` with the runs left, and `POST /api/driver/drain` with `{on:false}` ends the wait
    - **FR:run.stop.quit.cap** (P1): A quit when done MUST wait at most five minutes for runs, then quit as the other quits do, since the runs go on and the next start takes them back
    - **FR:run.stop.quit.window** (P1): Closing the one Reactor window (the red button, Cmd+W) MUST quit the app at once when no run on this machine is active, and otherwise through the check at quit, with the window open and interactive until the owner chooses
    - **FR:run.stop.quit.settle** (P1): When a quit when done has no run left, App MUST count down from 10 to 1 in a critical toast with `Cancel` and `Wait 1 min`, quit at 0, and hold the quit while the owner types in the last 10 seconds; the view answers `quit` as `{stage: 'wait'}` or `{stage: 'countdown', left}`
    - **FR:run.stop.quit.report** (P1): While the app waits to quit, the view MUST name the sessions it waits for, and Quit now MUST stay available
    - **FR:run.stop.quit.fast** (P1): A quit with no active run MUST stop the work of the app itself, reads and timers, within 1 second and never wait for it longer
    - **FR:run.stop.quit.typing** (P1): App MUST NOT quit while a text field has focus with input that is not sent, such as the comment box or the search
    - **FR:run.stop.quit.actions** (P1): `POST /api/driver/quit` with `{action: 'now' | 'cancel' | 'snooze'}` MUST quit now, keep the app open and clear the drain, or wait one more minute; a second quit attempt MUST ask again, and Quit there MUST quit at once
  - **FR:run.stop.orphan** (P2): Host MUST stop a live run that an earlier host left with no output file (`FR:run.survive`), found by the pid in the registry and a `claude` command, before it returns its request to queued
  - **FR:run.survive** (P1): A local run MUST keep working when the window reloads, when the app quits, and when the app restarts: Host MUST start it in its own process group with its output in a file under `~/.xe/reactor/runs/`, record it in the registry, and adopt each active run at the next start only when its pid runs a process with the same start time
    - **FR:run.survive.tidy** (P2): Host MUST tidy the output files of runs at start and each hour: remove the file of a run that is not active after 3 days, and cut a file of a run that is not active past 8 MB to its last 1 MB
  - **FR:failure.survive** (P1): Host MUST keep working after a stray error in a timer or a promise, such as a write to a full disk: it MUST log the error, at most 10 a minute, and MUST NOT end
  - **FR:run.survive.refused** (P0): Host MUST apply `FR:run.refused` to an adopted run as to a run it started, and MUST end an adopted run whose report asks the owner to allow a step as failed with no retry (`FR:run.refused.complaint`)
  - **FR:run.survive.finished** (P0): A run whose process ended while Reactor was closed MUST end with the result in its output file, as done or failed, and its request MUST NOT start a second run; a run with no result in its file is not adopted
    - **FR:run.survive.send** (P2): A message to an adopted run MUST resume its session with `claude --resume {id} -p` when its pipe is gone
- **FR:stop.all** (P1): Host MUST offer `POST /api/driver/stop-save` and `POST /api/driver/force-stop` beside Pause, each pausing the driver first, answering the result of each session (`saved`, `stopped`, or `not-stopped`), and adding one History entry
  - **FR:stop.all.save** (P1): Stop and save MUST send each running local run that takes a message the save-and-stop request (`FR:live.savestop`), wait up to 2 minutes for them to end, then stop each run that is left, and stop at once a run that takes no message
  - **FR:stop.finish** (P1): The Stop choices of the flyout MUST list `Finish current work, then stop` first: Host MUST pause on `POST /api/driver/stop-finish`, end the sweep step (`FR:sweep.cancel`), and let every running session end by itself, so nothing is lost; `Stop and save` MUST follow and its tooltip MUST say that a sweep in progress ends and queued actions that had not started do not run
  - **FR:stop.all.cloud** (P1): Host MUST list a cloud session as `not-stopped`
  - **FR:stop.all.force** (P1): Force stop MUST kill the process tree of each run that Reactor started and recorded, only while its pid still runs the same process (`FR:run.survive`), and nothing else; the page MUST ask first
- **FR:flyout.data** (P2): The driver view MUST carry `flyout` for the Auto-sweep flyout: the sessions and servers that Reactor started against those outside it with their limits, CPU and memory for Reactor and for the rest, and the active sessions grouped by repo
  - **FR:flyout.cloud** (P2): The flyout data MUST carry `cloud.sessions`, the cloud sessions in flight, and `cloud.limit`, `queue.agent.cloudMax` (default 5); a cloud session MUST count in `sessions` with the local sessions, against the one `queue.agent.maxSessions`, and the driver MUST NOT start a cloud run past `cloud.limit`
  - **FR:flyout.active** (P2): Each active run in the flyout data MUST carry the PR page link and its action kind, and a cloud run MUST carry its session link, for a tooltip
  - **FR:flyout.census** (P1): Host MUST count the sessions and servers of Reactor from one census that the governor meters, the flyout totals, and the lists all read; the live-test servers that start or run count with the servers of sessions
  - **FR:flyout.servers** (P2): Host MUST answer `liveServers` in the flyout data: each live-test server with its repo, friendly name, PR number, title, test count, address, PR page, and state (`starting`, `running`, `queued`, `blocked`)
  - **FR:flyout.quick** (P2): Host MUST answer `quick` in the flyout data: `running` and `queued` counts of the work with no AI; a check is no session (`FR:governor.sessions.ai`)
  - **FR:flyout.nav** (P2): Host MUST answer `nav` in the flyout data: `active` and `queued` counts over all actions and sessions
  - **FR:flyout.sweep** (P2): Host MUST answer `sweep` in the flyout data: its `state` (`disabled`, `running`, `paused`), the `intervalMs` of the looks, and the time `nextAt` of the next one
  - **FR:sweep.now** (P1): `Start sweep` MUST refresh, retry the waiting PRs, and process the queue, with Auto-sweep on or off
    - **FR:sweep.now.front** (P1): The PRs in view MUST go to the front of the queue
    - **FR:sweep.now.limits** (P0): Host MUST NOT start a run over a limit
    - **FR:sweep.state** (P1): Host MUST answer `flyout.sweepRun` from the moment of the click: `running`, the PRs `checked` of `total`, the PRs found `changed`, and the `checksDone`; the answer to `POST /api/driver/sweep-now` MUST NOT wait for the sweep
      - **FR:sweep.state.last** (P1): Host MUST keep the result of the last sweep in `sweepRun.last`: when it ended (`at`), `startedAt`, PRs `changed`, actions `queued`, `checksDone`, and `errors`
      - **FR:sweep.state.history** (P1): Host MUST write one History entry when a sweep starts and one when it ends, with its counts and its errors
    - **FR:sweep.status** (P1): While a sweep runs, Host MUST carry `sweepRun.status`, one plain line for the real step: `Reading {n} repos…` (the board read), `Finding new work…` (the look), `Found {n} PRs, {m} queued`, then while queued work runs `Running {i} of {m}: {PR} {kind}`; the sweep MUST stay running through the queue step until nothing waits and no AI run is active, or the driver pauses; Page MUST show the line in the Sweeping row on one line with an ellipsis, beside the spinner
    - **FR:sweep.cancel** (P1): A stop or pause during a sweep MUST end it with no restart from zero: the board read in progress finishes into its cache, and no look or queued run starts after it
    - **FR:sweep.run.show** (P1): While a sweep runs (`flyout.sweepRun.running`), the Auto control MUST show "Sweeping…" with a small spinner in place of the pie, and the Quick actions area, when no check runs, MUST show "Checking {n} of {m} PRs"
    - **FR:sweep.run.last** (P1): When no sweep runs and no check runs, the Quick actions area MUST be hidden; a finished sweep, session, or server MUST leave the flyout, and History keeps the result
    - **FR:sweep.run.nav** (P1): The Sweep nav button MUST show a spinner ring while a sweep runs
    - **FR:sweep.run.now** (P1): `Start sweep` MUST show "Sweeping…" at once, before the host answers, and stop when the host says no sweep runs
  - **FR:flyout.gauge** (P2): The flyout data MUST carry `gauge`: sessions used of the max as `reactor`, `outside`, and `free` segments, and a `tone` of `warn` when CPU or memory is over 90% of its threshold and `over` when over the threshold
  - **FR:flyout.idle** (P1): While Auto-sweep is on, not paused, and no run is active, the flyout data MUST carry `idle` with one plain sentence that says why: `nothing` to sweep with the next check, or `queued` work with its count; it MUST give the next check and the next sweep of a parked PR as ISO 8601 times, and the sentence MUST give absolute local times with the time zone
  - **FR:monitor.scope** (P2): The heading of Capacity MUST hold one toggle with `Hybrid` first and by default, `Reactor`, and `System`, that sets all four meters: `Hybrid` shows each meter as the host counts it, `Reactor` shows what Reactor uses out of the machine, and `System` counts everything on the machine
  - **FR:monitor.scope.totals** (P2): The capacity data MUST carry `totals` with the cores and the memory of the machine
  - **FR:runtime.learned** (P2): Host MUST write one `info` History entry when a repo's learned CI run time changes, and MUST NOT raise a notice for it
- **FR:prep** (P1): Before any AI run or status check on a PR, Host MUST rebase the PR branch onto the default branch when the `@xerilium/catalyst` version the branch pins in `package.json` is older than the one the default branch pins
  - **FR:prep.order** (P1): Host MUST rebase before the sweep, the check, or any AI session, and the install of the dependencies MUST come after the rebase
  - **FR:prep.push** (P2): Host MUST push a rebased branch with no human step, only with `--force-with-lease`, and only to the PR's own branch in the repo itself when the signed-in user wrote the PR; `queue.agent.pushRebase` defaults on and the owner MAY turn it off; the rebase of any other PR stays in the working folder, and Host MUST say so in the History
    - **FR:prep.push.takeover** (P1): Reactor MUST treat a taken-over bot PR in the repo itself as one it may push to
  - **FR:prep.conflict** (P1): When the rebase conflicts, Host MUST abort it, leave the branch as it was, and stop the run with a message that names the PR, the default branch, and every conflicting file, once, with no retry, and hand the conflicts to `FR:prep.resolve`
  - **FR:prep.oldpin** (P1): Host MUST compare the Catalyst pin of the PR branch with the pin of the repo default branch before any check or AI session; when the PR is stacked on another branch and the pin is older, Host MUST NOT rebase it, MUST skip the status update with a History entry and no failure, and MUST tell an AI session in its prompt to skip the `catalyst pr` step
  - **FR:status.enobufs** (P1): When `catalyst pr` fails with an output-buffer overflow (ENOBUFS), which Catalyst 0.4.1 and older cause on a large PR and 0.4.2 fixes, or a GitHub CLI time limit, which 0.4.2 and older hit on a large PR, Host MUST run `pr` again with the Catalyst of Reactor (FR:status.deps.own); with none, it MUST say Catalyst 0.4.2 or later is needed and that Reactor's own is not available, and MUST NOT show the raw error as the message
  - **FR:prep.resolve** (P1): When the rebase conflicts, Host MUST start an AI session on the PR that resolves the conflicts, with the capacity rules of any session, and MUST NOT leave a notice that tells the owner to resolve them; the session never pushes, and Host pushes only under `FR:prep.push`
  - **FR:prep.resolve.rerun** (P1): When the resolve session succeeds, Host MUST run the original action again with no new request
    - **FR:prep.resolve.rerun.keep** (P0): A claim that ran nothing (a WIP hold, a setup hold, a systemic cause) MUST keep the resolve session or the rerun for a later claim
  - **FR:prep.resolve.limit** (P1): Host MUST start at most 3 resolve sessions for one PR before its action runs, each fresh, with a wait of 60 s after the first failure and 120 s after the second; the third MUST run at the highest effort, and the id of a run again MUST carry one `rerun:` prefix, never more
  - **FR:prep.resolve.verify** (P0): A resolve session MUST end `done` only when its working folder has no unsaved change, a fresh rebase of the PR branch onto its base is clean, and the result is pushed under `FR:prep.push`; otherwise Host MUST count it as a failed resolve (`FR:prep.resolve.limit`) with the cause
  - **FR:prep.resolve.keep** (P0): When the repo allows no push, a good resolve session MUST leave the resolved branch in the folder of the original action, and the rerun MUST use that folder as it is, with no fetch and no reset to the PR head
  - **FR:prep.resolve.first** (P0): While a resolve session waits or runs for a PR, or a question to the owner about its conflict is open (`FR:decision.rebase.ask`), Host MUST offer no other work of that PR (a comment, a request, a worklist item, a rerun), and the resolve session MUST start before other work
  - **FR:prep.resolve.held** (P0): After the third failed resolve session Host MUST hold the PR (`FR:decision.rebase.fail`), and MUST replay the original action once when a resolve session later succeeds; a saved comment MUST be answered once, by that rerun, and never also as a new comment
  - **FR:prep.resolve.text** (P1): The question, the notice, and the stop error of a rebase conflict MUST name at most 3 files, then `+N more`, with the number of files and of tries, and MUST NOT end in an ellipsis
  - **FR:decision.rebase.ask** (P1): When the AI needs a choice only the owner can make, the resolve session MUST end its report with one `REACTOR-QUESTION:` line, and Host MUST raise one Needs decision row (`ai-question`) that holds that question; the owner answers with a comment on the PR, which re-queues the AI with the answer
  - **FR:decision.rebase.fail** (P1): When the third resolve session fails and its report holds no question, Host MUST raise one Reactor failure notice that names the PR, the cause, and the run log, write one History entry, and start no other work of the PR for 30 minutes
  - **FR:queue.rebuild** (P1): Host MUST rebuild the queue on `POST /api/driver/rebuild-queue`, for a request of the owner only: it clears the parked, handled, and idle marks and the cooldowns and waits of the worklist (never a request or a run), reads the board once, writes one History entry, and answers the new view
  - **FR:decision.rebase** (P1): Host MUST NOT raise a Needs decision row for a rebase conflict, and MUST give each Needs decision row `detail.decisionKind`
- **FR:live** (P1): Host MUST start the dev server of each PR in Needs live test (`FR:reactor/queue/groups.live`) in a worktree of the PR, install the dependencies of the repo, start the run command, and read the address from the output
  - **FR:live.limit** (P1): Host MUST run at most `queue.agent.maxServers` servers at once (default 1), keep the other PRs queued with a note, and start the next when a slot frees
  - **FR:live.stop** (P1): Host MUST stop the server of a PR, and remove its worktree, when the PR leaves Needs live test, and MUST stop every server when Reactor quits
  - **FR:live.command** (P1): Host MUST take the run command from `live.command` in `.xe/config/catalyst.json`, else the first of the `dev`, `start`, and `run` scripts of `package.json`, and when there is none or the install or the server fails or no address shows in 2 minutes, MUST put a precise note on the row and MUST NOT retry until the PR leaves the group and comes back
  - **FR:live.plan** (P2): Host MUST read the test steps from the PR body: the list under a heading about testing or live validation, else any checklist; with none, the row MUST say there is no test plan
  - **FR:live.steps.shape** (P1): Host MUST keep each test step whole, never cut, as markdown: a brief step in short plain sentences, then sub-bullets for its context; the steps an AI session derives have this shape and stay in Reactor state only
  - **FR:live.steps.derive** (P1): When the PR body has no test plan, Host MUST ask an AI session to write the steps from the acceptance criteria of the linked issue and the diff, keep them in its own state, never write them to the PR, and start no server for a PR that has no steps
  - **FR:live.address** (P1): Host MUST answer the address of a live-test server as one the pane can open: with no colour codes from the output, and `localhost` in place of `0.0.0.0`
  - **FR:live.started** (P2): Host MUST report when each live-test server began to start, as an ISO time, in the flyout servers and the row detail
  - **FR:live.keep** (P1): A PR with a running or starting live-test server MUST keep it while an action or a saved comment of the owner is on the PR (it then sits in Pending), whatever the action but Mark done; the server stops only when the PR leaves for another reason
  - **FR:live.priority** (P1): A PR that has a live-test server MUST hold its slot before any new start: PRs with a server are handled first in each pass
  - **FR:live.restart** (P1): When the PR moves to a new commit, Host MUST stop its server and start it again on the new commit in the same slot, with no other start between
  - **FR:live.ack** (P2): Host MUST acknowledge on the PR row (`ack` with a plain `text`) that the fix or comment of the owner was handled: the new commit and the restart, or that the comment was handled; the ack goes when the PR leaves the group or a new action begins
- **FR:ack.row** (P2): Host MUST leave an ack (`detail.ack`: `at`, plain `text`) on the row of any PR whose comment was handled (a finished request leaves none), keep it in the Reactor folder across restarts, and drop it when the owner dismisses it (`DELETE /api/acks/{owner}/{repo}/{number}`) or a new action or comment is pending on the PR, and drop it an hour after it was set; a newer ack of the live server stays
  - **FR:live.steps.none** (P1): When the session finds that the diff changes no UI behavior, Host MUST start no server and MUST raise a `No live test needed` Needs decision with the reason; the owner Assist on it MUST settle it with no AI session, and Host MUST NOT raise it again
- **FR:run.lock** (P1): Host MUST run the driver in one process per user, with a lock in `~/.xe/reactor/host.lock` that holds the pid
  - **FR:run.lock.stale** (P2): Host MUST take a lock whose pid no longer runs
  - **FR:run.lock.safe** (P0): Host MUST write the lock as a whole file at once (a temp file linked into place) and read an empty file again before it takes the lock over; the lock MUST hold the start time of its process, and a lock whose pid runs as another process MUST be taken over
  - **FR:run.lock.held** (P1): Host MUST show the state `held` with the reason while another host holds the lock, and start no run
- **FR:run.output** (P2): Request status (@req FR:reactor/actions/$dispatch-request) — `done`, `failed`, or `cancelled`, and a change signal to the page

### FR:live: Talk to a run while it works

Project Maintainer needs a new comment on a PR to reach the session that works the PR now so that the run changes course without a second session.

- **FR:live.input** (P1): Host MUST start each local `claude -p` run with `--input-format stream-json`
  - **FR:live.input.text** (P2): Host MUST send the prompt once as plain text when `queue.agent.input` is `text`
  - **FR:live.input.auth** (P1): Host MUST NOT offer a claude.ai sign-in through the Agent SDK
- **FR:live.send** (P1): Host MUST send a saved comment to the live local run of its PR and consume the comment; with no live run, the comment runs as `FR:run.comment`
  - **FR:live.send.note** (P2): Host MUST add a History note (`FR:$note`) for each comment it sends to a live run
- **FR:live.end** (P1): Host MUST end the input of a run when the run answered each message
- **FR:live.savestop** (P2): Save and stop MUST send the run a message to write its progress and stop
  - **FR:live.savestop.report** (P2): Host MUST report `canSaveStop` for a session only while its run can take a message
  - **FR:live.savestop.fallback** (P1): Save and stop of a run that cannot take a message MUST stop it as Stop does (`FR:run.cancel`)

### FR:auto: Sweep in the background

Project Maintainer needs Auto-sweep to sweep the PRs that need AI action on a schedule so that Autopilot PRs move with no click.

- **FR:auto.tick** (P1): Host MUST read the board every `queue.agent.autoMin` minutes (default 20, range 1-120) while Auto-sweep is on and not paused, and run a sweep: a full accounting that uses no AI until a programmatic check shows an action is required (`FR:auto.sweep`)
  - **FR:auto.sweep** (P1): A sweep MUST read the board with one cheap read for each repo (`FR:reactor/github-connection/poll.repo`), run the programmatic check `catalyst pr {n}` with no AI for each PR that changed (`FR:auto.handled`) in a Catalyst repo, and start an AI session for a PR only when the board read after that check still puts it in a group that needs an action (`FR:auto.map`)
    > - @req FR:reactor/github-connection/poll.repo
  - **FR:auto.worklist** (P1): Host MUST keep the worklist in the driver and start its items with no request: an Auto-sweep action MUST NOT show as Queued for AI, and only an action the owner asked for MUST show there
  - **FR:queue.totals** (P1): Host MUST derive the nav count, the Sweep flyout, the Monitoring queue line, and the Queued for AI header from one function that gives `inProgress`, `pending`, and `total`, carried as `view.queue.totals`
  - **FR:queue.totals.idle** (P1): Host MUST NOT list in Queued for AI, or count in `FR:queue.totals`, a PR that no run will act on. A PR with a merge conflict, open threads, or a failing check is the owner side's to drive, so Host MUST queue it for a run (`FR:auto.handled`) and no change mark MUST idle it
    - ~~**FR:queue.totals.blocked**~~: [deprecated: FR:queue.held] A parked or held item MUST NOT count as queued; it MUST show as `Blocked`, with its cause and what unblocks it
    - **FR:queue.held** (P0): Host MUST show a PR that no run will act on only by its state in the PR list, with its reason on the row, and MUST NOT show a `Blocked` count or row
      - **FR:queue.held.own-wait** (P0): A cooldown or a retry wait of Reactor MUST NOT put a PR in Waiting on others: it waits on nobody
      - **FR:queue.held.owner** (P0): A state only the owner can clear (draft review, gave up, park) MUST put the PR with the owner, with the same words on every surface
    - **FR:queue.agree** (P0): The nav count, the flyout, Monitoring, and the PR list MUST show the same queued PRs: one test MUST assert that on one fixture
  - **FR:queue.rank** (P1): Each item of AI work in `view.queue.items` and in `detail.queued` MUST carry `rank`, its 1-based place in the processing order of `FR:run.order.lanes` across the whole backlog (a status check and a run that is going have none), and the rows of each subgroup MUST list in that order
  - **FR:queue.tag** (P1): Each item MUST carry `origin` (`asked` when the owner asked, `auto` when Auto-sweep found it), and the item of an Autopilot PR MUST carry `autopilot: true` and `approved`, true when the PR is approved with no failing check, conflict, open thread, or requested change
  - **FR:queue.waiting.gone** (P0): Host MUST map each held case: a parked or gave-up PR goes to Needs decision with a precise question, the draft-review guard puts the PR in Needs review > Draft review with no queue item, a failed try keeps the item in its subgroup with the cause, and a paused Auto-sweep shows only in the flyout state
  - **FR:queue.totals.one** (P0): The nav count, the flyout Queue line, the Monitoring queue line, and the Queued for AI header MUST all be the same numbers: one test MUST assert that on a mixed fixture
  - **FR:auto.skipped** (P2): After each fill Host MUST log `driver.auto.skipped` with each PR a group wants an action on that it did not queue (cooldown, parked, a board read after its check) and its reason, and the count of PRs with no change; it MUST NOT log the same list twice in a row
  - **FR:auto.draft** (P1): Host MUST NOT start an AI review, update, assist, or comment fix by itself on a PR where the owner has a draft review on GitHub; it MUST drop the worklist item, show the reason `You have a draft review` on the row, and write one History entry
  - **FR:auto.draft.autopilot** (P1): Host MUST hold the sweep that an Autopilot click queued while the PR has a draft review of the owner, with the reason `waiting for your draft review` and the row place `Waiting: your draft review`, and MUST start it once the owner submits the review
  - **FR:auto.count** (P1): Host MUST answer the number of worklist items that wait to start as `autoWaiting` (`FR:$driver-view`)
  - **FR:auto.migrate** (P1): At start, Host MUST remove each saved action and queued request that an earlier build's Auto-sweep queued, as its log names them, and MUST keep each one the owner asked for
    - **FR:auto.migrate.match** (P1): Host MUST count a saved action as made by Auto-sweep only when it is a sweep or a review, the log names a request of Auto-sweep with its PR and its kind in the request file, and the log entry is less than 5 seconds from the action; Host MUST keep any other entry, and any entry whose PR and kind also has an open request of the owner
    - **FR:auto.migrate.backup** (P1): Before it removes an entry, Host MUST copy the saved actions file and the request file to `{file}.bak-{yyyy-mm-dd}`, and MUST log the count it removed and the count it kept
  - ~~**FR:auto.drain**~~: [deprecated: FR:queue.process] Host MUST start the backlog whenever the driver is not paused, even with Auto-sweep off and between looks, and MUST start an action the owner asked for before a worklist item, but MUST NOT hold the worklist back for an owner action that waits (`FR:run.order.tier`)
    - **FR:auto.drain.fill** (P1): Host MUST add the PRs a board read shows as changed to the worklist right after each read, with no wait for the interval and with Auto-sweep off; Auto-sweep MUST only read the board on a timer (`FR:auto.tick`) and MUST NOT gate the processing
    - **FR:auto.drain.stall** (P1): When the backlog has items, free session slots exist, nothing runs, and no cap or hold applies for 3 minutes, Host MUST log `driver.stall` with the reason of each blocked item, clear the cooldown and the park of each, and claim them again
  - **FR:auto.map** (P1): Host MUST map the group of the last board read to the AI action, and give no other group an action:

    | Group | Action |
    | --- | --- |
    | Needs review > Waiting for AI review (`FR:reactor/queue/groups.review.pending`) | review |
    | Needs Autopilot > Approved by others, Needs attention, Pending review, Draft (`FR:reactor/queue/groups.autopilot`) | sweep, only when it changed after Reactor first saw it (`FR:auto.changed.first`) |
    | Autopilot PR (`FR:reactor/queue/groups.sweep`) | sweep, queued by need; waits only on a named gate |

    The owner's drafts get a sweep; a draft of another person gets an action only when the owner asks for it. A PR in a session gets none. The command of each action follows the repo (`FR:reactor/actions/dispatch.command.catalyst`)
  - **FR:auto.replied** (P1): Host MUST map a Pending changes PR with `detail.authorReplied` to a review action in Queued for AI, and MUST answer `escalate` with the reason for one the AI stopped trying or handled with no answer
  - **FR:auto.perpr** (P1): Auto-sweep MUST NOT write a queue request: its checks and its AI sessions run from the worklist (`FR:auto.worklist`), and an action the owner clicks stays a request that Host never clears except when it is stale
  - **FR:auto.handled** (P1): Host MUST count a PR that a run handled before as changed only when it changed after the end of that run: a new head commit, a new review or comment (`FR:reactor/queue/rows.fields.activity`), or a new blocker (`FR:reactor/queue/rows.blockers`); the exception is an Autopilot PR with a merge conflict, open threads, or a failing check (not a running one), which always counts as changed, subject to the cooldown
    - **FR:auto.handled.need** (P1): Host MUST queue an Autopilot PR by need, not by change: a PR is idle only when it waits on a named gate (a running check, a required reviewer, a registry park, or a cooldown) or when its last run ended and nothing changed since; every other open Autopilot PR that is not a draft, paused, or WIP is queued whatever its fingerprint says; one function (`needOf`) holds the rule and the waiting reasons, a run that changes nothing needs no second pass when the PR has only a label, and goes to the owner (`FR:auto.idle.cause`); the author and the merge queue are not in the row data, so they are no gate yet
    - **FR:auto.noop** (P1): A PR that an owner-blocked state (a conflict, an open thread, a failing check) keeps in the worklist MUST wait for a change when the run that handled it changed nothing the PR shows: the baseline after the run equals what the PR showed when the run started; a push, a comment, or a new label is a change, and the owner's own request always runs
    - **FR:auto.handled.labels** (P1): A change of a label MUST count only when the decision logic reads it: the Autopilot, Paused, and WIP labels of the policy and any `Needs:` label (`detail.labelKey`); Release and importance labels MUST NOT count; a label Reactor set during its own run sets the baseline
      - **FR:auto.handled.labels.managed** (P1): `Needs: Attention` and `Needs: Review` MUST NOT count: Catalyst sets them from the PR state, and repo bots can remove them
    - **FR:auto.handled.baseline** (P1): Host MUST take what the first board read after the end of a run shows as the mark of the PR
    - **FR:auto.handled.upgrade** (P1): A mark with no activity MUST get the activity of the first row that has some, with no change counted when the PR was not updated after the mark
    - **FR:auto.noverdict** (P1): A PR in Waiting for AI review that no review of the current head gave a verdict MUST be queued for one review for each head commit, whatever mark it has; a review that still leaves none MUST NOT run again for the same head
    - **FR:auto.handled.any** (P1): Every run of the PR that ends done MUST set its mark, an Auto-sweep AI session or one the owner asked for, but not a programmatic check or a status update (`FR:status.run`)
    - **FR:auto.handled.fallback** (P2): When the host has no mark of the PR but its registry has a run, Host MUST count the PR as changed only when it was updated after the end of that run
    - **FR:auto.handled.keep** (P1): Host MUST keep the mark of each PR (the end of its last run and what the board showed then) in `~/.xe/reactor/auto.json` across restarts, for at most 2,000 PRs, and drop the mark of a PR that left the board
  - **FR:auto.feedback** (P1): Host MUST sweep an owner PR in a Needs Autopilot group that has open threads or a change request (an outdated thread that nobody resolved counts), whatever its draft state or Autopilot label, once when first seen and again while the feedback stays open and the last run changed something; draft and Autopilot gate only the merge and marking ready; a PR with no feedback stays need-based
  - **FR:resolve.threads** (P1): The sweep MUST resolve a review thread on an owner PR with the Autopilot label when an agent started it, its last comment is an agent reply (kind Reply, or a reply that names a commit), and the commit is in the history of the PR head or the thread is outdated; it never touches a thread another person started or joined, never unresolves, resolves at most 10 a pass and at most one pass in two minutes, writes one History entry (`Resolved N answered threads`), and runs only while `queue.autoResolve` is on (default on)
  - **FR:resolve.guard** (P1): The guard MUST allow the `resolveReviewThread` mutation through `gh api graphql` in every layer (run hook, chat guard, hook file); the hook file is run by path before each Bash call, carries a stamp of its rules, and the host logs when a start rewrites it with other rules
  - **FR:auto.changed.first** (P1): A Needs Autopilot PR that no run handled MUST get a mark when Host first sees it, with no action and no extra GitHub call
  - **FR:auto.dedupe** (P1): Host MUST NOT add an item for a PR that has an open request, a worklist item, or a live run
  - **FR:auto.cooldown** (P1): Host MUST NOT add an AI session for a PR within 60 minutes of the start of the last one for that PR; a programmatic check does not start the cooldown
  - **FR:auto.retries** (P1): Host MUST retry a failed worklist item as a request (`FR:run.retry`), and MUST NOT add an item for a PR whose last worklist item is parked (`FR:run.retry.giveup`) until the PR changes on the board or its park time passes (`FR:park`)
  - **FR:park** (P1): A parked worklist item MUST leave the worklist and hold no other PR; Host MUST add it again after 1 hour, then 4 hours, then once a day, or at once when the PR changes; Host MUST answer each parked PR in `parked` with the time, the error, and the next try, and add a History note that names the PR and the error
    - **FR:park.repeat** (P1): Driver MUST park a worklist item, a status update, or a request of the owner that failed twice (a WIP label of someone else counts as a failure) in a row with the same signature (the error with its numbers and hashes taken out), write one History entry with the cause, raise the notice of the failure for a worklist item, and run it again when the PR shows a change or after four hours; a parked item shows in the queue with its cause, and a saved comment, a resolve, a rerun, and a live-test step are never parked
    - **FR:queue.limiter** (P1): Driver MUST name the one limiter that keeps work from starting in one line (`limiter` of the queue and of the flyout): a hold on the driver, else the parked work with its cause; parked work MUST show once, as parked, and count as no queued work.
    - **FR:park.persist** (P0): Driver MUST save each parked PR in its state file and keep it parked across a restart, so a failing action is not tried again at each start
    - **FR:queue.one** (P1): Driver MUST derive Queued for AI from the one worklist: its rows, the nav and flyout totals, and the subgroup counts MUST equal the running and waiting items, a PR the next look will act on is no item, and a rebuild of the queue MUST keep the marks of handled work so it adds none
    - **FR:auto.resolve.pass** (P1): Driver MUST run one more pass on an owner-blocked PR whose last run changed nothing, as the plain command of the kind with no custom task; a second pass with the same blocker fingerprint MUST NOT run; and code MUST author no question, so a decision exists only when a run returns a REACTOR-QUESTION
  - **FR:run.prompt.minimal** (P1): The message of a run MUST be the command alone, such as `/catalyst:pr-sweep 32 autonomous`, plus the owner comment when one exists and, for a review, the one line that names the verdict word. Reactor MUST NOT add rules, a report format, a trailer, or the context of earlier runs: Catalyst owns the rules, and the hook guard and the environment (`CATALYST_DRIVER=reactor`) hold the limits.
  - **FR:run.terse** (P2): Chat sessions and runs MUST append one short terse output block to their system prompt, never to the message of a run. The setting `queue.agent.terse` MUST turn it off; it is on by default and shows in Settings > Agents with an info balloon.
  - **FR:run.workers** (P1): A run MUST cap its test workers at 2, through the environment and one system prompt line, so runs at once do not use up the memory of the machine; a cap the owner set in the environment wins
    - **FR:auto.idle.never** (P1): A PR the sweep acts on MUST be queued, or have a named cause that ends on evidence: the queue rule and the explanation of a PR MUST agree (a PR with a blocker only its owner side can clear always has work), and the worklist MUST fill from the board each minute while a session is free and no work that can start waits (a parked or held item is no such work), so no PR rests until the next timed look
    - **FR:run.allow.default** (P1): Every run of a PR the signed-in owner wrote in the repo itself, or took over (`FR:switch.untrusted`), MUST use any command and any file of its own folder with no prompt, under the one shell policy (the deny list and the guard hook, shared with the chat), so `gh api`, compound commands, and `npx catalyst` run
    - **FR:run.bypass.owner** (P0): A run MUST skip the permission prompt only on a PR the signed-in owner wrote in the repo itself; a run on any other PR MUST keep the allow list
    - **FR:run.prompt.noask** (P1): The prompt of a run MUST NOT ask the owner for a permission, because a step that needs one ends the run as failed with the tool named (`FR:run.refused`)
    - **FR:run.prompt.edit** (P1): The instructions of each run and chat MUST say `Edit files with the edit tools, not with scripts.`
    - **FR:run.prompt.tone** (P2): The instructions of each run and chat MUST ask it to stay positive, blame no one, and say what is needed when stuck; where the Tori chat can be opened, it MUST also suggest that the owner ask Tori
    - **FR:run.prompt.own-fix** (P0): The instructions of each run and PR chat MUST ask it to fix a problem on its PR without asking first, and MUST NOT let it give what Reactor does as a reason to hold back
    - **FR:run.prompt.instructions** (P0): A run and a chat MUST load the user settings and the user `CLAUDE.md` of the owner, so Host MUST NOT narrow the setting sources of an agent (except as `FR:switch.untrusted.settings` says, which keeps the user source) nor drop `HOME` or `CLAUDE_CONFIG_DIR` from its environment
      - **FR:run.prompt.instructions.above** (P1): A local run and a chat of a repo MUST also get, in the system prompt, the `CLAUDE.md` files in the folders above the owner's own clone of that repo, up to the home folder, within a size limit; Host MUST NOT put that text in a command line it records, a log, a repo, a PR, or a cloud run
    - **FR:run.refused.complaint** (P1): A run with a recorded refusal whose report asks the owner to allow a step or says a tool is blocked MUST fail with no retry as a fault of Reactor for the doctor, and never become a decision; the words of a report alone MUST NOT fail a run
    - **FR:run.reason** (P0): Every failed, timed-out, or unstarted run MUST record a reason: its own, else the last reason of its request, else a sentence that says it ended without one and points to its log, and keep the exit code, when known, in the run details; the notice of the failure MUST list the trail of the request under its details, and the group `Runs failed in {alias}` MUST carry the most common reason of its notices as `groupReason`
    - **FR:run.reason.finished** (P0): A finished entry of the queue MUST carry the kind the owner asked for (`autopilot`, `run-now`, `loop-autopilot`), so the page matches it to the click
    - **NFR:ai.thrift** (P1): Reactor MUST spend AI only where it adds value: build the review brief from the review and comments that exist before it runs a new pass; keep one pass for each head commit and last comment; prepare briefs only for the next three cards of Focus; send only the blocker text and a short report limit of 120 words; and use the smallest model the settings allow
    - **FR:brief.lazy** (P1): Driver MUST ask one lean AI review for each of the next three Focus cards that has no brief, and for no other PR
    - **FR:brief.cache** (P1): Driver MUST keep the head commit and last comment each brief was asked for, in a file that survives a restart, and MUST NOT ask again for the same pair
    - **FR:brief.model** (P1): A lean pass MUST run on the model of the setting `queue.briefModel`, Haiku when it is empty or not a model name, at low effort
    - **FR:decision.cta.action** (P1): A fix card MUST carry `ctaAction` with its `kind`, `label`, and a host `route` the page calls (sign-in: `POST /api/driver/sign-in`; update-catalyst: `POST /api/catalyst/upgrade`; the rest: the Assist action of the PR), or a `link` for a page-only fix; the page MUST NOT only open the PR
    - ~~**FR:decision.cta**~~: [deprecated: FR:decisions/card.only] (P1): A decision that Reactor raises for its own fix (a sign-in, a Catalyst update or build, a run on this Mac, a result to post, a live test to skip) MUST carry a button `cta` and no question; only an AI REACTOR-QUESTION is a question
    - **FR:decision.notice** (P2): Host MUST show one info notice for all open decisions that says how many wait, updates in place as the count changes, opens Focus on them (`open: focus-decisions`) with the action `Review decisions`, and leaves when none wait
    - **FR:servers.context** (P1): Driver MUST give each server in the servers view and the flyout its PR (`key`, `repo`, `number`), `kind` (`live`, `session`, `other`), `port`, `url`, `project`, `owner` (Reactor or outside), and `stoppable`, as additive fields
    - **FR:servers.stop** (P1): Driver MUST stop one server by pid with `POST /api/driver/server/stop`, gracefully, only when Reactor started it, refuse any other with the cause, and write one History note
    - ~~**FR:auto.idle.cause**~~: [deprecated: FR:auto.idle.never] Driver no longer raises a `no-change` decision for an idle PR; it queues sweep work, names the gate, and clears an old `no-change` decision
    - **FR:auto.idle.label** (P1): An Autopilot PR that carries a `Needs:` label and has no blocker and no named gate (a pending check or a requested reviewer) MUST get a run whatever its mark says, and no group holds an idle Autopilot PR (`FR:reactor/queue/groups.sweep`): a mark from first sight, or from an older host, is no run, so that PR is queued; a run that changes nothing needs no second pass aimed at blockers, and goes to the owner (`FR:auto.idle.cause`)
    - **FR:auto.merge** (P1): Host MUST queue an Autopilot PR that is approved with no blocker and no gate for the merge step of the sweep (`catalyst pr`, the existing guarded merge, mocked in tests), and show it in Queued for AI > Updates, marked merge while it waits; when the merge attempt fails or changes nothing, Host MUST raise the Needs decision with the cause (`FR:auto.idle.cause`); no Autopilot PR rests merge-ready for longer than one sweep pass without a visible reason
    - **FR:auto.place** (P1): Host MUST place each open Autopilot PR with one function (`place`): work or its merge (Queued for AI, with `next sweep in N min` for the cooldown), a named gate (a required reviewer in Waiting on others > Needs review with the reviewer named; a running check, the author, a merge queue, or a registry park in Waiting), or the owner (Needs decision with the cause); no Autopilot PR is idle
  - **FR:auto.governor** (P1): Host MUST start each worklist item only through the governor, as any other run
- **FR:depends** (P1): Host MUST show a PR that waits on another PR in Waiting with the named gate `PR N`, start no sweep on it, and queue it at once when the blocker merges or closes; Reactor reads dependencies and never writes one
  - **FR:depends.read** (P1): Host MUST read the native list of a held PR at most once in 10 minutes and for at most 5 PRs in one pass, and the body lines with no call
  - **FR:depends.boost** (P2): Host MUST raise the sweep priority of a PR that others wait on, with the reason `Unblocks PR N`
  - **FR:depends.cycle** (P2): Host MUST ignore a dependency cycle and log it once
  - **FR:depends.ai** (P2): Host MUST take the PRs the AI pass names for a changed report as a dependency source, with no extra call
  - **FR:depends.stack** (P1): Host MUST count the PR that a PR is stacked on (`FR:rows.blocked-by.stack`) as a dependency source
- **FR:auto.audit** (P2): Host MUST log each action it adds to the worklist with the PR, the kind, and the group

### FR:governor: Keep runs inside a capacity budget

Project Maintainer needs a cap on sessions, servers, CPU, and memory so that automatic runs never bog the machine down.

- **FR:governor.config** (P1): Host MUST read these keys, each with a default
  - `queue.agent.maxSessions` — default 3; the old key `queue.agent.maxWorkers` is read when this is missing
  - `queue.agent.maxServers` — default 1
  - `queue.agent.cpu` — `high/low` percent, default `80/60`
  - `queue.agent.mem` — `high/low` percent, default `85/70`
  - `queue.driver.nearPercent` — the share of each limit that counts as near, percent, default 80, range 50-99
- **FR:governor.sessions** (P1): Host MUST start no run while the active sessions equal or exceed the session limit
  - **FR:governor.sessions.ai** (P1): Host MUST count only AI sessions against the session limit, in the Local sessions count, the flyout, and the session list: a run with no AI (`update-status`) counts as no session and no server, still shows in History and Queued as a check, and waits only for the CPU and memory hold; Host MUST answer such a run in `runs` as kind `status` with backend `check`
- **FR:governor.servers** (P1): Host MUST start no work that starts a live-test server while the active servers equal or exceed the server limit; any other work (review, sweep, assist, comment) MUST NOT wait for a server, and only the session limit, CPU, and memory gate it
- **FR:governor.hold** (P1): Host MUST hold new runs when CPU or memory rises above its high mark
  - **FR:governor.hold.resume** (P1): Host MUST resume new runs when both CPU and memory are below their release mark: the low mark, or 5 points under the high mark when that is higher
  - **FR:governor.hold.live** (P1): Host MUST compute the hold again from a fresh sample at each sample and at each check the page asks for
  - **FR:governor.hold.smooth** (P3): Host MUST average the last 3 samples before it compares them
- **FR:governor.nokill** (P1): Host MUST NOT stop a run because of load; it checks the limits only before it starts or resumes a run
- **FR:governor.sample** (P1): Host MUST sample every 5 seconds with `node:os` for machine CPU and memory, on macOS and Windows
  - **FR:governor.sample.cpu** (P2): Host MUST compute CPU from the change in `os.cpus()` times between two samples
  - **FR:governor.sample.mem** (P1): Host MUST compute memory as used over total, from `os.freemem()` and `os.totalmem()`, except on macOS, where it MUST count the free, inactive, and speculative pages of `vm_stat` as available
- **FR:governor.tree** (P2): Host MUST measure CPU, memory, and server count of each run from the process tree under the run's pid
  - **FR:governor.tree.mac** (P2): Host MUST read the tree with one `ps` call on macOS and Linux
  - **FR:governor.tree.windows** (P2): Host MUST read the tree on Windows with a CIM query
    - **FR:governor.tree.windows.mem** (P3): Host MAY show memory only on Windows
    - **FR:governor.tree.windows.rate** (P3): Host MUST read the tree on Windows at most every 15 seconds
  - **FR:governor.tree.fail** (P2): Host MUST show a run with no figures, not fail it, when the tree is unreadable
  - **FR:governor.tree.server** (P3): Host MUST count a process in the tree as a server when its command matches `queue.agent.serverPattern`
- **FR:governor.near** (P1): Host MUST call a metric near when its use reaches `queue.driver.nearPercent` percent of its current limit, and over when it passes the limit, at each sample
- **FR:governor.top** (P1): Host MUST find the top 3 consumers of memory and of CPU on the machine from the one process list read of `FR:governor.tree`, while any metric is near or over
  - **FR:governor.top.group** (P1): Host MUST group the processes by app family: Claude (Claude Code sessions and the Claude app), Docker, dev servers, the macOS app bundle, else a known program name such as Node.js, PostgreSQL, or Google Chrome, else the program file name
    - **FR:governor.top.group.case** (P1): Host MUST merge the names of a group without regard to case
    - **FR:governor.top.group.reactor** (P1): Host MUST put every process that Reactor started (the app, its runs, and their builds and tests) in the one `Reactor` group, so its figure is what Reactor costs
  - **FR:governor.top.figures** (P1): Host MUST give each group its memory, its CPU as a share of the machine, its process count, and how many of its processes Reactor started: the tree of a run or of the host
  - **FR:governor.top.private** (P1): Host MUST show only the app name and a short program stem, never the arguments of a command
  - **FR:governor.top.idle** (P2): Host MUST NOT read the process list for the top consumers while every metric is under its near mark, except to answer `GET /api/driver/usage`
  - **FR:governor.top.count** (P2): `GET /api/driver/usage?top=N` MUST rank N groups for N from 1 to 10 and 3 otherwise
  - **FR:governor.top.@http** (P1): `GET /api/driver/usage` answers the usage now (`FR:$usage`), read on request
  - **FR:governor.top.fail** (P2): Host MUST say `Cannot read the process list.` when the read fails, and keep the driver going
  - **FR:governor.top.windows** (P3): Host MUST rank by memory only on Windows, and say so
  - **FR:governor.top.reactor** (P1): Host MUST rank the top 3 and the Reactor group, with a count of the groups between them (`FR:monitor.usage.others`), when the page asks (`FR:governor.top.@http`), and MUST add the Reactor group after them when it is not among them
- **FR:governor.census** (P2): Host MUST count the dev servers and the Claude Code sessions on the machine, split into those Reactor started and the others
  - **FR:governor.census.server** (P2): Host MUST count a process as a dev server when its command matches `queue.agent.serverPattern`, or when a Node.js, Python, Ruby, Java, .NET, PHP, Bun, or Deno process listens on a TCP port, from one `lsof` (macOS, Linux) or `netstat` (Windows) read at most every 15 seconds
  - **FR:governor.census.degrade** (P3): Host MUST count by the pattern alone when the port read fails
  - **FR:governor.census.list** (P1): Host MUST list each session and server it counts with its pid, app, command stem with the arguments left out, memory, CPU, whether Reactor started it, and the PR of its run
  - **FR:governor.census.limit** (P2): Host MUST NOT count the servers and sessions that Reactor did not start against the limits
  - **FR:governor.census.session** (P1): Host MUST count as a Claude Code session each process whose program is `claude`, by file name, also when its folder path has spaces, such as a session of the Claude desktop app, and each Node.js process that runs the Claude Code script; never the Claude app, its helpers, a launcher that wraps a session, or a process that has ended
  - **FR:governor.census.folder** (P2): Host MUST name the working folder of each session by its last folder name only, from one `lsof` read on macOS and from `/proc` on Linux, and leave it out on Windows, where no list gives it
- **FR:governor.cause** (P1): Host MUST answer `causes` in the view while any metric is near or over: each such metric, the most pressing first, with its use and limit, `near` or `over`, the top consumers, and one text such as `Memory 87%: Google Chrome 3.1 GB, Claude Code sessions 2.4 GB, Docker 1.9 GB.`, and `cause`, the first of them
  - **FR:governor.cause.held** (P1): Host MUST name the top consumers in the reason while the governor holds for CPU or memory, such as `Memory 88% is over 85%: Google Chrome 3.1 GB, Docker 1.9 GB.`
  - **FR:governor.cause.count** (P2): Host MUST name the split for sessions and servers, such as `Servers 2 of 2: 2 by Reactor, 3 other.`
- **FR:governor.external** (P4): Host MAY list other Claude Code sessions and count their load
  - **FR:governor.external.limit** (P3): Host MUST NOT count those sessions against the session limit
- **FR:governor.output** (P2): Capacity (@req FR:$capacity) — each metric with `used` and `limit`, and the binding metric

### FR:view: See each session, server, and folder

Project Maintainer needs Monitoring to name each session and server in plain words so that the owner knows what runs and what Reactor can stop.

- **FR:view.sessions** (P1): Host MUST answer `sessions` in the view at each sample (`FR:$session`): each Claude Code session on the machine, Reactor first
  - **FR:view.sessions.name** (P2): Host MUST name a session by its title or first prompt when the host can read it, else by its folder name, never by its command
  - **FR:view.sessions.kind** (P1): Host MUST tell the kind from the program and its flags: `Claude Desktop`, `CLI`, `Reactor run`, or `Other`
  - **FR:view.sessions.age** (P1): Host MUST read the start time from the process start, such as the `etime` of `ps`
  - **FR:view.sessions.status** (P2): Host MUST call a session `active` while its tree uses at least 1% CPU, and `idle` otherwise
  - **FR:view.sessions.stop** (P1): Host MUST mark only the sessions Reactor started as stoppable
  - **FR:view.sessions.run** (P1): A session of a Reactor run MUST carry the `repo`, `number`, `title`, `command`, and `ranWith` of its run (`FR:registry.record.pr`); any other session MUST carry its own command line, redacted and cut to 300 characters, as `command`
  - **FR:view.sessions.figures** (P1): Host MUST give each session and server the CPU and the resident memory summed over its process tree, the root and every descendant, with CPU in percent of one core as Activity Monitor shows it
    - **FR:view.sessions.figures.run** (P1): Host MUST list each active run that has a pid as a session at each sample, with the figures of its tree from that sample, when the last census does not show it yet
    - **FR:view.sessions.figures.cost** (P2): Host MUST build the process tree in one pass over the process list
- **FR:view.servers** (P1): Host MUST answer `servers` in the view at each sample (`FR:$server`), each with the session that started it when its parent chain leads to one
- **FR:view.workspace** (P1): Host MUST answer `workspace` in the view: the worktrees root as a read-only path, the worktrees under it, the run-local branches, and the disk the root and the cache clones use, read again at most every 60 seconds
- **FR:view.agent** (P2): Host MUST answer `agent` in the view: the email that `claude auth status` names, read only from the last check (`FR:preflight.check`), and `via` as `Claude CLI`; Host MUST NOT write the email to the log

### FR:context: Carry what a run learned to the next run of the PR

Project Maintainer needs each run of a PR to start from what the last run learned so that no run starts cold.

- **FR:context.comment** (P1): Host MUST keep the context of a PR in one PR comment that it edits in place, marked `<!-- reactor-context -->`, with the sections Decisions, Open threads, and Suggested tasks
  - **FR:context.comment.empty** (P1): Comment MUST show only the sections that have items, and Host MUST NOT add a comment when none has
  - **FR:context.comment.data** (P1): Comment MUST hold the last report and the session id as hidden JSON, never as visible text
  - **FR:context.comment.own** (P0): Host MUST read only the owner's own marked comments, so no other person can plant context
  - **FR:context.comment.duplicates** (P2): Host MUST keep one marked comment and hide each extra one as a duplicate
  - **FR:context.comment.mine** (P0): Host MUST NOT post the comment on a PR that another author opened; its context stays on this computer
  - **FR:context.write.once** (P1): Host MUST write one PR's comment one at a time, so it never adds a second

  - **FR:context.comment.prefix** (P1): A comment Reactor writes MUST start with `⚛️ [Catalyst][Reactor]`; Host MUST read a comment with the older prefix `🤖 [AI]` as Reactor's, open or closed, and write the new prefix when it edits it
  - **FR:context.comment.driver** (P1): Host MUST set `CATALYST_DRIVER=reactor` and `CATALYST_DRIVER_TRAILER` (the exact commit trailer line of Reactor) in the env of every run it starts on this computer, and tell a cloud run in its prompt
  - **FR:review.verdict.prompt** (P1): The prompt of a review run MUST ask for one final line `REACTOR-VERDICT: <approve | request-changes | wait | escalate | publish>`, and `publish` only when the run saved a draft review and did not submit it
  - **FR:review.verdict.publish** (P2): The verdict `publish` MUST reach the board as `publish`; a `publish` verdict with no pending draft left MUST show as Waiting for AI review
  - **FR:review.verdict.parse** (P1): Host MUST read the last such line of the report of a finished review run; `changes` and `request changes` mean `request-changes`, any other text is `unknown`, and a report with no line has no verdict
  - **FR:review.verdict.store** (P1): Host MUST keep the verdict with the head commit the board showed when the run ended, in `~/.xe/reactor/verdicts.json` for at most 500 PRs, give it to the board as a report, read the board again, and write `driver.verdict` to the log; a new head commit drops the verdict
  - **FR:context.write** (P1): Host MUST write the comment itself from the agent's final report after each run
  - **FR:context.write.same** (P2): Host MUST NOT write the context comment when it already holds the same body
  - **FR:context.write.visible** (P1): Host MUST NOT edit the context comment when only its hidden data would change, except for a cloud run
  - **FR:context.cache** (P2): Host MUST keep a cache of the comment at `~/.xe/reactor/context/{owner}/{repo}/{n}.md`, and read the comment when the cache is missing
- **FR:context.prompt** (P1): Host MUST load the context into the prompt of every run, local or cloud
- **FR:context.resume** (P2): Host MAY start a local run with `claude --resume {session id}`, from the id in the `stream-json` output of the last run
  - **FR:context.resume.fallback** (P1): Host MUST start a new session with the context in the prompt when there is no id or the resume fails
  - **FR:context.resume.check** (P1): Host MUST resume only a session whose saved file Claude Code keeps in the project folder of the working folder of the run; for any other id it MUST log `Saved session not found, starting a new one` and start a new session for the same PR and action, with no failure, no retry count, no park, and no notice
  - **FR:context.resume.lost** (P1): Host MUST treat a resume that Claude Code answers with `No conversation found` as a lost session, never as a failure: it MUST start a new session as `FR:context.resume.fallback` does, with no retry count, no park, and no notice, and add a `warning` History note (`FR:severity`)
- **FR:context.clean** (P1): Host MUST delete the cache and mark the comment closed in its header once the PR is merged or closed (`FR:clean.merged`)
- **FR:context.history** (P2): Host MUST answer the last 200 notes as `notes` in the view and keep them in `~/.xe/reactor/driver.json`
  - **FR:context.history.complete** (P1): Host MUST add a History note for each owner click that acts and for each check with no AI, with the time, the friendly repo and PR number, what happened, and the outcome `done` or `failed` with its cause, and MUST add no notice for a success
  - **FR:context.history.merge** (P1): Host MUST update a note in place when the same PR and action repeats within a minute
  - **FR:context.history.when** (P1): Host MUST give each History entry of every kind (a note, a cleanup, a run) a `when`: the local date and time with the time zone abbreviation
- **FR:context.seam** (P2): Host MUST pass the context through the executor interface

### FR:status: Update a stale status by itself

Project Maintainer needs a Catalyst PR whose label is out of date to update itself so that the board shows where it really stands, with no click.

- **FR:status.run** (P1): Host MUST run `npx catalyst pr {number}` through the executor, with no agent and with no rebase of the branch (a conflict is no failure of a status update), for each row marked stale (`FR:reactor/queue/rows.stale`) in a Catalyst repo, with no Autopilot label, that is not a draft, whether Auto-sweep is on or off
  - **FR:status.cooldown** (P1): Host MUST run it at most once per PR in 60 minutes, and not while another run of the PR goes; a failed update waits for the cooldown and is not retried before it
  - **FR:status.changed** (P1): Host MUST run a status update of a PR again only when the PR changed after the last one, as `FR:auto.handled` tells a change, never on the cooldown alone
  - **FR:status.merge** (P1): Host MUST NOT add a merge step of its own; the command merges only when the PR is ready
  - **FR:status.deps** (P1): Before Host runs `catalyst` in a folder, it MUST install the dependencies of the repo once with the package manager its lock file names, MUST run `catalyst` the way a customer does with that package manager so it never downloads, and MUST end the run with `Catalyst is not installed in {repo}.` or the cause of a failed install, with no retry
    - **FR:status.deps.own** (P0): A repo MUST NOT need a change because its Catalyst cannot run `catalyst pr` (absent, not installed, too old, or another package): Host MUST run `pr` of the Catalyst that ships with Reactor, in the folder of the PR with the config of the repo, with no notice and no decision; a repo that declares none needs no install, and a session in a repo with no installed Catalyst MUST still start. With no Catalyst of Reactor, Host MUST name the cause and say to update or reinstall Reactor
    - **FR:status.deps.version** (P1): Except as FR:status.deps.own says, After the install and before Host starts a local session or runs `catalyst` in a folder, it MUST check that `catalyst --version` prints the version of the installed `@xerilium/catalyst`; on a mismatch that FR:status.deps.identity calls a wrong package it MUST start no session, park nothing, count no try, and raise one error notice for the repo with the versions in its details
    - **FR:status.deps.identity** (P1): Host MUST decide that the `catalyst` command is the wrong package from where the command comes from, never from the version it prints. The command is the package when it resolves into `node_modules/@xerilium/catalyst`, or when its wrapper script (a first 8 KB of text, as pnpm, yarn, bun, and Windows write) names `@xerilium/catalyst`. It is another package when it resolves into another package, or its script names one. It is unknown when it shows nothing, and the version check decides. A command of the right package that prints another number MUST run, with a plain note `Catalyst CLI reports X, package is Y`; one that fails its version check MUST stop the run with a plain error and no decision. The headline MUST say `The catalyst command in {repo} comes from another package`, and the details MUST show the command and where it resolves as paths inside the clone, what it printed, and the package version
    - **FR:status.deps.branch** (P1): When the Catalyst on a PR branch has no `pr` command because the branch pins an older release than the default branch, the status update MUST run `pr` as FR:status.deps.own says, and with no Catalyst of Reactor it MUST be skipped with the version; Host MUST log the exact command line of a failed `catalyst pr`
    - **FR:status.deps.self** (P1): In the Catalyst repo itself (root package `@xerilium/catalyst`), Host MUST install, build, and run its own built command, and check that it prints the version of the package and lists the command a run needs; a build that fails MUST raise one error notice that names the cause in its details and says to send it to the Catalyst lead
      - **FR:status.deps.self.fresh** (P0): A worktree made again at the same path MUST be built again before Host runs `catalyst` in it
    - **FR:status.deps.registry** (P1): For the repo's own install only, when its `.npmrc` names `npm.pkg.github.com`, Host MUST give the install the token of the signed-in `gh`, never to another host, never to an AI session, and never in a log
    - **FR:status.deps.serial** (P1): Host MUST run one install at a time for a repo, so the first fills the shared store and the others link from it; a run that is cancelled while it waits MUST stop waiting.
    - **FR:read.priority** (P1): Host MUST give the board read priority over installs: a new install MUST wait while a board read is in flight, for 5 seconds at most, and an install MUST run at a lower priority on macOS and Linux
    - **FR:status.deps.token.owner** (P0): Host MUST run the install of a repo with `--ignore-scripts`, MUST give the sign-in of the owner to it only through `NODE_AUTH_TOKEN` or `NPM_TOKEN`, and only for a PR the signed-in owner wrote in the repo itself, never for the PR of another person or of a fork; the same holds for the token of the merge step
    - ~~**FR:decision**~~: [deprecated: FR:decisions/card.retired.own] (P1): When a repo's `catalyst` command is not the Catalyst package, Host MUST raise one Needs decision row on the PR (`Fix Catalyst`) and MUST NOT ask in a notice or a dialog; Host MUST keep the row in its own file
      - ~~**FR:decision.replace**~~: [deprecated: FR:decisions/card.retired.own] (P1): The owner's Assist on that PR MUST be the ack: Host MUST run an AI session that replaces the package with the repo's own `@xerilium/catalyst` without the Catalyst check, take the row off while it runs, remove it when the run succeeds, and put it back when the run fails
      - **FR:decision.credential** (P1): Only when the registry answers that access is denied (401 or 403) in a status update, Host MUST raise one Needs decision row that names the one step the owner takes, with a `Try again` button and no reply box; for a PR of the owner the step is `gh auth refresh -s read:packages`; the next status update that passes or fails for another cause clears the row, and a row raised by the older rule, which took any 404 for a denial, is dropped when Host loads
      - ~~**FR:decision.pin**~~: [deprecated: FR:decisions/card.retired.work] (P1): When the PR pins a package version that the registry does not have, Host MUST raise a row (`stale-pin`) that says so, never a credential row, with one button `Update the PR`; its AI run merges the default branch into the PR branch, and MUST NOT run the failing install first
      - **FR:decision.retry** (P1): `POST /api/driver/status/retry` with `{key}` MUST take the row off and run the status update of that PR once, without its cooldown
      - ~~**FR:decision.fix**~~: [deprecated: FR:decisions/card.retired] (P1): Every cause that needs the owner MUST be a Needs decision row with the cause and the proposal, never a notice that tells the owner what to do; the owner's Assist on the PR is the ack, and it runs the fix by AI: an old Catalyst is upgraded, a Catalyst build is fixed, a missing or wrong Catalyst is replaced, and a run that settles it clears the row
      - ~~**FR:decision.build**~~: [deprecated: FR:decisions/card.retired] (P1): A Catalyst build that fails MUST be tried once more by itself before its decision row (`catalyst-build`) is raised with the cause
      - ~~**FR:decision.cloud**~~: [deprecated: FR:decisions/card.restate] (P1): A run that ended blocked, and a cloud run with no result, MUST raise a decision row (`run-blocked`) with one action that fits its blocker (`FR:run.blocker`): `needs-local` offers `Run on this computer`; `needs-owner` lists the steps of the owner and the link of a step, and offers only `Retry`, which runs the same action again where it ran (`POST /api/driver/blocked/retry`); `unknown` says Reactor does not know what the run needs and offers `Open session`, or `Open PR` with no session
      - **FR:run.blocker** (P0): Each run, cloud and local, MUST be told to report why it ended blocked in one fixed line with the type `needs-local`, `needs-owner`, `waiting`, or `unknown`; Host MUST take the type from that line only, never from free text; an owner blocker MUST end with the `REACTOR-QUESTION` form (`FR:reactor/decisions/card.shape`); a line of another shape, and an owner blocker with no step, MUST count as `unknown`; a cloud session that cannot start MUST count as `needs-local`
      - **FR:run.wait** (P0): A run that only waits for CI, a reviewer, another PR, or an agent (type `waiting`, or owner or unknown steps that are all waits) MUST end done, with no try, park, decision, failure notice, or doctor; the PR MUST say what it waits for until it changes
        - **FR:run.wait.ci** (P0): A wait for CI only MUST end once a board read after the run shows a failed check and no rerun of Reactor runs: nothing is left to wait for
        - **FR:run.wait.wip** (P0): A wait for the WIP label MUST NOT hold a PR, and each run MUST be told not to run `catalyst pr`
        - **FR:run.wip-own** (P1): Each run MUST be told that Reactor added the WIP label on its PR for this run, so it counts as added by the run, and the PR is never skipped or reported for it
      - ~~**FR:decision.stray**~~: [deprecated: FR:decisions/card.retired.work] (P1): A cloud comment that holds only a file name MUST raise a decision row (`stray-comment`); Assist runs an AI session that posts the real result, and the row leaves when the PR no longer has such a comment
    - **FR:status.deps.command** (P1): Except as FR:status.deps.own says, Before Host runs `catalyst pr` in a folder, in the status update or the merge step, it MUST check that `catalyst --help` lists a `pr` command; on a Catalyst that lists none it MUST NOT run it, MUST name the installed version and the missing command, and MUST raise the error notice with the fix `Upgrade Catalyst in the repo`
- **FR:cause** (P1): Host MUST name the cause of a failed package or `catalyst` command in plain words only when its output shows it, else use a generic sentence, and keep the raw error line in the details; a registry denial and a missing package MUST name the package and the registry; a 404 of GitHub Packages alone proves neither, so Host MUST read the versions of the package with the sign-in of the owner when `FR:status.deps.token.owner` allows it, and say `The PR pins {pkg} {version}, which the registry does not have` when they do not hold the version, a denial when GitHub refuses the read, and else that the version is missing or access is denied, and the reason `catalyst` prints with its code MUST be the cause
- **FR:severity** (P1): Host MUST level every notice (`kind`) and History note (`level`) by one rule: `error` when Reactor cannot proceed, `warning` when it proceeded despite a problem, and `info` for normal work
- **FR:status.history** (P2): Host MUST add a History note (`FR:$note`) for each run, and a `warning` notice (`FR:$notice`, `FR:severity`) for each failure
  - **FR:status.details** (P2): Host MUST give the details of an open or resolved notice by its id: the notice, its PR and link, and the output of the command that failed; the Details action of a failed status update MUST open them, not the log file
    - **FR:status.details.keep** (P2): Host MUST keep only the last 8 KB of that output, with each token and secret value hidden and each home folder written as `~`
  - **FR:status.history.plain** (P1): A notice of a failed status update MUST name the PR (`FR:block.notice.names.pr`), say the cause (`FR:cause`) or, with no clear cause, `catalyst pr {number} did not finish.`, and offer `Details`, which opens its details (`FR:status.details`); Host MUST write the whole output of the command to the log
  - **FR:status.permanent** (P0): When GitHub does not find something that `catalyst pr` sets on a PR, Host MUST say what is missing and the fix (a bot author cannot be assigned: a fault of Catalyst), MUST NOT run a status update of that PR again until the PR changes, across restarts, and MUST let Auto-sweep go on with the other work on the PR
    - **FR:status.permanent.bot** (P0): A status update that fails only because an older Catalyst assigns a bot author MUST end as skipped, with no notice and no park
- **FR:config.history** (P2): Host MUST add a History note (`FR:$note`) of kind `config` for each setting that a save changes, with the key, the old and the new value, the time, and `by` set to `owner`; the note MUST name the setting as the Settings page does, MUST go to History only, and MUST NOT raise a notice
  - **FR:config.history.collection** (P2): Host MUST write one History entry for each collection, however many settings or saves change it, and MUST update it in place: `{name} collection created` while the collection is new in this session, `{name} collection updated` after, and `{name} collection deleted` when it is deleted, which wins; the entry MUST keep what changed as its items
- **FR:notice.once** (P1): Host MUST keep one notice for each id and one for each PR or repo cause: a second notice with the same id MUST update the first in place, a newer offer to run a PR locally MUST replace the older one, and a repeated failed AI test MUST update the one test notice
  - **FR:notice.fix.once** (P1): The text of a notice MUST NOT repeat its fix; the fix shows once, in `fix`
  - **FR:notice.fix.reactor** (P0): The fix of a notice MUST NOT ask the owner to change a repo to work around Reactor
- **FR:notice.group** (P1): Host MUST give every notice `group`, a stable code and the repo with no PR number (such as `status.install-failed:owner/repo`), and `groupTitle`, a plain title for the group; a resolved notice MUST keep the group of its open notice; `text` stays as it was and a notice with no group still shows
- **FR:notice.persistent** (P1): Host MUST set `persistent: true` on each notice about the state of the whole driver (sign-in, hold, check, AI test, rate limit, pause, stall) and on no other
  - **FR:notice.network** (P1): While the network is down, Host MUST raise one network notice and MUST add no failure note or notice for a PR whose status update failed for want of a network
    - **FR:notice.network.probe** (P1): Host MUST ask the network every 30 s while it is down, and MUST clear the hold and the notice at the first answer, because a held driver starts no run that could clear it
    - **FR:notice.network.retry** (P1): When the network returns, Host MUST drop every wait and retry the parked work at once
- **FR:notice.details** (P2): The details of a notice about a repo or a PR MUST carry the repo as `owner/repo`, its friendly name and its page, the PR by its friendly name with its link and title, the session link of a cloud run, and the time as an absolute local date and time with the time zone; a relative time MUST be a page helper only

### FR:registry: Know what runs and where

Project Maintainer needs a list of every session and server Reactor started so that nothing runs unseen.

- **FR:registry.@http** (P1): Interface: HTTP on the loopback address
  - **FR:registry.@http.list** (P1): `GET /api/runs` answers the runs (`FR:$run`)
  - **FR:registry.@http.stop** (P1): `POST /api/runs/{id}/cancel` stops one run
  - **FR:registry.@http.events** (P2): `GET /api/runs/events` streams a change signal when a run or the capacity changes
    > - @req FR:reactor/queue-feed/fresh.@http
- **FR:registry.record** (P1): Host MUST record each run with its PR, kind, backend, pid, start time, status, CPU, memory, and server count
  - **FR:registry.record.pr** (P1): Host MUST record the repo (`owner/repo`), the PR number, and the PR title of the board row with each run
  - **FR:registry.record.command** (P1): Host MUST record as `command` what it sent, redacted (`FR:status.details.keep`), with only the task line of the prompt, such as `/catalyst:pr-review 2435`, `catalyst pr 2435` for a status run, or the exact command of the repo
  - **FR:registry.record.with** (P1): Host MUST record as `ranWith` the exact program and arguments that ran it, redacted, with no prompt and no hook text, such as `claude -p --input-format stream-json --output-format stream-json --verbose --settings <hook>`, `claude --cloud`, or `npx --no catalyst pr 2435` for a status run; `command` and `ranWith` MUST NOT show the same text
  - **FR:registry.record.model** (P2): Host MUST pass `--model` and `--effort` to a local run only when set, from the setting of its action, else the global one, MUST fail a save of an invalid value with a plain message, and MUST record the model and effort of each run; a cloud run takes neither
- **FR:registry.persist** (P2): Host MUST save the registry atomically to `~/.xe/reactor/runs.json`
  - **FR:registry.persist.prune** (P3): Host MUST keep at most 200 finished runs
- **FR:registry.private** (P1): Host MUST refuse a request from another origin
  - **FR:registry.private.body** (P1): Host MUST NOT put a token or a prompt in an answer; the `command` of a run carries only the task line of the prompt (`FR:registry.record.command`)
  > - @req FR:reactor/queue-feed/private.write

### FR:gauge: See capacity at a glance

Project Maintainer needs a capacity ring in the left nav so that the load and the state show without a click.

- **FR:gauge.ring** (P1): Page MUST show a ring in the rail footer made of one segment for each session the limit allows, with a segment filled for each session that runs
  - **FR:gauge.ring.tone** (P2): Page MUST color the ring by the pressure of CPU and memory: ok up to 90% of their limit, warn above 90%, and over above the limit; the sessions count and a hold for load or schedule MUST NOT change the color
  - **FR:gauge.ring.state** (P1): Page MUST show a dashed ring when off and a pause glyph when paused or waiting for capacity
  - **FR:gauge.ring.nocolor** (P2): [@req:exempt=visual rule] Page MUST NOT use color alone to show a state
- **FR:gauge.label** (P1): The rail item MUST read `Sweep`, never `Capacity`, with a dot on the ring in the tone of its state (running, waiting, paused, or off)
- **FR:gauge.tip** (P2): Page MUST label the ring with `Auto-sweep:` and the state, then, while it runs, the binding metric and the CPU, such as `Auto-sweep: Running · Sessions: 2 of 3 · CPU 41%`
  - **FR:gauge.tip.cause** (P1): Page MUST label the ring with the text of `cause` while a metric is near or over
- **FR:gauge.popover** (P1): Page MUST open a popover on a click of the ring
  - **FR:gauge.popover.switch** (P1): Popover MUST be titled `Sweep` and hold one `Auto-sweep` row with its state as a button with a menu (`FR:gauge.popover.state`): `Running`, `Paused`, `Held`, or `Stopping`, each with a dot or glyph, and `Off` as plain text; it MUST NOT show an on/off switch
  - **FR:gauge.popover.state** (P1): The state button MUST open a menu of `Pause`, `Resume`, `Stop and save`, and `Check again`, each item with an icon and a one-line description, where `Stop and save` pauses Auto-sweep, asks every running session to save and stop, and shows `Stopping` with the number left until none runs, with no confirm dialog
  - **FR:gauge.popover.kpi** (P1): The meter band MUST show Servers, CPU, and Memory, each as a label, the value, and `of {limit}`, with no info icon and no count of what runs outside Reactor; CPU and Memory MUST color the value yellow above 90% of the limit and red above it, with no other text; the whole band MUST be one target that opens Monitoring
  - **FR:gauge.popover.setup** (P1): While Auto-sweep is off, the popover MUST be a setup panel: each check with its state and its fix, and `Set up Auto-sweep`, which turns Auto-sweep on once every required check passes; it MUST NOT send the owner to Settings
  - **FR:gauge.popover.running** (P1): While Auto-sweep is not off, the popover MUST show three bands: the header, a band of four meters (`FR:gauge.popover.kpi`), and the active sessions (`FR:gauge.popover.list`), with one notice line between them when there is something to say (`FR:gauge.popover.usage`)
  - **FR:gauge.popover.list** (P1): Popover MUST list the sessions in two groups, `Local sessions` with `{n} of {max}` and `Cloud sessions` with `{n} of {cloud max}`, one line for each repo by its friendly name with its PR numbers in ascending order; a click on a number MUST open the PR inside Reactor
    - **FR:gauge.popover.checks** (P2): The popover MUST list the running work that uses no AI (status checks) as `Checking PRs {running}`, in the row style of the sessions, with no maximum, which it does not have, where the host marks such a run with `backend: 'check'` and sends `checksQueued`; such work MUST NOT count toward the session count or limit
    - **FR:gauge.popover.sessions.columns** (P2): The session lists MUST size the repo column to the narrowest width that fits the longest repo name of all rows, MUST NOT wrap a repo name, and MUST give the PR links the rest of the line with no wrap.
    - **FR:gauge.popover.open** (P2): The flyout MUST open while the pointer is over its button and close when the pointer leaves it and the flyout; a click MUST pin it open until a click outside or Escape.
  - **FR:gauge.popover.order** (P1): The popover MUST show, in this order, the Auto-sweep control on the header line, the notice, Quick actions, Local sessions, Cloud sessions, Servers, Queue, and the meter row (the Monitoring link), with the chevron of a Servers row ending on the same right edge as the counts of the other sections and the test count left of it so nothing shifts from row to row; it MUST hide each section with nothing running and MUST NOT say that nothing runs
  - **FR:gauge.popover.borders** (P2): [@req:exempt=visual rule] Adjacent sections of the popover MUST share one 1px divider, with no margin gap between them and no second border; each section MUST have equal padding at its top and bottom
  - ~~**FR:rebuild**~~: [deprecated: FR:status.menu] The state menu of the flyout MUST offer `Rebuild queue` right after Run now, which asks first (`Clears the PRs set to Retrying later and reads every PR from GitHub once. Requests and runs stay.`) and then calls `rebuildQueue` of the host.
  - **FR:gauge.popover.queue** (P1): The popover MUST show a `Queue` section with the count of pending work in its heading and the time to clear it (`FR:queue.drain`), and MUST list no item below it, with the same totals as the nav count (`view.queue.totals`)
  - **FR:gauge.popover.servers** (P1): Servers MUST show one row for each running test server: one text `{repo} {pr}: {title}` that stays inside the container and cuts with an ellipsis, where only the PR number is a link that opens the PR in Reactor, and the test count; the row MUST NOT show an external-link icon
  - **FR:gauge.popover.tori** (P3): Popover MUST show a `Tori` section after Servers with the count in its header and a row for each PR whose `detail.tori` is `fixing` (repo, number, one line of `what`), a click opening the PR, and MUST hide the section when none; the PR list, its groups, and its rows MUST NOT show Tori
  - **FR:gauge.popover.keys** (P2): Popover MUST reach Monitoring from a button with the keyboard, in the KPI band and in the Servers title
  - **FR:gauge.popover.size** (P2): [@req:exempt=visual rule] Popover MUST be 400px wide at most, grow to hold its content, and scroll inside only when the window is too short for it
  - **FR:gauge.popover.auto** (P1): The header line MUST end with one segmented control: an `Auto` segment with a pie, and a state segment (`Disabled`, `Running`, `Paused`) that opens the menu of `FR:status.menu`; the whole control MUST take the color of its state
  - **FR:gauge.popover.pie** (P1): The pie MUST be a filled pie with no numbers whose filled part is the share of the interval left until the next sweep, MUST say the time left in its tooltip, and MUST show only while Auto-sweep runs, in green
  - **FR:gauge.tip.count** (P1): The Sweep button MUST keep its name `Sweep`, and the wide nav MUST show `{active} + {queued}`, collapsed it MUST show `{active}` while any work runs, else `{queued}` in the warning tone
    - **FR:held.signin** (P1): While runs are held because Claude Code is not signed in (`signIn` is `expired` or `none`), the Sweep flyout MUST show one calm line and one primary "Sign in" button that does what Resume does; it MUST NOT show "Set up Auto-sweep", which is for the first run only
    - **FR:held.signin.copy** (P1): The line MUST read "Sign in expired" when the sign-in expired and "Not signed in" when the owner never signed in, with no "Cannot run:" prefix
      - **FR:held.signin.tone** (P1): While held for sign-in, the nav ring MUST show a red "!" and the segment a red background, not the paused look; the tip and name MUST say Sign in expired or Not signed in. The two segments of the Auto control MUST be set apart by a visible separator. Other held causes keep the held look.
    - **FR:status.states** (P1): The status MUST be the base state (Disabled, Running, Paused) with the most severe cause that augments it, and a wait is never a state; the nav icon and the ring color MUST match
      - **FR:status.state.1** (P1): While disabled and never signed in, the status MUST be Disabled with a grey off icon, and a red exclamation only when AI actions are queued.
      - **FR:status.state.2** (P1): While disabled and signed in, the status MUST be Disabled with a grey off icon.
      - **FR:status.state.3** (P1): While running with no cause, the status MUST be Running with no icon.
      - **FR:status.state.4** (P1): While paused, the status MUST be Paused with a grey pause icon.
      - **FR:status.state.5** (P1): While CPU or memory is near its limit the icon MUST be a yellow warning, and over its limit a red exclamation; the status stays Running.
      - **FR:status.state.6** (P1): Sessions or servers at their limit MUST change nothing in the status.
      - **FR:status.state.7** (P1): While sign-in is needed the icon MUST be a red exclamation, in Running and in Paused.
      - **FR:status.state.8** (P1): While setup is needed the icon MUST be a red exclamation when it blocks every AI action, and a yellow warning when it blocks part.
      - **FR:status.state.9** (P1): While the GitHub quota is reached the icon MUST be a yellow warning, and the status stays Running.
      - **FR:status.stack** (P1): When more than one cause applies, the status MUST show the most severe one: error over warning over none.
- **FR:quit.toast** (P2): While the app waits to quit, the page MUST show one persistent critical toast that updates in place: `Quitting after {n} sessions finish` with Quit now and Cancel, `Waiting while you type. I'll quit when you stop.` with Quit and Keep open, or `Quitting in {n} seconds` with Cancel and Wait 1 min, where the countdown wins over the hold-off, and the hold-off over the wait
- **FR:quit.local** (P1): The instant the owner chooses Quit (menu, Cmd+Q, or window close), the page MUST show `Quitting…` with a spinner in a centered card and dim itself within 100 ms, before the host answers, say it again on a click, and hand over to the host toast once the host reports how it quits.
  - **FR:quit.local.status** (P2): The page MUST show the latest plain status line of the shell under `Quitting…`, and once a line has arrived it MUST NOT give up the wait after 5 seconds.
      - **FR:status.defaults** (P1): With no cause and Auto-sweep running, the status surfaces MUST show the defaults of the rules below.
        - **FR:status.defaults.icon** (P1): The left nav Sweep status MUST show no icon, and the ring color MUST always match the icon color.
        - **FR:status.defaults.count** (P2): The left nav Sweep count MUST be the standard display.
        - **FR:status.defaults.label** (P1): The flyout Auto label MUST read Auto.
        - **FR:status.defaults.state** (P1): The flyout Auto state MUST show the current state with the menu of `FR:status.menu`.
        - **FR:status.defaults.error** (P1): The Settings Sweep summary MUST show the standard message or error, preferring the simple error for a known scenario and putting the detailed error behind its Details link.
        - **FR:status.defaults.config** (P1): The right side of the Settings Sweep summary MUST be the model picker.
        - **FR:status.defaults.sections** (P1): Options, Auto-sweep, and Limits MUST be visible in Settings Sweep.
    - **FR:status.words** (P1): No UI label, tip, or name MUST say Held or Busy, or Waiting except `Waiting for capacity` (`FR:why.waiting`); the state ids `waiting` and `held` stay as they are.
    - **FR:status.tip** (P1): The tip MUST name the base state and add the cause: the meter over its limit, the GitHub quota with its reset time, or the setup action needed.
    - **FR:status.auto** (P1): The Auto control MUST read Auto, then the state with its menu. It MUST show a Sign in button as the state while it runs and sign-in is needed, or while disabled and never signed in, and the required action as the button while setup blocks every AI action.
  - **FR:status.menu** (P1): The flyout menu MUST list `Start sweep`, `Refresh`, `Refresh all`, the run state commands (Pause or Resume, finish then stop, Stop and save), and Settings last; while Auto-sweep is off it MUST also list Start before them, and MUST keep them while the queue can run; the Settings menu MUST list the same without `Refresh` and Settings
    - **FR:status.quota** (P2): The GitHub quota MUST show a banner at the top of the flyout, above its sections, with when Auto-sweep resumes. The banner and the Settings summary MUST offer Details with the quota sentence.
    - **FR:status.quota.severity** (P2): The quota banner and the Settings summary MUST take the tone and the glyph of the ring: yellow with the warning glyph while it holds, and red with the exclamation glyph when the host sends `quota.severity: 'critical'` or the reset is more than 15 minutes away
    - **FR:status.banner** (P1): Flyout MUST show a solid tinted banner with an icon, yellow or red as the ring, below its header, whenever the state is not normal, with the one-line plain reason of the most severe cause
      - **FR:status.banner.cause** (P1): Host MUST send the cause that holds runs as `holdCause` with a code and its words, and the page MUST NOT show a vague label such as `a systemic cause`
      - **FR:status.banner.order** (P1): Banner MUST show the most severe cause, red before yellow, and offer `+N more` that opens the others in a flyout when there are several
      - **FR:status.banner.cta** (P2): Banner MUST put the action at the end of the line when it fits and alone below it when it does not, and MUST show none for a cause the owner cannot fix, such as no network
      - **FR:status.banner.disk** (P2): The system disk MUST be a cause from 90% used (yellow) and from 97% (red), with the action `Open storage`
      - **FR:status.banner.target** (P1): Every banner action MUST change what the owner sees or hide: `Open storage` MUST hide in Monitoring at the System tab, and else MUST open Monitoring at the System tab and highlight the system disk tile for 2 seconds, in the flyout too
      - **FR:status.banner.folder** (P2): When the system disk is the cause, the banner MUST offer a second action `Show Reactor folder` that shows the Reactor folder in the file manager
      - **FR:status.banner.menu** (P2): The Auto-sweep menu, the Settings state button, and the Sweep tip MUST give the same reason
  - **FR:status.banner.icon** (P2): State menu MUST NOT hold the reason text; in Settings, a warning or critical icon button at the start of the state button MUST show the same cause text and its action in a popover, from the one cause source; the Sweep flyout MUST NOT show the icon, because its banner says the cause
      - **FR:status.banner.monitoring** (P2): Monitoring MUST show the reason in the same banner look
    - **FR:status.settings** (P1): In Settings the summary MUST show a simple error and swap the model picker for a Sign in button while sign-in is needed, MUST show the required action as the button for a full setup block, and MUST keep the model picker and say what is needed for a partial block
    - **FR:status.settings.fix** (P2): The setup button MUST open the fix of the failed check: the Limits group, the connection test, or the fix text.
    - **FR:status.settings.state** (P3): The state button of the Auto-sweep group MUST be a rounded square with no state dot, tinted red for a full block (a sign-in hides the group), yellow for a partial block, the quota or a limit warning, green when running, and grey otherwise, with its text in the matching status color from the same token pair so it is always readable.
    - **FR:status.settings.cloud** (P3): Options MUST show the cloud folder as an editable field with an info balloon when runs go to the cloud, and MUST flag a path that is not a full path.
    - **FR:settings.options** (P2): Settings > Sweep MUST group Run in, the worktrees folder, and Test connection under Options, with the run location as its summary; Auto-sweep MUST be a group holding the sweep frequency; the limit warning MUST step by 5%.
    - **FR:settings.options.group** (P2): Settings > Sweep MUST hold Run in, the worktrees folder, and Test connection under Options, with the run location as its summary.
    - **FR:settings.autosweep.group** (P2): Settings > Sweep MUST show one Auto-sweep group, with the state button in its header and the sweep frequency inside; it MUST NOT repeat Auto-sweep as a separate row.
    - **FR:settings.limits.text** (P2): The CPU and memory limit info MUST end in the word limit.
    - **FR:settings.limits.near** (P2): The limit warning row MUST be named Limit warning, with an info balloon and a 5% step.
    - **FR:limits.worktree** (P2): Settings > Sweep > Limits MUST offer a `Storage limit` row, right after Memory limit, in GB (`queue.agent.worktreeGB`, whole GB from 1 to 5000, default 20), with an info balloon saying Reactor keeps the working folder of each PR until the PR closes and removes the least recently used when the total passes the limit.
    - **FR:held.signin.wrap** (P2): [@req:exempt=visual rule] The line MUST flow in the space it has, with no fixed box that cuts a phrase
    - **FR:gauge.popover.servers.click** (P2): The Servers section MUST sit between line separators with a right chevron at the end of each server row, to the right of its PR and test count (none beside the section count), and the whole section MUST open Monitoring at the Activity tab; a PR link in a row keeps its own action; the chevron MUST be 20px wide with no margin, so it ends on the same right edge as the number in the section headers
  - **FR:gauge.popover.servers.open** (P1): The PR number of a server row MUST open the server in the pane, as the Server tab of its PR, and put that PR in focus in the board list; the row MUST show the test count once
    - **FR:gauge.ring.fill** (P1): The ring MUST light its segments in order from the first, in the one color of the current state; the extra non-AI segment MUST light only when every session slot is lit
    - **FR:gauge.ring.other** (P1): The ring MUST keep one segment per session slot and add one extra segment, set apart by a wider gap, only while a non-AI action runs
    - **FR:gauge.ring.glyph** (P2): Each ring glyph (warning, exclamation, pause) MUST be about 40% of the ring (about half of its inside, and no more than 45%), centered on it with the warning triangle nudged down for its optical center, and clear of the ring stroke in the nav, the flyout, and the top bar.
    - **FR:gauge.progress** (P2): The nav text, the ring, and the flyout MUST read the work from one source (`flyout.nav`, else the runs and the idle queue)
  - **FR:gauge.popover.kpi.source** (P1): The meter row MUST show Sessions (`{n} of {max}`, the local and the cloud sessions together against the one max), Servers, CPU, and Memory, and MUST count Sessions and Servers from the same lists the popover shows; the popover MUST NOT say that sessions are paused
  - **FR:gauge.popover.stop** (P1): Popover MUST NOT offer Force stop, which only Monitoring offers; it MAY offer Stop and save (`FR:gauge.popover.state`)
  - **FR:gauge.popover.usage** (P1): Popover MUST show at most one notice line between the meters and the list, by priority: a driver error, the hold reason, and `Paused. No new sessions start. Running ones finish.`; it MUST NOT say that CPU or memory is near or over its limit, which the color of the number says, and MUST NOT list the consumers, which only Monitoring shows
  - **FR:gauge.popover.monitoring** (P2): The meter band MUST end in a chevron, `Open monitoring`, and a click on any part of the band MUST close the popover and open Monitoring
  - **FR:gauge.popover.keys.close** (P2): Popover MUST close on Escape and return focus to the ring
- **FR:gauge.toggle** (P1): Page MUST close Monitoring when the ring is clicked while Monitoring shows, the way the Settings gear closes Settings, and MUST open Monitoring and close Settings from their own buttons
  - **FR:gauge.dblclick** (P2): A double click on the Sweep rail button MUST close the popover and open Monitoring, and the button tooltip MUST say so; a single click MUST toggle the popover at once
- **FR:gauge.live** (P2): Page MUST update the ring on the change signal
  - **FR:gauge.live.rate** (P3): Page MUST NOT poll faster than every 5 seconds

### FR:monitor: Watch the runs in detail

Project Maintainer needs a Monitoring page so that the full list and the load history are one click away.

- **FR:monitor.page** (P1): Page MUST open Monitoring in the window the way it opens Settings, with a Back button
- **FR:monitor.meters** (P2): Page MUST show a meter per metric with its value, its limit, and a short history line
  - **FR:monitor.overview** (P2): Overview MUST show each KPI once, with Memory in System only, and no visible title that repeats the top bar (a heading for screen readers stays)
  - **FR:monitor.github.card** (P2): The GitHub KPI section MUST show a meter card for the GitHub requests of the last hour (with the unchanged and GraphQL counts and a 24 hour line) and a card for each quota resource, named by its `label` (REST, GraphQL, Search), with `Resets in {min or sec}` from its `resetAt`.
  - **FR:monitor.storage** (P2): The Activity section MUST show the worktrees size against its limit, and the System section MUST show the system volume (`workspace.volume`) used against its total; each MUST use the tone of its meter. The Activity card MUST be named `Reactor worktrees`, the System card `System disk` with the line `Disk nearly full` from 90% used, and a failed `du` MUST NOT make the worktrees read 0.
  - **FR:monitor.storage.scan** (P1): The host MUST measure its folders with one `du` at a time, kill a scan at 20 seconds (10 minutes for the one scan the size cleanup waits for) and keep the last good value, answer from a value up to 10 minutes old (a stale value answers at once while one scan refreshes it), measure the worktrees and the repo checkouts as two cached folders, log each scan's duration, kill its scans when it exits, and stop at start any `du -sk` of only its own folders whose parent is init; free space comes from `statfs`, never from a scan; a first scan MUST NOT hold a caller for more than 2 seconds (the size is unknown meanwhile), and a failed scan MUST NOT run again before the fresh time
    - **FR:monitor.storage.scan.children** (P1): After a scan of one folder is killed, the host MUST measure that folder child by child, one `du` each, measure an unchanged child again only after 24 hours, and give the new total only when every child is done
  - **FR:monitor.storage.shallow** (P2): The host MUST count the worktrees and skip their size when they number more than 300, and say `shallow` so the page shows the count alone
  - **FR:monitor.volume.decimal** (P1): The host and the page MUST give and show every disk size in decimal units, as Finder does (1 GB is 1,000,000,000 bytes), take the total from the blocks of the volume times the block size, and label the system figure `Disk used`
  - **FR:monitor.limiters** (P2): The host MUST list every limit that delays or caps work with its value and a one-sentence reason, and mark the limits that follow the machine, so Monitoring explains each; a limit with no reason is removed
  - **FR:monitor.phases** (P2): The host MUST give the median and the 90th percentile of the time of each phase of a run over the last 24 hours: checkout, prepare, install, agent, and status
  - **FR:monitor.tabs** (P1): Monitoring MUST show five tabs: Overview, Activity, GitHub, System, and History, with each section's KPI cards on one line that wraps only when the window is narrow
  - **FR:monitor.system** (P1): The System tab MUST show the CPU, Memory, and Storage KPIs, then the top CPU and top Memory lists side by side, with the Reactor row always shown in the brand accent
  - **FR:monitor.checks** (P2): Monitoring MUST show a `GitHub checks` section, last on the page, with two label and value rows: `Next check`, such as `In 3 min`, or the reset time while the quota holds the reads, and `Requests left`, such as `2,100 of 5,000`; it MUST show no section when the host gives no checks
  - **FR:monitor.meters.tone** (P2): Page MUST color each meter value by pressure with the tones of the ring (`FR:gauge.ring.tone`)
  - **FR:monitor.meters.limit** (P2): Meter MUST draw its limit line in the secondary text color, and in the error color only when the meter is over
  - **FR:monitor.scope.meters** (P2): The Memory and CPU meters MUST each offer a `System` and `Reactor` toggle, `System` by default: `System` shows the use of the whole machine against its limit, and `Reactor` shows what Reactor and the processes it started use
  - **FR:monitor.force** (P2): Monitoring MUST offer `Force stop` in a menu of global actions, after a confirm dialog titled `Force stop all sessions?` that says sessions end now and can lose unsaved progress and points to `Stop and save`, with `Force stop` as the danger button and `Cancel` as the default
- **FR:monitor.order** (P1): The stop card MUST come first, then the tabs; Activity MUST show its KPIs, Queued for AI, Sessions, and Servers; GitHub MUST show its KPIs and GitHub checks last; History MUST show the full table.
- **FR:monitor.flyout** (P1): Page MUST show each detail in a full-height flyout from the right of the board region that never covers the browser pane, opened by a click or Enter anywhere on its row, with no underlined text on the row
  - **FR:monitor.flyout.pin** (P2): While the board region is at least the `xlarge` breakpoint of the design system wide, the details flyout of a row MUST sit beside the content, with no scrim; Close MUST still close it; a narrower region MUST show the overlay flyout
- **FR:monitor.table** (P1): Page MUST show History: the finished runs, the pause, resume, and hold events, and the cleanups of `FR:clean.log` in one list, newest first
  - **FR:monitor.table.order** (P1): Page MUST list the runs newest first, here and in the popover
  - **FR:monitor.table.chips** (P2): History MUST offer the filter chips Runs, Pauses, and Failures; no chip on shows all
  - **FR:monitor.table.gaveup** (P1): Page MUST show a run that ran out of retries as `Gave up after {n} tries`, in a warning tone that is not red
  - **FR:monitor.table.row** (P1): Each run row MUST show a small status icon, the status in plain words, the PR and kind, the duration, and the run id in a muted tone, with no status pill and no red row text
  - **FR:monitor.table.detail** (P1): A run row MUST open its details flyout: the status, the error text, the repo by its friendly name linked to the repo on GitHub, the PR linked so it opens in Reactor, the PR title, the literal command the host ran, what it ran with, the exit code when the host knows it, the duration, the timeline of start, tries, and end, a Copy details button, and Open PR
  - **FR:monitor.table.config** (P2): History MUST show each `config` note (`FR:config.history`) apart from the runs: a settings icon, the setting in plain words, the old and the new value as `old → new`, and the key in a muted tone
  - **FR:monitor.table.step** (P1): History MUST show each `action` and `check` note (`FR:context.history.complete`) as one row that opens a details flyout with its icon, the friendly repo, the PR with its title, the outcome in plain words, the `cause` of a failed one, and the time as absolute local time with its time zone
  - **FR:monitor.clear** (P1): Page MUST offer Clear failed runs, which removes the failed, timed-out, and gave-up runs from the registry and leaves the retry counts
    - **FR:monitor.clear.@http** (P1): `POST /api/runs/clear-failed` answers the count removed
- **FR:monitor.usage** (P1): Page MUST offer a `See details` link with no icon an XS gap under the Memory meter, which opens the memory flyout, and the same under the CPU meter, which opens the CPU flyout
  - **FR:monitor.usage.top** (P1): Each flyout MUST show the top 5 groups; when Reactor is not among them, it MUST show the first 3, a smaller `+{n} others` row with the count of the groups between them and Reactor (every other group when Reactor is not listed), and the Reactor row, with every row the same height so the layout never moves, and the Reactor row marked in the accent color
  - **FR:monitor.usage.case** (P2): Each list MUST show one row for names that differ only in case, such as `claude` and `Claude`
  - **FR:monitor.usage.reactor** (P1): The memory flyout MUST show under its list what Reactor uses as one segmented gauge, one part for each of `App host`, `Board window`, `PR browser`, `Graphics`, `Network`, and `Helpers`, each with its size, and the heap, external, array buffer, and in-memory caches of the app host nested under it
  - **FR:monitor.usage.others** (P1): The usage MUST list the top 3 by memory and by CPU, a count of the groups between them and Reactor (`memOthers`, `cpuOthers`), and Reactor
  - **FR:monitor.usage.segments** (P1): The memory of Reactor MUST carry `segments`: each part with a size in bytes (App host, Board window, PR browser, Graphics, Network, heap, external, array buffers, and each cache that has a size, such as Board, PR details, GitHub answers, PR facts, History, Runs, and dispatch records)
    - **FR:monitor.usage.reactor.cpu** (P2): The CPU flyout MUST show the same parts with their CPU under its list when the host gives the CPU of each part, and nothing when it does not
  - **FR:monitor.usage.trend** (P1): The Reactor row MUST show a small trend line of the total Reactor memory of the last 24 hours, and say in one plain sentence when that memory rose more than 20% in the last hour while the caches gained no entries
- **FR:memory** (P1): Host MUST answer the memory of Reactor in `reactor` of the usage on request (`FR:$reactor-memory`): its parts by process type from Electron, the numbers of the app host from Node.js, and the entries of each in-memory cache, with no heap snapshot and no profiler
  - **FR:memory.footprint** (P1): On macOS, Host MUST show the footprint of each process of Reactor (the memory only that process uses) in place of the working set, which counts the shared framework pages that the system maps from files
  - **FR:memory.series** (P1): Host MUST keep the total Reactor memory once a minute for the last 24 hours (1,440 points at most), with the cache entries of each point, in memory only
  - **FR:memory.caps** (P1): Host MUST cap each list and cache that grows with use: output tails, notice, History, and cleanup lists, log lines, dispatch records, the GitHub answers it keeps (by count and by size), the folders it installed, the marks of PRs, and the offers to run locally
  - **FR:memory.disk** (P1): Host MUST keep the bodies of the GitHub answers as files in the cache folder, read on demand, and only the ETag and size of each in memory, under the same 64 MB cap; a restart starts with none
- **FR:monitor.procs** (P1): Page MUST show a Sessions section and a Servers section, each with a toggle at its top right: `All`, `Reactor ({n} of {limit})`, and `Other ({n})`, Reactor by default, and a row per process (`FR:governor.census.list`), Reactor first
  - **FR:monitor.procs.context** (P2): Monitoring MUST show for each server its origin with the folder when it began outside Reactor, and the address of its port as a link that opens in the pane
  - **FR:monitor.procs.active** (P1): Each session row MUST show its name, kind, age, memory, and status, and MUST show Stop only on a session that Reactor can stop, as a borderless control at the row end with no outlined icon, with no empty Stop column
  - **FR:monitor.procs.once** (P1): Page MUST show a run once: in Sessions while it runs, and in History once it ends
  - **FR:monitor.procs.empty** (P2): A Monitoring list with no row MUST say only `None`, and History with no entry only `Nothing to display`
  - **FR:monitor.procs.detail** (P1): A session row MUST open its details flyout with the repo, PR, and title when the host knows its PR, else the parent session, the folder, CPU, memory, process id, start time, who started it, Stop for a session that Reactor can stop, and an `Open session` link only when the host gives one
  - **FR:monitor.procs.stop** (P1): Stop MUST ask to confirm with `Stopping loses the tokens this session spent.`, and MUST offer `Save and stop` beside Stop only while the host reports it for the session (`canSaveStop`)
  - **FR:monitor.procs.cloud** (P1): Sessions MUST show the cloud sessions apart from the local ones, with the kind `Cloud`, a count of their own, and no CPU or memory
  - **FR:monitor.procs.command** (P2): Each server row MUST show the command, the port, and the origin: the session that started it, else `Outside Reactor`; the command MUST take all the width that the other columns leave, cut with an ellipsis only when it does not fit, with the full command on hover
  - **FR:monitor.procs.server** (P2): A server row MUST open its details flyout: the origin session, the working folder, and the child processes; a server with no session shows only its own facts
  - **FR:monitor.procs.workspace** (P2): Sessions MUST show the worktrees, the branches, and the disk use of the workspace beside the session count
- **FR:monitor.queued** (P1): Page MUST list each queued AI request and saved comment under `Queued for AI` with its PR (repo, number, and title), its kind, and its age
  - ~~**FR:monitor.queued.canonical**~~: [deprecated: FR:monitor.queued.only] Monitoring MUST list only queued and parked PRs under Queued for AI, with a `Parked` badge and the reason on a parked row
  - ~~**FR:monitor.queued.only**~~: [deprecated: FR:monitor.queued.total] Monitoring MUST sum the number of its header from the rows and the Auto-sweep line it shows
  - **FR:monitor.queued.total** (P1): Monitoring MUST list only queued work under Queued for AI, with a reason in every `Why queued` cell, and MUST show in its header the queued total of the host
  - **FR:monitor.queued.why** (P2): Queued for AI MUST show a `Why waiting` column with the plain-words `why` of the matching item of `view.queue` (same PR and kind), and a line of the queue counts in its header: `{queued} queued`, with the same totals as the nav count (`FR:gauge.popover.queue`).
  - **FR:monitor.table.step.wip** (P2): History MUST show the removal of a stale WIP label (`action: wip`) with a flat icon and the words `Removed stale WIP label` when the host sends no text.
  - **FR:board.states.label** (P1): The flyout and Monitoring MUST NOT call a board group queued work: `Waiting for AI review`, `Your work in progress`, and Waiting on others > `WIP` (PRs that carry the WIP label) are board states; `queued` and `running` MUST count driver items only; non-AI status checks MUST show as their own sub-group, `Refreshing PR status {running} of {n}`.
  - **FR:monitor.queued.auto** (P2): Queued for AI MUST show `Auto-sweep: {n} PRs waiting` as one line in its header while `autoWaiting` (`FR:auto.count`) is above 0, and MUST NOT list those PRs as rows
  - **FR:monitor.queued.card** (P2): Flyout MUST show a summary of the PR from the board row with no network read: title, author, state, reason, group, and last update
  - **FR:monitor.queued.detail** (P1): A request row MUST open its details flyout: the full text of a comment, or the command a request runs and why
  - **FR:monitor.queued.needed** (P1): Flyout MUST say in plain words whether the request is still needed, from the board: the PR left the board, moved out of the groups the kind serves, changed since it was queued, or an agent session already works on it
  - **FR:monitor.queued.act** (P1): Flyout MUST offer Cancel and Keep, and rows MUST NOT carry a Cancel button each
- **FR:monitor.log** (P3): History MUST list each pause, resume, and hold with its time and reason

### FR:usage: See what uses the machine

Project Maintainer needs to see what uses the CPU, the memory, the sessions, and the servers when one is near or over its limit, so that the owner knows what to close.

- **FR:usage.block** (P1): Page MUST show the top consumers, each with its name, its figure, a bar of its share of the machine, its process count, and `By Reactor` or `Partly by Reactor` when Reactor started all or some of it
  - **FR:usage.block.count** (P2): Page MUST count the dev servers and the Claude Code sessions, by Reactor and other, in the toggles of `FR:monitor.procs`
  - **FR:usage.block.fail** (P2): Page MUST show `Cannot read the process list.` in place of the list when the host cannot read it
  - **FR:usage.block.windows** (P3): Page MUST say that Windows shows memory only per process in place of the CPU list on Windows
- **FR:usage.readonly** (P1): Page MUST NOT offer to stop or end a process from the block
- **FR:usage.a11y** (P2): Page MUST show the block as a ranked list with a heading, with the bars hidden from assistive technology

### FR:settings: Set the limits

Project Maintainer needs an Auto-sweep card in Settings so that the limits change without a file edit.

- **FR:settings.card** (P1): Page MUST show one card titled "Sweep": the AI platform row first (`FR:settings.card.platform`), then a `Details` disclosure, then folded blocks for the limits, Catalyst repos, and Other repos
  - **FR:settings.card.status** (P1): The row MUST show no state badge and no info icon on the name; the state of Auto-sweep MUST show in its own row (`FR:settings.card.auto`), and a failed check MUST show in the line under the name (`FR:settings.card.error`)
  - **FR:settings.card.platform** (P1): The row MUST look like the Account row: the AI platform in a round icon, its name (`Claude Code`), one line under it `Signed in as {email} via Claude CLI` (`Signed in via Claude CLI` when the host gives no email, `Not checked yet` before any check), and at the end the model and effort menu (`FR:settings.card.model`)
    - **FR:settings.card.platform.icon** (P2): The round icon MUST be the AI tool's own mark, grey while no tool is connected and in the tool's color once the host names the signed-in account or a check passes. It MUST be the same size as the Account photo (32 px)
  - **FR:settings.card.menu** (P1): The card MUST have no `⋯` menu: Auto-sweep acts from its own row (`FR:settings.card.auto`), and where runs go from its toggle row (`FR:settings.card.runin`)
  - ~~**FR:settings.card.runin**~~: [deprecated: FR:cloud.settings] A row between the platform row and the Auto-sweep row held `Run in` and a two-button toggle
  - **FR:settings.card.auto** (P1): Under the Run in row, an `Auto-sweep` row MUST show its name at the start and its state at the end with the same component as the Sweep popover (`FR:gauge.popover.state`); while it is off, the row MUST offer `Set up Auto-sweep`, which runs the check of `FR:settings.card.on`
  - **FR:settings.card.error** (P1): While the AI check, or the cloud check of a setting that sends runs to the cloud, fails, the line under the name MUST say the reason in place of `Signed in`, with `Details` that opens a flyout with the reason, when it was checked, and `Run a test` or `Check again`
  - **FR:settings.card.on** (P1): `Turn on Auto-sweep` MUST run the check of `FR:preflight.page` and turn Auto-sweep on only when every required check passes; when one fails, Auto-sweep MUST stay off and one line under the row MUST say the first failed check and its fix, with no list of steps
  - **FR:settings.card.details** (P2): The `Details` disclosure MUST show the fixed root folder of the worktrees that runs use, read only, and a subtle `Run a test` that runs the host check of the runner, off with the reason when the host cannot test, folded by default
  - **FR:settings.card.cleanup** (P1): `Options` MUST show `Clean up now`, which sends `POST /api/driver/clean-worktrees` on one click, then says how many folders it cleaned in one line (`Cleaned 3 working folders.`, `Nothing to clean.`, or a plain failure line), with an info balloon on its label that says what it removes and what it never removes
  - **FR:settings.card.worktreedays** (P1): `Limits` MUST show the cleanup age as a slider (`queue.agent.worktreeDays`, 0 to 30 days, 7 by default) whose value reads `Keep` at 0, with a field that accepts up to 3650
  - **FR:settings.card.web** (P2): `Options` MUST show the switch `Let agents read sites` for `queue.agent.web`, off when unset, and below it, only while it is on, the text field `Sites agents may read` for `queue.agent.webSites` (one host per line or comma, saved on leaving the field), each with an info balloon that says what agents can do and that a redirect to another site is refused
  - **FR:settings.card.autoresolve** (P1): `Options` MUST show the switch `Resolve answered review threads` for `queue.autoResolve`, on when unset, with an info balloon that says when Reactor resolves a thread
  - **FR:settings.card.interval** (P2): The `Details` disclosure MUST say how often Auto-sweep runs in its summary while folded, such as `Every 20 min`, and when open as one plain line, such as `Auto-sweep runs every 20 min`, with the minutes as a value that edits in place (`FR:settings.card.edit.field`) and saves `queue.agent.autoMin`, a whole number from 1 to 120
  - **FR:settings.card.model** (P2): The platform row MUST end in a menu button that shows the model and effort, such as `Sonnet · Medium`, and opens a menu of the models and an `Effort` submenu, with the choices saved to `queue.agent.model` and `queue.agent.effort`
    - **FR:settings.card.model.cloud** (P2): When the host says cloud runs cannot set a model or effort (`aiSettings` answers `cloud: false`) and runs go to the cloud, the controls MUST be off, with the reason `Cloud runs use their own model and effort.` beside them
  - **FR:settings.card.pause** (P2): `Pause` MUST say on hover and on keyboard focus: `Pause stops new sweeps from starting. Running ones finish.`
  - **FR:settings.card.live** (P2): Settings MUST NOT show resource use or the reason of a wait for capacity
  - **FR:settings.card.merge** (P1): Page MUST NOT show a sweep manager anywhere in Settings: no status, session ID, working folder control, Start, or Stop, and MUST show no title twice
  - **FR:settings.card.fold** (P2): Page MUST fold the limits, the Catalyst repos, and the Other repos each behind a row with its own chevron and a one-line summary while folded, and MUST show the open limits nested like the repos of a collection: indented, on the same tinted background
  - **FR:settings.card.edit** (P1): Page MUST show each limit as a slider and its value as plain text that edits in place, right-aligned in one column, and show each helper as an info icon with a tooltip, never as text beside the control
    - **FR:settings.card.edit.field** (P1): The value MUST show a pencil on hover and keyboard focus, and a click MUST turn it into a number field: `Enter` or leaving the field saves, `Esc` cancels, and a value out of range saves nothing and says the range
    - **FR:settings.card.edit.nest** (P2): A warning under a limit MUST sit in the nested block at the indent of the limit text
  - **FR:settings.card.save** (P1): Page MUST save a change to `~/.xe/config/reactor.json` and tell the owner
  - **FR:settings.card.timeout** (P2): Limits MUST edit `queue.agent.localTimeoutMin`, labeled Stop a run after, default 60 and range 5 to 1440 (the slider stops at 240, the field takes up to 1440), next to Max retries
  - **FR:settings.card.quick** (P2): Limits MUST edit Status checks at once as a slider from 1 to 12 with an Auto switch in the same row, after the label (`queue.agent.quickSlotsAuto`, on by default); Auto locks the slider and the value reads `Auto (n)` in the style and column of every other value
  - **FR:queue.drain** (P2): Sweep flyout MUST show the minutes to clear the queue as quiet text on the Queue line (`~{n} min`, the full sentence on hover), and MUST hide it at 0 or when unknown
  - **FR:monitor.quick** (P2): Monitoring Activity MUST show Status checks at once as `n of up to max · Auto` with an info balloon that says the base, what grows it, what lowers it, and the reason now
  - **FR:settings.card.range** (P2): Page MUST keep a limit a whole number in its range: sessions 1-16, servers 0-16, percent 10-100, near mark 50-99, retries 0-5 (default 3); the field takes sessions and servers above the slider range up to 16

### FR:why: See why Auto-sweep does not run, and fix it

Project Maintainer needs every place that shows Auto-sweep to say why no run starts and to offer the fix, so that a pause never hides its way out.

- **FR:why.card** (P1): Page MUST show a stop card while Auto-sweep is on and not running, in the popover and on Monitoring, with the reason and one primary action beside it; Settings shows a pause in its status row (`FR:settings.card.status`)
  - **FR:why.card.paused** (P1): Card MUST offer Resume as the primary action for every pause: by the owner (`Paused by you`) or by an older build
  - **FR:why.card.held** (P1): Card MUST say `Waiting for capacity` with the reason and that runs start again when it clears, offer Check again, and offer Change limits for a wait by load, never Resume
  - **FR:why.card.off** (P1): Monitoring MUST NOT show a card while Auto-sweep is off; the popover shows its setup panel (`FR:gauge.popover.setup`), and Settings shows `Turn on Auto-sweep` in the Sweep menu
  - **FR:why.card.one** (P2): Popover MUST NOT show a second Resume or Pause beside the card
- **FR:why.tip** (P1): Gauge tip and label MUST say why Auto-sweep does not run and name the action, such as `Paused by you. Open to resume.`
- **FR:why.waiting** (P1): Page MUST show the state `waiting` as `Waiting for capacity` with its reason everywhere it shows the state: Monitoring, the popover, and the ring

### FR:breaker: Hold runs for a systemic cause

Project Maintainer needs Auto-sweep to keep sweeping when one PR keeps failing, and to wait by itself, with the cause in view, when nothing can run.

- **FR:breaker** (P1): Host MUST NOT pause Auto-sweep for failed runs: a failed action is parked (`FR:park`) while every other PR keeps sweeping, and only the owner pauses (`FR:switch.state.pause`)
  - **FR:breaker.fatal** (P1): Host MUST hold new runs, as `waiting` with hold `cause` and the cause as `reason`, at a failure whose error shows a systemic cause (Claude Code not signed in or not found, no backend that starts, no network, the GitHub quota used up, a full disk, or no AI capacity), and MUST NOT count that failure as a try of its action
    - **FR:breaker.fatal.save** (P1): A state file that cannot be saved MUST hold new runs with a notice that gives the cause (disk full, folder not writable), and the first good write MUST lift the hold
    - **FR:breaker.fatal.github-signin** (P1): A failed read of GitHub, or a failed run, that says GitHub refused the sign-in MUST hold new runs with a notice that says the GitHub sign-in expired and offers one click to check again, keep the queue, and lift the hold when a read works; a failed read that cannot reach GitHub MUST hold them with the network notice
    - **FR:breaker.fatal.signin** (P1): A failure MUST count as a sign-in cause only when the text says Claude Code is not logged in or signed in, asks to run `/login`, or names an invalid API key; the bare words "unauthorized" and "/login" in the output of another tool MUST NOT
    - **FR:breaker.clear** (P1): A hold MUST end on evidence: a run that passes, or the end of its wait with no work queued and no run going; the notice MUST name the real cause as its text, and it and the state MUST clear together
  - **FR:breaker.recheck** (P1): While a cause holds, Host MUST let one run try again every 5 minutes, and MUST lift the hold, its notice, and its flag when a run ends with no systemic cause, with no resume by the owner
  - **FR:breaker.resume** (P1): Host MUST run the preflight on a resume and refuse it with the reasons while a required check fails
    - **FR:breaker.resume.reset** (P1): Host MUST clear the paused state on a resume that passes
    - **FR:breaker.resume.guard** (P1): Host MUST refuse a resume with 409 while the driver is not paused
    - **FR:breaker.resume.audit** (P2): Host MUST log each resume to the app log
  - **FR:breaker.notice** (P1): Host MUST raise a notice (`FR:block.notice`) for each hold by a cause, with the cause and the last error
  - **FR:breaker.migrate** (P1): On start, Host MUST clear a pause that the driver saved (`by: driver`, or one an older build saved with a reason), log it, and keep a pause by the owner
### FR:preflight: Turn on only what can work

Project Maintainer needs the switch to refuse to turn on when runs cannot work, so that no run fails in a loop.

- **FR:preflight.check** (P1): Host MUST check before the switch turns on: the `claude` command is found, `node` is found (the guard hook needs it), Claude Code is signed in, and each saved capacity limit is valid
  - **FR:preflight.check.@http** (P1): `GET /api/driver/preflight` answers `ok` and each check with its `id`, `ok`, and a plain reason
  - **FR:preflight.check.legacy** (P2): Host MUST ignore the saved key `queue.agent.manager.repo` on read
- **FR:preflight.block** (P1): Host MUST refuse to save `queue.agent.auto` as on while a required check fails
- **FR:preflight.page** (P1): Page MUST run the check when the owner turns the switch on, keep the switch off when it fails, and disable it with the reason until a recheck passes
  - **FR:preflight.page.sheet** (P1): Page MUST open a dialog that lists each check with a fix hint, a Recheck button, and Turn on once every required check passes; its title says Auto-sweep is ready once they pass
  - **FR:preflight.page.where** (P2): The Settings setup and the popover MUST both use the same check and the same reason

### FR:audit: Offer only what works

Project Maintainer needs every control to work end to end or to be off with a reason, so that nothing silently does nothing.

- **FR:audit.disabled** (P1): Page MUST grey a control that cannot work now and show the reason and what unblocks it, such as the Auto-sweep switch while a check fails, Install Catalyst while Git, Node.js, or the GitHub CLI is missing, and Clear failed runs when no run failed

### FR:ai: Offer AI actions only when they run

Project Maintainer needs the board to offer an AI action only when a run can start it, so that no request waits in a void.

- **FR:ai.view** (P1): Host MUST answer `aiActions` in the view, with `ready`, and a `reason` while not ready, and a `fix` only for the AI test (`verify`) or a wait for capacity (`monitoring`); a failed check has its fix in the reason
  - **FR:ai.view.ready** (P1): Host MUST answer ready while every required check passes and a proof of `FR:verify.proof` holds or no test has run yet, whatever the Auto-sweep state
  - **FR:ai.view.reason** (P1): Host MUST name the first fix as the reason: `Install Claude Code`, `Sign in to Claude Code`, `Fix the Auto-sweep limits`, then `The AI test failed: {error}` with the fix `verify`
- **FR:ai.menu** (P1): Action menu MUST offer Review, Sweep, Assist, Autopilot, and Comment only while `aiActions` is ready, and the page MUST NOT start a comment by key otherwise
  - **FR:ai.menu.off** (P1): Menu MUST put one disabled item `AI actions are off: {reason}` in their place, and one item for the fix when the host names one: `Run a test` runs the test of `FR:verify`, and `Open monitoring` opens Monitoring
  - **FR:ai.menu.other** (P1): Menu MUST keep Done, Refresh, Snooze, Approve, the labels, and Clear in every state
  - **FR:ai.menu.icons** (P2): Menu MUST show an icon on every item
  - **FR:ai.menu.host** (P2): Menu MUST offer every action for a host with no driver
- **FR:ai.queued** (P1): Host MUST keep each queued request until it runs or the owner cancels it in Monitoring (`FR:monitor.queued`)

### FR:verify: Prove that AI actions run

Project Maintainer needs proof that a run starts and ends well on this machine so that the board never offers an AI action that only waits in a queue.

- **FR:verify.@http** (P1): `POST /api/driver/verify` runs the AI test and answers its result (`FR:$verification`), for a hidden Test action only
- **FR:verify.auto** (P1): Host MUST run the test by itself, with no page step: at start when no proof holds, and before the first run that needs a proof, and again at most every 15 minutes after a failed test; a failed test MUST hold new runs with the hold `check`
  - **FR:verify.notice** (P1): Host MUST answer a failed test as a notice in the view (`FR:$notice`) with the reason and the fix
  - **FR:verify.place** (P1): Host MUST NOT run the AI test on this computer while every repo of the board runs in the cloud (`FR:cloud.ready`); the cloud check (`FR:cloud.ready`) stands for it
- **FR:verify.same** (P1): Host MUST run the test through the executor, the backends, the deny list, the hook, and the clean environment of a real run, in an empty folder with no repo, with one short prompt, one turn, and a limit of 90 seconds
  - **FR:verify.pass** (P1): Host MUST pass the test only when the run ends well and the agent answers `OK`
  - **FR:verify.once** (P2): Host MUST run one test at a time and give a second request the result of the first
- **FR:verify.persist** (P2): Host MUST keep the last result and the proof in `~/.xe/reactor/verify.json`, and answer the last result as `verify` in the view
- **FR:verify.proof** (P1): Host MUST hold a proof from the last test that passed or the last real run that ended well until `FR:verify.proof.drop` drops it, with no time limit
  - **FR:verify.proof.drop** (P1): Host MUST drop the proof on a later run failure that no retry can mend (`FR:breaker.fatal`), on a sign-out, or when the runner changes: the backends or the version of Claude Code
- **FR:verify.page** (P1): Page MUST show each new notice of `FR:$notice` in the Notifications tray

### FR:clean: Drop requests that no longer apply

Project Maintainer needs the queue to drop the requests that no longer apply so that no run works on a PR that is gone, done, or already worked on.

- **FR:clean.tick** (P1): Host MUST check each queued AI request and saved comment at each tick and each board change, and remove each one that no longer applies
  - **FR:clean.merged** (P1): A request or a comment no longer applies when its PR is merged or closed: the last board read lists no PR of that number in a repo it read, and a read of the PR confirms it
  - **FR:clean.done** (P1): A request no longer applies when a request of the same PR and kind ended well after it was queued
  - **FR:clean.failed** (P1): A saved AI action no longer applies when its last request ended failed or cancelled and no request of it is open
  - **FR:clean.held** (P1): Host MUST keep the saved action of a PR while a decision waits on it, such as a failed pre-flight, so the owner's answer runs it and nothing is lost
  - **FR:clean.busy** (P1): A request no longer applies when an agent session works on its PR: an active run of Reactor of another kind, or the agent the board shows on the PR
- **FR:clean.keep** (P1): Host MUST NOT remove a request or a comment that is less than 2 minutes old, whose own run goes, or that the last board read is older than
- **FR:clean.log** (P1): Host MUST record each removal with its PR, its kind, and the reason, such as `Cleaned up: PR merged`, keep the last 50 in `~/.xe/reactor/driver.json`, and answer them as `cleaned` in the view

### FR:block: Say when Auto-sweep is blocked

Project Maintainer needs every cause that stops runs to show in Notifications with its fix, so that Auto-sweep never stops in silence.

- **FR:block.notice** (P1): Host MUST raise a notice (`FR:$notice`) for each cause that blocks runs: a hold by a systemic cause (`FR:breaker.fatal`), a failed required check (`FR:switch.state.check`), a failed AI test (`FR:verify.notice`), a setup prompt (`FR:cloud.hold`), and a blocked cloud run (`FR:cloud.track.blocked`)
  - **FR:block.notice.action** (P1): A notice MUST name its action when one action fixes it, as `action` with a label and either the host route the page posts to or the page step it opens: `Set up Auto-sweep` (page step `auto-setup`) for a failed required check, `Check again` for a failed AI test, `Set up cloud` for a setup prompt, and `Run on this computer` for a blocked cloud run
  - **FR:block.notice.names** (P2): Host MUST name a repo in the text of a notice, a prompt, a prompt choice, and a held run by its friendly name in `queue.names` when one is set, else `owner / repo`
    - **FR:block.notice.names.pr** (P2): Host MUST name a PR in the text of a notice as its repo by `FR:block.notice.names`, then the number with no "PR" word, such as `FinOps hubs 1213`
- **FR:block.flag** (P1): Host MUST answer `blocked` with the `reason` and the `notice` id of the first cause in the view while any cause of `FR:block.notice` other than a blocked cloud run holds
  - **FR:block.flag.clear** (P1): Host MUST clear the flag and the notice when the cause clears or the owner resolves it, with no page step
- **FR:block.resolve** (P1): When the cause of a notice clears or the owner resolves it, Host MUST answer the notice in `resolved` of the view with `resolved.at` and a short `resolved.outcome`, and with no `action`, in place of dropping it
  - **FR:block.resolve.outcome** (P2): The outcome MUST say what fixed the cause, with `Resolved` for any cause that has no named outcome
  - **FR:block.resolve.keep** (P2): Host MUST keep a resolved notice for 1 hour, at most the last 20, and MUST open it again when its cause comes back

### FR:cloud: Run AI actions as cloud sessions

Project Maintainer who works only in cloud sessions needs Reactor to run its AI actions as Claude Code cloud sessions, so that no worktree is needed and the full board works.

- **FR:cloud.choose** (P1): Host MUST pick where each AI action runs by the most specific setting: the PR in `queue.agent.runIn.prs` (`owner/repo#n`), then the repo in `queue.agent.runIn.repos`, then its collection in `queue.agent.runIn.collections`, then `queue.agent.runIn` (`local` by default); each map is `{name}={local|cloud}` pairs split by `;`
  - **FR:cloud.hold** (P1): Host MUST NOT start a run whose place is the cloud while its repo needs setup (no base clone, a folder not trusted, no cloud pass, or a failed `cloud` check); it MUST keep the work pending, count no try, and raise one setup prompt for the repo (`FR:$prompt`)
    - **FR:cloud.hold.start** (P1): A start that finds the folder not trusted or the base clone gone MUST end the same way: the work goes back to pending with no try, and the prompt shows
    - **FR:cloud.hold.breaker** (P1): A setup need MUST NOT count as a try (`FR:park`) and MUST NOT hold other runs
    - **FR:cloud.hold.choices** (P1): The prompt MUST offer `Set up now`, which opens `Set up cloud` (`FR:cloud.setup`) for the repo, and `Run locally` for this PR, this repo, this collection, or all repos, saving the place in `queue.agent.runIn`
    - **FR:cloud.hold.@http** (P1): `POST /api/driver/prompts/{id}` with `choice` (`setup`, `local-pr`, `local-repo`, `local-collection`, or `local-all`) and, for `local-pr`, an optional `key`; it answers the view
    - **FR:cloud.hold.clear** (P1): Host MUST drop the prompt once the repo is ready, the held work goes to this computer, or no held work is left
  - **FR:cloud.choose.seam** (P1): Host MUST pick the executor per run by `canRun` (`FR:arc.seam`)
- **FR:cloud.base** (P1): Host MUST keep one read-only base clone per repo at `~/.xe/reactor/cloud/{owner}/{repo}`, and before each start fetch the PR head branch into it and check it out, one start per repo at a time
  - **FR:cloud.base.trust** (P1): Host MUST read, and never write, the workspace trust of the base clone from `~/.claude.json`, and MUST NOT answer the trust dialog; while it is not trusted, Host MUST refuse the start with `Folder not trusted yet. Set up cloud for {repo} in Settings.`
- **FR:cloud.start** (P1): Host MUST start a cloud session with `claude --cloud {prompt}` from the base clone in the pseudo terminal of the terminal panel (`FR:cloud.setup.terminal`), ConPTY on Windows, and read the session link from the output
  - **FR:cloud.start.pty** (P1): Host MUST NOT start the session through a wrapper command such as `script`; when the pseudo terminal cannot load, Host MUST refuse the start with the reason and no retry
  - **FR:cloud.start.output** (P1): Host MUST log the plain tail of the start output as `cloud.start-output`, and MUST end a start with no link with the failure class and its fix (`FR:cloud.fail`), never the raw output, and raise a notice that offers `Run on this computer` (`FR:cloud.local`)
  - **FR:cloud.start.fork** (P2): Host MUST refuse a PR whose head branch is in a fork, with the reason
  - **FR:cloud.start.once** (P1): Host MUST keep each started session by its request in `~/.xe/reactor/cloud.json`, and MUST track that session again in place of a new start when the same request runs again, such as after a restart
    - **FR:cloud.start.quit** (P0): At a quit, Host MUST keep the session and leave its run active, so the next start tracks it and starts no second session
- **FR:cloud.prompt** (P1): Host MUST put the task, the PR context (`FR:context.prompt`), and the rules of a run in the prompt, and tell the session to write its final report into the PR context comment (`FR:context.comment`) and end the comment with the status line of the run (`FR:cloud.prompt.status`)
  - **FR:cloud.prompt.status** (P1): The prompt MUST tell the session to always keep the last line of the context comment `reactor-run:{run id} {status}`: `working` once it starts, then `done`, or `blocked: {reason}` when it cannot finish, also when it stops early
- **FR:cloud.catalyst** (P1): For a Catalyst command, the prompt MUST first run `npx -y -p @xerilium/catalyst catalyst-bootstrap`, fall back to `npm install --no-save --no-package-lock @xerilium/catalyst`, and then follow `node_modules/@xerilium/catalyst/skills/{skill}/SKILL.md`
  - **FR:cloud.catalyst.fail** (P1): The prompt MUST tell the session to report `Catalyst did not load: {error}` as its report and stop, and Host MUST end such a run as failed with no retry and the fix: add `@xerilium/catalyst` to the dev dependencies of the repo, or let the cloud environment reach `registry.npmjs.org`
- **FR:cloud.track** (P1): Host MUST read the comments of the PR with read-only `gh` after 30 seconds, then at a wait that doubles up to 2 minutes, and end the run by the status line of the run: `done`, or a bare line from an older prompt, ends it as done with its Last report as the report; `working` keeps the tracking
  - **FR:cloud.track.blocked** (P1): On `blocked`, Host MUST end the run as failed with the reason and no retry, and raise the row of `FR:decision.cloud`
  - **FR:cloud.local** (P1): `POST /api/runs/{id}/local` MUST queue the action of a cloud run as a request that runs on this computer; Host MUST offer it on a blocked cloud run, on one whose start failed (`FR:cloud.start.output`), and on one past its wait (`FR:cloud.track.timeout`), and MUST NOT run an action on this computer in place of the cloud by itself
    - **FR:cloud.local.breaker** (P1): A blocked cloud run, one whose start failed, and one past its wait, MUST NOT count toward the breaker
  - **FR:cloud.track.timeout** (P1): Host MUST end a cloud run with no result after `queue.agent.cloudTimeoutMin` minutes (default 60, range 5-240) with the error `No result in {n} min. Open the session: {link}`, raise a notice that offers `Run on this computer`, and MUST NOT retry it
  - **FR:cloud.track.repoll** (P1): `POST /api/cloud/runs/{id}/check` MUST read the PR once for a run that waits for a result, and mark the run done with its report when the line is there; Page MUST offer it as `Check for a result` on such a run
  - **FR:cloud.track.stray** (P1): When no run line shows, Host MUST read the PR comments newer than the session start before it says `No result`, and a comment that holds only a file name MUST end the run with an error that names the session link; the prompt of a cloud session and of a cloud check MUST tell it to post a file with `gh api -F body=@file` or `gh pr comment --body-file`
  - **FR:cloud.track.reconcile** (P1): Host MUST read every cloud run that waits for a result by itself, every 5 minutes, and settle it as `FR:cloud.track.repoll` does; a run that ends done MUST clear its notice, which then shows as resolved
  - **FR:cloud.track.scan** (P2): Host MUST scan the PRs of the cloud runs of the last 24 hours for a comment of a session that holds only a file name, raise one notice for each such PR with the session link, and clear it when the PR no longer holds one; Host MUST NOT edit that comment
  - **FR:cloud.track.link** (P1): Registry MUST keep the session link as `url` of the run, and the view MUST show an active cloud run as a session of kind `Cloud` with the link and not stoppable
  - **FR:cloud.track.nolink** (P2): Host MUST NOT read the status of a session by its link; the PR comment is the only completion signal
- **FR:cloud.stop** (P1): A cancel MUST end only the tracking; Page MUST say that the session stops at its link, and MUST NOT show a Stop button for a cloud session
- **FR:cloud.capacity** (P1): Host MUST count a cloud run against `queue.agent.maxSessions` together with the local sessions, for the enforcement, the KPI, the flyout census, and the nav count, MUST NOT count it against the servers, CPU, or memory of this computer, and MUST hold a new cloud run while `queue.agent.cloudMax` cloud runs are active (default 5, range 1-20)
- **FR:cloud.fail** (P1): Host MUST name the failure class of a start and its fix: Claude Code not signed in with a Claude account, cloud sessions off for the account, GitHub not connected or no cloud environment, the branch not on GitHub, the folder not trusted, the GitHub CLI not signed in, and a start with no terminal
- **FR:cloud.ready** (P1): While any setting sends runs to the cloud, Host MUST add the optional check `cloud` to the preflight: Claude Code 2.1.215 or later, signed in with a Claude account, and the GitHub CLI signed in; the check MUST NOT hold the runs on this computer or the AI actions, and while it fails every run MUST go to this computer (`FR:cloud.choose`)
- **FR:cloud.validate** (P1): `POST /api/cloud/validate` with a repo MUST start one cloud check of that repo only when the owner asks or the setup asks (`FR:cloud.setup`), never by itself: the session starts, reads the repo, loads Catalyst, and writes its result into one comment marked `<!-- reactor-cloud-check -->` on an open PR of the repo, the newest of the owner first
  - **FR:cloud.validate.none** (P2): Host MUST refuse a check of a repo with no open PR, with `Open a PR in this repo, then check again.`
  - **FR:cloud.validate.keep** (P1): Host MUST keep the last result of each repo in `~/.xe/reactor/cloud.json` and answer it at `GET /api/cloud`; a cloud run that ends well MUST also count as a pass
- **FR:cloud.settings** (P1): Page MUST set the default of where runs go in the `Run in` submenu of the Sweep menu (`FR:settings.card.menu`), with `This computer` and `Cloud`, each with an icon, and MUST NOT show a separate `Run in` row or switch; while any setting sends runs to the cloud and the cloud check fails, the Sweep row MUST say so (`FR:settings.card.error`)
  - **FR:cloud.settings.scope** (P1): Page MUST offer `Run in` in the `⋯` menu of each collection and each repo row in Settings, with `Inherit`, `This computer`, and `Cloud`, each with an icon; a row MUST show its place as plain text only when it differs from the place it inherits: `Local`, `Cloud ready`, or `Cloud needs setup`, with the reason in its tooltip
  - **FR:cloud.settings.check** (P1): The repo menu MUST offer `Set up cloud for this repo`, with a balloon that says it ends with one short cloud session that uses a little usage; the result of the last check sets the place text of the row (`Cloud ready` or `Cloud needs setup`), and a row MUST NOT show text that covers its controls
- **FR:cloud.setup** (P1): When the owner sets a collection or repo to `Cloud`, Page MUST open one dialog, `Enable cloud sessions for {friendly name}`, that sets up each repo one at a time as a stepper of `Clone repo`, `Allow access`, and `Verify connection`, with one line for the state of each step
  - **FR:cloud.setup.terminal** (P1): For `Trust the folder`, Host MUST run `claude` in the base clone under a pseudo terminal (`node-pty`), and the dialog MUST show it in a terminal panel; Reactor MUST NOT answer it and MUST NOT write `~/.claude.json`
    - **FR:cloud.setup.terminal.keys** (P1): Page MUST share one event stream per host address among its subscribers, with the terminal output so far for a late one, and send the keys one request at a time in order
    - **FR:cloud.setup.terminal.focus** (P1): The terminal panel MUST take the keyboard focus when it opens and on a click, and keep it inside the dialog; the focus trap of the dialog MUST NOT take the focus back; `Ctrl+Shift+M` MUST leave the terminal for the footer, and the helper line MUST say so
    - **FR:cloud.setup.terminal.fit** (P2): The terminal MUST show in the colors and the code font of the theme, 232px high, fit its width with at least 48 columns, and tell the host its size through the resize call, and the helper line under it MUST say to choose `Yes, I trust this folder`, then press Enter
  - **FR:cloud.setup.detect** (P1): Host MUST read the trust of the base clone every second while the step is open, end the terminal once the trust shows, and then start the cloud check (`FR:cloud.validate`)
  - **FR:cloud.setup.icons** (P2): Each step MUST show its state by its node: the step number in an outlined circle while it waits, a turning 270-degree arc while it runs, a green check when done, and a red x when it failed; with reduced motion, the arc MUST stand still
  - **FR:cloud.setup.failure** (P1): A failed step MUST say its cause in one line of red text, the only red text of the dialog, announced once as an alert, from the typed cause the host gives (`CloudSetupState.cause`) and else the host reason as is, with `Details` that shows `owner/repo`, the folder, and the raw message with `Copy`; the focus MUST move to `Retry`
  - **FR:cloud.setup.footer** (P1): The footer MUST show `Repo n of N` at its start when more than one repo is set up, and, at its end: `Cancel` while a step runs, which stops the setup with no confirm; `Close` and `Retry` after a failure; `Close` and `Next repo` after a success with more repos; and `Close` as the primary button after the last repo
  - **FR:cloud.setup.skip** (P1): Host MUST skip `Trust the folder` when the base clone is already trusted
  - **FR:cloud.setup.cause** (P2): Host MUST set `cause` on a failed setup state to one of `no-network`, `no-access`, `folder-exists`, `disk`, `declined`, `no-answer`, `no-claude`, `timeout`, `signed-out`, `no-pr`, or `usage` when the reason shows it, and MUST leave it out when none fits
  - **FR:cloud.setup.prompt** (P1): Page MUST show a setup prompt (`FR:$prompt`) as a dialog, and `Set up now` MUST open the setup dialog for its repo
  - **FR:cloud.setup.fallback** (P2): When the pseudo terminal cannot load, Host MUST open the terminal app of the OS in the base clone with `claude` (Terminal on macOS, a new console on Windows), detect the trust the same way, and the dialog MUST say what to answer there
  - **FR:cloud.setup.@http** (P1): The routes of the setup MUST be `POST /api/cloud/setup` (start, with a repo), `GET /api/cloud/setup/events?repo=` (a stream of terminal output and step changes), `POST /api/cloud/setup/input` (keys), `POST /api/cloud/setup/resize`, and `POST /api/cloud/setup/stop`
  - **FR:cloud.setup.pack** (P1): The installer MUST ship the `node-pty` prebuilds for macOS (arm64, x64) and Windows (x64) outside the archive, with `spawn-helper` executable
- **FR:cloud.safe** (P1): Host MUST pass no GitHub token to a cloud run; the session uses the GitHub connection of the account

### FR:arc: Swap in a playbook executor

Project Maintainer needs the executor to be replaceable so that an Arc playbook can drive the sweep later.

- **FR:arc.seam** (P2): Host MUST pick the executor by `canRun`, with the UI executor as the default
  - **FR:arc.seam.same** (P2): Host MUST keep the governor, registry, and pages the same for any executor
- **FR:arc.backend** (P3): Registry MUST accept any backend name

### FR:limits: Every limit has a reason

Each limit below says what it protects and whether it adapts. A limit whose reason no commit, test, or spec records is marked `reason unknown, kept`, and Host MUST keep it unchanged until evidence shows what it protects and a better rule protects it as well.

- **FR:limits.sessions** (P0): [@req:exempt=limiter register, kept by decision] `queue.agent.maxSessions` (1-16) purpose inferred from its name (the CPU, memory, and Claude quota); reason unknown, kept; fixed by the owner
- **FR:limits.servers** (P0): [@req:exempt=limiter register, kept by decision] `queue.agent.maxServers` (0-16) purpose inferred from its name; reason unknown, kept; fixed by the owner
- **FR:limits.load** (P0): [@req:exempt=limiter register, kept by decision] The CPU and memory thresholds hold new runs above the high mark and release 5 points lower; the hysteresis stops a start and stop loop (stated in `governor.ts`); what the marks protect is inferred as the owner's other work, reason unknown, kept
- **FR:limits.quick** (P1): [@req:exempt=limiter register, kept by decision] `queue.agent.quickSlots` and `FR:quick.cap`: base 3 kept (reason unknown); scales up only with headroom and a long queue
- **FR:limits.quota** (P0): [@req:exempt=limiter register, kept by decision] The GitHub quota gate holds status updates while GitHub allows few requests, because a spent quota stops every action; it adapts to the quota read
- **FR:limits.cloud** (P1): [@req:exempt=limiter register, kept by decision] `queue.agent.cloudMax` (1-20) purpose inferred from its name; reason unknown, kept; fixed by the owner
- **FR:limits.timeout.local** (P0): [@req:exempt=limiter register, kept by decision] `queue.agent.localTimeoutMin` (60) stops a hung agent from holding a place all night; fixed, because a run longer than the limit is not normal
- **FR:limits.timeout.status** (P1): [@req:exempt=limiter register, kept by decision] 10 minutes for a status update, because the median is about 3 minutes and a longer one is hung; fixed
- **FR:limits.timeout.cloud** (P1): [@req:exempt=limiter register, kept by decision] `queue.agent.cloudTimeoutMin` (60) ends the tracking of a cloud run with no result; fixed by the owner
- **FR:limits.result.exit** (P1): [@req:exempt=limiter register, kept by decision] 30 seconds after a result, a process that stays is stopped; fixed, because the result is final (new with this change)
- **FR:limits.retries** (P1): [@req:exempt=limiter register, kept by decision] `queue.agent.maxRetries` (0-5, default 3) with a 30 s backoff limits the tries of one failing run; reason unknown beyond `FR:run.retry`, kept; fixed by the owner
- **FR:limits.cancel.wait** (P1): [@req:exempt=limiter register, kept by decision] Work cancelled with nothing run waits 60 s, doubling to 30 min, so it never spins (the spec of `FR:run.retry.cancel` says so); adaptive by repeats
- **FR:limits.park** (P1): [@req:exempt=limiter register, kept by decision] The same failure twice parks a PR for 4 hours or until it changes, reason unknown beyond `FR:park.repeat`, kept; fixed
- **FR:limits.resolve** (P1): [@req:exempt=limiter register, kept by decision] At most 3 resolve sessions for one rebase conflict, then a 30 min rest, reason for 3 unknown, kept; the rest after the third session is the rule of `FR:prep.resolve.limit`
- **FR:limits.bot** (P1): [@req:exempt=limiter register, kept by decision] A bot PR waits 10 minutes for its bot to rebase set with `FR:bot.rebase`; reason for 10 minutes unknown, kept
- **FR:limits.ratio** (P1): [@req:exempt=limiter register, kept by decision] Two updates for each review keeps reviews from starving (commit `aef549b9`); a lane with no work gives its places to the other
- **FR:limits.starve** (P0): [@req:exempt=limiter register, kept by decision] Work that waited 4 hours goes first, so no PR starves (new with this change; the log showed Autopilot PRs waiting for days)
- **FR:limits.cooldown** (P1): [@req:exempt=limiter register, kept by decision] One hour between AI sessions on one PR, reason unknown, kept (`FR:auto.cooldown` states the rule only)
- **FR:limits.fill** (P1): [@req:exempt=limiter register, kept by decision] The worklist fills once a minute, reason unknown, kept (`FR:auto.idle.never` states the rule only)
- **FR:limits.stall** (P1): [@req:exempt=limiter register, kept by decision] The watchdog acts after 5 minutes of a backlog that nothing runs, and tells the owner after 15; reason for the times unknown, kept
- **FR:limits.tori** (P1): [@req:exempt=limiter register, kept by decision] Tori asks at most 4 times an hour and 24 times a day, with a doubling wait for a repeated problem, so she never uses AI without bound (`FR:ask.budget`); the doubling wait from 10 minutes has no recorded reason, kept
- **FR:limits.brief** (P2): [@req:exempt=limiter register, kept by decision] The brief of the next 3 Focus cards is asked, never the whole board, reason for 3 unknown, kept (`FR:brief.lazy` states the rule only)
- **FR:limits.log** (P2): [@req:exempt=limiter register, kept by decision] Log, notes, history, and cache sizes are capped so the files never grow without end (`FR:memory.caps`)

### Non-functional Requirements

- **NFR:cost** (P3): Host MUST use no more than 1% of one CPU core on average for sampling and the tick while idle
- **NFR:perf.stall** (P2): Host MUST log `host.stall` with the length for each stall of the main loop over 200 ms, read on a clock that a change of the time of day does not move, and MUST log a gap over 30 s as `host.wake`, never as a stall; state files MUST be flushed to the disk off the main loop (the host shares the loop of the app window and the PR pane), with the last write of a burst winning and every waiting write landing at quit; the request file counts here, and a pass over the queue MUST read it once, not once for each request
- **NFR:perf.limits** (P3): Host MUST keep each time limit of 100 ms or more as a named constant in `src/host/limits.ts`, with its unit in the name; a bare number of milliseconds in host code MUST fail a test, and a limit the owner changes lives in `driver/limiters.ts`
- **NFR:perf.quit** (P1): A quit MUST finish within 3 seconds, with 7 sessions running too: the page gets the first plain status line in the turn of the quit, and a line at each later step that names what the quit does or waits for; the state in memory MUST reach the disk before the app closes
- **NFR:perf.tick** (P1): One pass of the driver over 1000 queued requests and 600 PRs MUST take about 15 ms for each slice and give the loop back between slices: the gap between two turns of the loop stays under 50 ms alone, a pass reads the queue once, and the request file is kept in memory and written a moment later
- **NFR:perf.output** (P2): Host MUST read only the new bytes of the output file of a run at each poll
- **NFR:safe.cloud** (P0): A run or a chat on an untrusted PR MUST NOT get a cloud or service secret in its environment, except the sign-in of its own model
- **NFR:perf.startup** (P2): Host MUST build the board store and the driver from the state of a heavy week (300 PRs, 400 runs, 200 requests) in under half a second, with no one synchronous step over 100 ms and no disk flush on the main loop
- **NFR:perf.stall.attribution** (P2): Host MUST name what blocks the main loop: each `host.stall` line MUST carry the slowest sync operations of its window as `top`, a single sync section of 25 ms or more MUST be logged as `host.block {op, ms, bytes?}` (at most 30 a minute, a file by its name and never its folder, no content), and the delay of the loop MUST be logged every 30 seconds as `host.loop {p50, p99, max}`
- **NFR:perf.isolation** (P2): Host SHOULD run in its own process, so a stall of the host never freezes the window, the PR pane, or chat; the page, the preload bridge, and the access secret handling stay as they are, and the design and steps are in the notes `host-isolation.md`
- **NFR:deps** (P3): Host MUST add no runtime dependency for sampling
- **NFR:safe** (P1): Host MUST pass no GitHub write token to a run
- **NFR:writes** (P1): Host MUST write a state file only when its content changed; `driver.json` also at most once a second (the first change at once, the rest of the second as one write, and the waiting change at stop), and `runs.json` at once so a pid is never lost
- **NFR:snapshot.log** (P1): Host MUST log `driver.snapshot` only when the counts, the hold, the sweep list, or the items changed, with a heartbeat every 5 minutes, and a snapshot on demand always; the log keeps what Doctor and Tori read


## Data Model

- **FR:$driver-view** (P1): **`DriverView`** — The state of the driver.
  - `enabled` (boolean) — The switch
  - `state` (string) — `off`, `running`, `paused`, or `waiting`
  - `reason` (string, optional) — Why the state is `waiting`, or `paused` by the driver itself
  - `pausedBy` (string, optional) — While paused: `owner`, `driver`, or `unknown`
  - `hold` (string, optional) — While waiting: `load`, `check`, `lock`, `cause`, or `stop`
  - `aiActions` (object) — `ready` (boolean), `reason` (string, optional), `fix` (`monitoring` or `verify`, optional) (@req FR:ai.view)
  - `verify` (@req FR:$verification, optional) — The last AI test, and `running` while one runs (@req FR:verify.persist)
  - `cleaned` (object[], optional) — The last cleanups, oldest first: `at` (ISO 8601), `key`, `kind`, and `reason` (@req FR:clean.log)
  - `trip` (object, optional) — No longer set: a pause an older build of the driver saved, which Host clears at start (@req FR:breaker.migrate)
  - `capacity` (@req FR:$capacity)
  - `causes` (Cause[], optional) — Each metric near or over, the most pressing first (@req FR:$cause)
  - `cause` (@req FR:$cause, optional) — The first of `causes`
  - `sessions` (@req FR:$session[], optional), `servers` (@req FR:$server[], optional) — Reactor first (@req FR:view.sessions, @req FR:view.servers)
  - `workspace` (object, optional) — `root` (string, `~` for the home folder), `worktrees`, `branches`, `diskMB` (@req FR:view.workspace)
  - `autoWaiting` (number, optional) — The Auto-sweep worklist items that wait to start (@req FR:auto.count)
  - `agent` (object, optional) — `email` (string, optional) and `via` (string) of the signed-in AI platform (@req FR:view.agent)
  - `notes` (@req FR:$note[], optional) — The last notes, oldest first (@req FR:context.history)
  - `notices` (@req FR:$notice[], optional) — The open notices, oldest first (@req FR:verify.notice)
  - `resolved` (@req FR:$notice[], optional) — The notices whose cause cleared, oldest first (@req FR:block.resolve)
  - `blocked` (object, optional) — `reason` (string) and `notice` (string, the `id` of its notice) while a cause blocks runs (@req FR:block.flag)
  - `parked` (array, optional) — Each parked worklist PR: `key` (string), `at` (ISO 8601), `retryAt` (ISO 8601), and `error` (string, optional) (@req FR:park)
  - `prompts` (@req FR:$prompt[], optional) — The open setup prompts, oldest first (@req FR:cloud.hold)
- **FR:$session** (P1): **`Session`** — One agent session on the machine.
  - `id` (string) — The run id for a Reactor run, else `pid:{pid}`
  - `name`, `folder` (string) — The title, first prompt, or folder name; the last folder name
  - `kind` (string) — `desktop`, `cli`, `reactor`, `cloud`, or `other`, with `kindLabel` in words
  - `url` (string, optional) — The link of a cloud session (@req FR:cloud.track.link)
  - `startedAt` (string) — ISO 8601
  - `cpu`, `memMB`, `pid` (number)
  - `status` (string) — `active` or `idle`
  - `owner` (string) — `reactor` or `outside`
  - `stoppable` (boolean), `parentId` (string, optional)
  - `repo`, `title`, `command`, `ranWith` (string, optional), `number` (number, optional) — The PR and the command of its run, or the command line of the process (@req FR:view.sessions.run)
- **FR:$server** (P1): **`Server`** — One dev server on the machine.
  - `pid`, `cpu`, `memMB` (number), `port` (number, optional)
  - `command` (string) — The program and stem, with `…` for the arguments
  - `cwd` (string, optional) — The last folder name
  - `owner` (string), `sessionId` (string, optional), `startedAt` (string)
- **FR:$note** (P2): **`Note`** — One History entry that is not a run or a hold.
  - `at` (string), `key` (string)
  - `kind` (string) — `followups`, `context`, `status`, `config`, `action` (an owner click), or `check` (a step with no AI)
  - `action` (string, optional) — The action of an `action` or `check` note, such as `snooze` or `rebase`; it picks the icon
  - `outcome` (string, optional) — `done` or `failed`; `cause` (string, optional) — Why it failed
  - `repo`, `number`, `title` (optional) — The PR of the note; `when` (string, optional) — The local time with its time zone
  - `text` (string), `items` (string[], optional)
  - `from`, `to` (string, optional) — The old and the new value of a `config` note; an empty value is not set
  - `by` (string, optional) — Who made the change: `owner`
  - `level` (string, optional) — `error`, `warning`, or `info`; none means `info` (@req FR:severity)
- **FR:$notice** (P1): **`Notice`** — One thing the owner must fix, for the Notifications tray.
  - `id` (string) — Stable, so the page shows each notice once
  - `at` (string), `kind` (`warning` or `error`), `text` (string), `fix` (string, optional)
  - `action` (object, optional) — `label` (string), and `path` (string), the host route the page posts to, or `open` (`auto-setup`), the page step it opens (@req FR:block.notice.action)
  - `resolved` (object, optional) — `at` (string) and `outcome` (string), set once its cause cleared (@req FR:block.resolve)
- **FR:$prompt** (P1): **`Prompt`** — One choice the owner must make before held work runs.
  - `id` (string) — Stable: `setup:{owner/repo}`
  - `at` (string), `kind` (`cloud-setup`), `repo`, `collection` (string), `keys` (string[]) — The held PRs
  - `text` (string), `missing` (string[]) — What the setup lacks, in words
  - `choices` (object[]) — `id` and `label`, in the order of `FR:cloud.hold.choices`
  - `started` (boolean, optional) — True once the owner chose `Set up now`
- **FR:$capacity** (P1): **`Capacity`** — The load against the limits.
  - `meters` (Meter[]) — `kind` (`sessions`, `servers`, `cpu`, or `mem`), `used` (number), `limit` (number)
  - `binding` (string) — The `kind` with the highest used over limit
  - `near` (number) — The near mark, in percent of each limit (@req FR:governor.near)
- **FR:$cause** (P1): **`Cause`** — What pushes the most pressing metric.
  - `kind` (string) — `sessions`, `servers`, `cpu`, or `mem`
  - `used` (number), `limit` (number)
  - `level` (string) — `near` or `over`
  - `text` (string) — The metric and its top consumers in words
  - `usage` (@req FR:$usage)
- **FR:$usage** (P1): **`Usage`** — What uses the machine.
  - `ok` (boolean) — False when the process list cannot be read
  - `memOnly` (boolean, optional) — True on Windows
  - `mem` (Consumer[]), `cpu` (Consumer[]) — The top of each, 3 in a cause and 8 on request: `label`, `stem` (optional), `procs`, `reactor` (processes Reactor started), `memMB`, `memPct`, `cpu` (optional, percent of the machine)
  - `servers`, `sessions` — `reactor` and `other` counts
  - `serverList`, `sessionList` (Proc[], optional) — `pid`, `label`, `stem` (optional), `command` (the program and stem, with `…` for the arguments), `reactor` (boolean), `memMB`, `cpu` (optional), `run` (optional, the `key` of its run), `folder` (optional, the last folder name of a session) (@req FR:governor.census.list)
  - `reactor` (@req FR:$reactor-memory, optional) — On request, the memory of Reactor (@req FR:memory)
- **FR:$reactor-memory** (P1): **`ReactorMemory`** — What Reactor itself uses.
  - `totalMB` (number) — The sum of the parts
  - `parts` (object[]) — `id` (`host`, `board`, `pane`, `gpu`, `network`, or `other`), `label`, and `memMB`
  - `host` (object) — `rssMB`, `heapMB`, `externalMB`, `arrayBuffersMB`, and `caches`: `name`, `entries`, and `approxMB` (optional)
  - `trend` (number[]) — The total in MB once a minute, oldest first, the last 24 hours at most; `trendFrom` (ISO 8601) is the time of the first
  - `growth` (string, optional) — The plain sentence of `FR:monitor.usage.trend`
- **FR:$verification** (P1): **`Verification`** — The result of one AI test.
  - `ok` (boolean) — True when the test passed
  - `at` (string) — ISO 8601, when it ended
  - `durationMs` (number)
  - `error` (string, optional) — Why it failed, in plain words
  - `backend` (string, optional) — The backend that ran it
- **FR:$run** (P1): **`Run`** — One session or server Reactor started.
  - `id` (string) — Unique
  - `key` (string) — `owner/repo#n`
  - `kind` (string) — `review`, `sweep`, `assist`, or `server`
  - `backend` (string) — `sdk`, `cli`, or another executor name
  - `pid` (number, optional)
  - `startedAt` (string) — ISO 8601
  - `status` (string) — `starting`, `running`, `done`, `failed`, `gaveup`, `cancelled`, or `timeout`
  - `cpu` (number, optional) — Percent
  - `memMB` (number, optional)
  - `servers` (number) — Servers in its tree
  - `attempt` (number) — The try of the request: 1, then 2, up to `maxRetries + 1`
  - `error` (string, optional) — Why a failed run failed
  - `exitCode` (number, optional) — The exit code of the agent process, when it exited (@req FR:registry.record)
  - `url` (string, optional) — The link of a cloud session (@req FR:cloud.track.link)
  - `repo`, `title` (string, optional), `number` (number, optional) — The PR of the run (@req FR:registry.record.pr)
  - `ranArgs` (string[], optional) — The program and each argument of `ranWith`, each redacted, with the hook text as `<hook>` (@req FR:registry.record.with)
  - `command`, `ranWith` (string, optional) — The literal command line and what ran it (@req FR:registry.record.command, @req FR:registry.record.with)

## Architecture Constraints

- Host MUST keep the driver in four parts with injected edges: executor, runner, sampler, and clock
- Reactor schedules and runs ephemeral sessions; it MUST NOT depend on a long-lived manager session
- Host MUST start no real agent from a test
- The deny list and the hook narrow what a run tries; branch protection on the default branch (required checks, no direct push) stays the backstop

## External Dependencies

None
