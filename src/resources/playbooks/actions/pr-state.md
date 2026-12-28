# Read and Write PR State

Read or write one pull request's state comment through `npx catalyst pr state`, so later sessions, people, and outside programs see what the agents decided and what they wait on. Fields: `npx catalyst pr state --help`.

‼️ State is a record, not a gate. When a read or write fails, report the gap once and continue the calling playbook.

## Inputs

- `mode`: `read` or `write`
- `pr-number`: GitHub PR number
- `patch`: JSON object to merge (`write` only); the calling playbook names the fields

## Instructions

### Read

Run `npx catalyst pr state {pr-number}`. It prints `{ state, id?, url? }` as JSON. Use `state.phase`, `state.owner`, `state.blockers`, open `state.threads`, and `state.lastSweep` as context from earlier sessions. Ignore a `lastSweep` whose `head` differs from the PR's current head.

### Write

1. Add `session` to the patch: `{ "id": "{session-id}", "kind": "local", "at": "{now}" }`. Use `cloud` in a cloud session. `id` is opaque: never a local path, user name, or email.
2. Write the patch to `state-patch.json` with a quoted heredoc (`cat > state-patch.json <<'EOF'`), so the shell never expands it.
3. Run `npx catalyst pr state {pr-number} --patch "$(cat state-patch.json)"`, then delete the file.

Field rules:

- `phase`: `review`, `update`, `waiting`, or `ready`
- `owner`: a role (`author`, `reviewer`, `maintainer`, or `agent`), never a login
- `blockers`, `threads`, `decisions`, `followUps`: items with a stable `id`; a repeat `id` replaces its item
- `lastSweep`: `{ "at": "{now}", "outcome": "reviewed|updated|clean|skipped|blocked", "head": "{full-head-sha}" }`
- `report`: `{ "summary": "{one line}", "at": "{now}" }`
- Never put secrets or personal data in state

## Exit Criteria

- [ ] Read: state used as context, or the gap reported
- [ ] Write: patch sent with `session`, `state-patch.json` deleted, or the gap reported
