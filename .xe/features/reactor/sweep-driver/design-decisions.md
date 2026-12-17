# Design Decisions: Reactor Sweep Driver

## The driver runs work through an executor seam

- **Decision**: The driver takes pending work and runs it through the first `SweepExecutor` whose `canRun` is true. The UI executor launches `claude -p`; an Arc playbook executor fits the same seam later.
- **Date**: 2026-12-17
- **Why**: The governor, registry, and pages stay the same for any executor, and tests inject every edge (executor, runner, sampler, clock), so no test starts a real agent.
- **Rejected**: A driver that spawns `claude` itself; it would tie the loop to one backend.
- **Evidence**: Architect consult for the sweep driver.

## A capacity gauge in the rail footer

- **Decision**: A ring in the rail footer shows the binding limit; a click opens a popover with the switch and the runs; Monitoring holds the full table and history.
- **Date**: 2026-12-17
- **Why**: The load and the state show with no click, and the detail is one click away.
- **Rejected**: A status bar (no room beside the pane) and a separate window.
- **Evidence**: Creative director consult for the sweep driver.

## The breaker stops the driver and never resumes it

- **Decision**: After `stopAfter` failed runs in a row, or one failure no retry can mend, the driver pauses with the reason, and only the owner resumes it, after the preflight passes.
- **Date**: 2026-12-17
- **Why**: A broken setup must not burn runs in a loop.
- **Rejected**: An automatic resume after a wait; it repeats the same failure.
- **Evidence**: Owner feedback on a loop of failed runs.

## One merge path, enforced by a hook

- **Decision**: A PR merges only through `npx catalyst pr {n}` (Autopilot, gates green, not a draft, no hold). The deny list is a hint; a `PreToolUse` hook checks each Bash command and the package script it runs. Branch protection stays the backstop.
- **Date**: 2026-12-17
- **Why**: Prefix lists cannot stop `npm run x` from calling `gh pr merge`; the hook can read the script.
- **Rejected**: An empty `GH_CONFIG_DIR` for each run: it would also block the reads, comments, and pushes a sweep needs. It stays an owner decision with a scoped credential.
- **Evidence**: Architect review of PR 353.

## One driver per user

- **Decision**: The host that holds `~/.xe/reactor/host.lock` runs the driver; another host shows `held` with the reason and takes the lock when it frees.
- **Date**: 2026-12-17
- **Why**: Two drivers over one dispatch file run two agents on one PR.
- **Rejected**: A read-only web shell by default; the lock covers the app and the shell the same way.
- **Evidence**: Architect and engineer reviews of PR 353.
