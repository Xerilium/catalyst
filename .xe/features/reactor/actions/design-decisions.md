# Design Decisions: Reactor Actions

## Actions are saved, then run by the repo's own tools

- **Decision**: The board saves what the owner picks. A later run executes each action with the Catalyst CLI in that PR's repo checkout. The host never writes to GitHub.
- **Date**: 2026-12-06
- **Why**: The owner's PR board already works this way. The CLI and playbooks hold the quality gates, and the CLI is repo-local, so the repo checkout is where the work belongs. A saved action also shows in the Pending AI action group until it is done.
- **Rejected**: One-click writes from the host. They skip the quality gates and need write access in the host.
- **Evidence**: Owner's PR board requirements; [PR 353](https://github.com/Xerilium/catalyst/pull/353) review.

## One go covers the listed Approve and Autopilot set

- **Decision**: Before a run, the host lists every Approve and Autopilot action. The owner's go covers that list and nothing added later.
- **Date**: 2026-12-06
- **Why**: Agents never add Autopilot or approve on their own. The owner's go is the authorization, and the saved action is only the request.
- **Rejected**: Treating a saved action as the authorization. A saved file is data, not a go.
- **Evidence**: Owner's PR board requirements.
