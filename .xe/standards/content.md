# Content standard

Write every word the owner reads in Simplified Technical English: short sentences, active voice, one meaning for each word.

## Voice

- Reactor is "Reactor". The owner is "you".
- Never write "I", "my", "the owner", or "the doctor" in text the owner reads.
- "me" stays only in the fixed names `Needs me` and `Assign to me`.
- Sentence case. Verb-first buttons. A command that opens a dialog ends with `…`.

## Problem message

Every problem message has three parts, in this order:

1. **What happened.** One short sentence that names the thing (PR, repo, tool).
2. **Why.** The cause in plain words. If Reactor does not know it, say so.
3. **What next.** One action: what you do, or what Reactor does and when.

- A notice headline holds parts 1 and 3, in at most 12 words. Part 2 goes in the details.
- The button label repeats the verb of part 3.
- Never put raw error text in part 3.
- Never cut a sentence in silence. Rewrite it, or keep it whole in the details.

## Notices

- A warning or an error is only for what the owner must act on. All else is `info` (neutral icon) or `success`.
- Put no emoji in text. The icon carries the tone.
- A notice has a button, or it is purely informative and expires.
- One notice for each kind. It updates in place with a count, and never repeats for each item.

## Glossary

| Concept | Use | Never |
| --- | --- | --- |
| Separate work that a session finds | **Suggested task** | follow-up, followup |
| Pull request | **PR** | pull request |
| One PR in text | **{repo} #{n}** | `PR #{n}` with no repo, the raw `owner/repo#n` key |
| Give the next action to a person | **Assign** | Hand off, Take over |
| Let Autopilot own a PR | **Turn on Autopilot** | Hand it to Autopilot, Enable Autopilot, sign off |
| A thread that waits on you to confirm it | **Confirm** (the `signoff` action) | Sign off |
| Auto-sweep stopped by you | **Paused** | Stopped, Off |
| Auto-sweep waits for a resource | **Waiting** and the cause, such as "Waiting for CPU" | Held, on hold, holds |
| A PR with the Paused label | **Paused by label** | bare Paused |
| A snoozed PR | **Snoozed** | pause until Monday |
| Reactor stopped work on a PR after failures | **Retrying later** | parked, gave up, stopped trying, handled marks |
| A PR that no AI run moves | **Stalled** | No agent |
| What stops a PR | **Waiting on** | Blocker (as a field name) |
| Release importance level | **Release blocker** | bare Blocker |
| The thing that does AI work | **the AI** | agent, the doctor, Owner session |
| One unit of AI work | **run** | work, step |
| One Claude process | **session** | |
| The user | **you** | the owner, me, I |
| A GitHub account or org | **account** | owner |
| Background pass over all PRs | **Auto-sweep** (feature), **sweep** (one pass) | the driver, look, check |
| Test a setup condition again | **Check again** | Recheck |
| Do a failed thing again | **Try again** | Retry |
| Read from GitHub again | **Refresh** | Reload, Rebuild queue |
| Remove a notice | **Dismiss** | Close it, Clear all |
| The user's computer | **this computer**, **Local** | This Mac, this machine, locally |
| Per-PR checkout | **working folder** | worktree |
| GitHub request limit | **GitHub rate limit** | GitHub limit, quota |
| Manual test of a running PR | **Live test** | Live check, Validate |
| A review you started and did not submit | **Draft review** | Pending review |
| Your PR that waits for a reviewer | **Waiting for review** | Pending review |
| Make a draft PR ready | **Take out of draft** | publish, mark ready |
| Claude sign-in (noun) | **Sign-in** | Sign in expired |
| Full disk | **Disk almost full** | Disk nearly full |
| Screens | **Settings**, **Monitoring**, **Setup** | lower-case forms |
| The chat panel | **Chat** | Chat with Tori, Chat with agent |
| The assistant in Chat | **Tori** (her own lines may use "I" and one emoji) | the bot, the agent |
| A claim that a PR is yours to run | **Assign to me** | Hand off, Take over |
| Run a PR on this computer | **Run on this computer** | Run locally |
| Choice that stops a task | **Dismiss** | Close it, Delete (for notices) |
| Answer to a question | the answer text only | "If you pick this:" and other prefixes |
| Stop all AI work and keep it | **Stop and save** | Save and stop |

## Rules added in the copy audit

- Every icon-only control has a tooltip and an aria-label with the same verb.
- A button is a verb ("Try again", "Dismiss"), never a noun.
- Use "owner" only for a GitHub `owner/repo` path in code. In text say **account**.
- Say **PR**, never "pull request", in the UI.

## Words with one meaning

| Word | Means only | Say instead |
| --- | --- | --- |
| Paused | The state of Auto-sweep, or the label | |
| Pending | Nothing | Waiting for a server, Waiting for review, Waiting for changes, Draft review |
| Blocker | A release importance level | Waiting on |
| check | A CI check or a setup check | sweep pass, GitHub read |
| Approved | Say who | Approved by you, Approved by others |
| Draft | Two words | Draft PR, Draft review |
