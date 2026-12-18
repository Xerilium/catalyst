# Feedback: reactor/sweep-driver

## Follow-ups

- A Catalyst-side PR context standard: the `<!-- reactor-context -->` comment, with its sections, written by `/catalyst:pr-sweep` and the other PR commands
  - **Why**: Then a session with no Reactor reads and writes the same context.
- A cloud executor that fills the plan quota: start cloud runs while the 5-hour quota has room, and hold them when it is near its end
  - **Why**: Cloud runs use no capacity of this Mac. The quota is the limit, so it needs its own scheduler. The executor seam and `admit` are ready for it.
- Open a session in Claude Desktop or in Reactor from Monitoring
  - **Why**: The owner then watches a run or continues it by hand.
- Per-repo overrides of the Auto-sweep limits, the run place, and the commands
- Save and stop: tell a running session to write its progress to the PR context comment, then stop, so a later run continues it
  - **Why**: `claude -p` reads its prompt once and closes its input, so Reactor cannot send a message while it runs. It needs the Agent SDK backend or a stream-json input. Until then, no session reports `canSaveStop`.
- Decide what Reactor does with its runs when it quits
  - **Why**: Stop in Monitoring is the only stop the owner asked for, but quit still stops each run, so no session runs with no host to clean its worktree.

## Unverified on Windows

- Worktree paths under the home folder: `git worktree add` past 260 characters needs `core.longpaths`
- Disk use of the worktrees root: `du` is not on Windows, so it answers 0 MB
- The working folder of a session: Windows has no `lsof`, so a session has no folder name
- Server ports: `netstat` gives the pid only
- `npx catalyst pr` and `claude` through their `.cmd` shims
- The orphan sweep of a worktree that a running process holds open
