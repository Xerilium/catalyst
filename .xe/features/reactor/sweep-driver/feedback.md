# Feedback: reactor/sweep-driver

## Suggested tasks

- Ship the Catalyst CLI in the packaged app: copy `@xerilium/catalyst` with its runtime dependencies beside the app, outside the archive, and run it with a Node that ships too
  - **Why**: `FR:merge.bundled` finds it only when Reactor runs from its repo. The package holds no `node_modules`, and the step starts `node` from the PATH.
- A Catalyst-side PR context standard: the `<!-- reactor-context -->` comment, with its sections, written by `/catalyst:pr-sweep` and the other PR commands
  - **Why**: Then a session with no Reactor reads and writes the same context.
- A cloud executor that fills the plan quota: start cloud runs while the 5-hour quota has room, and hold them when it is near its end
  - **Why**: Cloud runs use no capacity of this Mac. The quota is the limit, so it needs its own scheduler. The executor seam and `admit` are ready for it.
- Open a session in Claude Desktop or in Reactor from Monitoring
  - **Why**: The owner then watches a run or continues it by hand.
- Per-repo overrides of the Auto-sweep limits, the run place, and the commands
- An Agent SDK backend with an API key, or with Anthropic approval for the owner's sign-in
  - **Why**: The SDK gives in-process hooks and `interrupt()`, but Anthropic does not allow a claude.ai sign-in in a third-party product without approval. `claude -p --input-format stream-json` gives live messages today (`FR:live`).
- Decide whether a run can outlive Reactor: today a quit asks first (`FR:run.stop.quit.ask`) and then stops each run
  - **Why**: A run with no host leaves its worktree and its result with no one to clean or read them.

## Unverified on Windows

- Worktree paths under the home folder: `git worktree add` past 260 characters needs `core.longpaths`
- Disk use of the worktrees root: `du` is not on Windows, so it answers 0 MB
- The working folder of a session: Windows has no `lsof`, so a session has no folder name
- Server ports: `netstat` gives the pid only
- `npx catalyst pr` and `claude` through their `.cmd` shims
- The orphan sweep of a worktree that a running process holds open
- The orphan check reads the command line with PowerShell `Get-CimInstance`, so a `claude.cmd` run under cmd.exe or node.exe shows as claude
- The stop of a run: `taskkill /T` without `/F` asks a console process to close, and a process with no window may ignore it until the forced stop 5 seconds later
- The PATH of the host: Windows keeps the PATH it started with and never reads a login shell, so a tool installed after the login is missing until a restart
- Cloud runs: `claude --cloud` needs a terminal, and Windows has no `script`, so cloud runs refuse to start there
- The CPU and memory read: one PowerShell `Get-CimInstance Win32_Process` call each sample, which can take more than a second
- Reveal and open the log: `explorer.exe /select,` with a path that has spaces

## Attribution

- Sign a merge that ran no AI, so the PR shows that Reactor or Catalyst merged it: not before Reactor is released, when it helps to spread the word; decide then if repos without Catalyst get the sign

## Tori unblocks and reports

- When Reactor stalls on a fault of its own, Tori unblocks the owner; fixing a fault of Reactor is allowed, working around a guard never is
- A fix or a workaround for a fault of Reactor changes no repo of the owner
- Tori reports the fault to the Reactor team, anonymized; off until the owner opts in, and the owner sees each report before it is sent
- Agents stay positive and blame no one, Reactor included: with Tori opted in they ask Tori for help; else they ask the owner to ask Tori for an assist

## Owner control of guards

- The owner can allow a blocked action once, for the session, or for the repo, from chat or from Settings; each guard is on by default
- In chat, a block shows a card with these choices; only a click by the owner grants one, never the text or the call of an agent or Tori
- A guard that is off never asks again; Reactor shows that it is off and logs each action it let through

## Decisions

- Before a decision reaches the owner, check that later comments or commits have not already answered it; say nothing that blames the asking agent.
