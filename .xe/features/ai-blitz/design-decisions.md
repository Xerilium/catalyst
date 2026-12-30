# Design Decisions: ai-blitz

## One command that reuses pr-review and the role agents

**Decision**: A separate command finds and fixes with all five role agents. It posts to pull requests by the `pr-review` rules and uses its severity scale.

**Date**: 2026-12-30

**Why**: `pr-review` is one reviewer on one pull request and changes no code. A quality blitz also takes a branch or the whole product, and fixes what it finds.

**Rejected**:

- **A flag on `pr-review`** — ties the review to a pull request and adds fixing to a playbook that forbids it.
- **A review section in each role agent** — the command can send the same instructions, and agent files stay stable.

## Review is read-only by instruction, fixes are serial

**Decision**: Reviewing roles are told to change nothing. The command starts from a clean tree, so any change they make shows. Fixes then run one role at a time.

**Date**: 2026-12-30

**Why**: The role agents keep their write tools for the fix step. One writer at a time avoids two roles editing the same file.

**Rejected**:

- **Restricted reviewer agents** — five more agent files to keep in step with the roles.
- **Parallel fixes** — roles share files, so edits would collide.

## Fixes on another person's pull request are suggestions

**Decision**: Push fixes only to pull requests the developer authored.

**Date**: 2026-12-30

**Why**: A push to another person's branch changes their work without consent. Running code from their branch is also a risk.

**Rejected**:

- **Push to any writable branch** — can overwrite or surprise the author.

## Pull request and loop rules come from pr-sweep and pr-loop

**Decision**: On a pull request the command follows the `pr-sweep` rules, and `loop` uses the `pr-loop` exit rules. It points to those playbooks and does not restate them.

**Date**: 2026-12-30

**Why**: One home for each rule. The command stays stricter in two places: it never merges and never force-pushes.

**Rejected**:

- **Run the whole `pr-loop` once per role** — five loops would post five reviews and edit one branch at the same time.

## Shell access is a named list

**Decision**: The skill pre-approves the `pr-sweep` shell commands, without rebase or stash, plus branch switching and common test commands. Other commands prompt.

**Date**: 2026-12-30

**Why**: Roles with write access read untrusted pull request content. An instruction alone does not stop injected text.

**Rejected**:

- **Unrestricted shell** — any injected command would run without a prompt.

**Remaining risk**: Test commands run repository code. Fork and other-author rules forbid running it, by instruction only.

## Peer review is one bounded request

**Decision**: A fix in another role's area gets one review from that role per round. The reviewer answers and does not pass it on.

**Date**: 2026-12-30

**Why**: Unbounded requests between agents can cycle. Open disagreements go to the developer.

**Rejected**:

- **Every role reviews every fix** — five times the cost for little gain.
