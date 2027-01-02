# Design Decisions: Reactor Decisions

## Extend REACTOR-QUESTION with a JSON block; keep the line

- **Decision**: The report keeps the `REACTOR-QUESTION: {summary}` line and adds one fenced block `json reactor-question` that holds `FR:$question-set`.
- **Date**: 2026-12-23
- **Why**: The line already exists, feeds the row tag, and is the fallback when a block is bad. A fenced block survives Markdown reports and cloud comments, and parses with no new channel.
- **Rejected**:
  - A new channel such as a file the session writes. A cloud run cannot reach it.
  - JSON only. A bad block would raise no row at all.
- **Evidence**: `FR:reactor/sweep-driver/decision.rebase.ask`, `FR:reactor/followups/report.line`.

## Always an array of questions, version 1

- **Decision**: The block holds `questions` (one to four) even for one question, with a `version`.
- **Why**: One shape means one parser. Four matches the AskUserQuestion limit that agents know. Versioning lets the format grow.
- **Rejected**: A single-question shorthand at the top level. It forks the reader.

## No preselected option, including the recommended one

- **Decision**: The recommended option shows a `Recommended` mark and a first position, and Reactor preselects nothing.
- **Why**: A preselected answer turns Submit into a rubber stamp. The owner owns the decision (Accountable principle).
- **Rejected**: Preselect the recommendation for speed. The keys `1` to `6` and one `Cmd+Enter` already make it fast.

## Submit posts a PR comment; the comment is the only answer channel

- **Decision**: Submit posts one comment with the Reactor prefix and a hidden marker, then queues a resume run. A comment the owner writes by hand still answers a legacy question.
- **Why**: The PR keeps the record (Transparent). Reactor already reads owner comments to re-queue the AI. A marker makes a double submit safe.
- **Rejected**: A private answer file. It leaves no trace on the PR and breaks cloud runs.

## One open set per PR

- **Decision**: A new set closes the older one as `Replaced`.
- **Why**: The AI asks on the current state. Two open sets on one PR would hold conflicting questions. `Several pending` means several PRs, plus several questions in one set.
- **Rejected**: A queue of sets per PR. It shows the owner questions the AI has already outgrown.

## Stale questions never resume by themselves

- **Decision**: A head change, a later report, or a closed PR marks the set stale. The owner chooses `Answer anyway`, `Ask again`, or `Dismiss`. A closed or merged PR closes the set with no run.
- **Why**: An answer to a changed problem can send the AI the wrong way. The cost of one click is low.
- **Rejected**: Auto-ask again on a change. It spends capacity on PRs the owner may not care about.

## Discuss opens the PR chat with a draft, never a sent message

- **Decision**: `Discuss with the agent` opens the chat on the session that asked, with the question and options as a draft. Reactor sends nothing. Drafts of the panel survive.
- **Why**: The owner decides what to say. A sent message would start a turn and spend capacity. A cloud run has no chat, so the panel says so and keeps the answer path.
- **Evidence**: `FR:reactor/chat/open.session`, `FR:reactor/chat/open.cloud`.

## Markdown is untrusted

- **Decision**: Page renders context with no raw HTML, no remote image, and only `https` links, shown with the host.
- **Why**: The text comes from an agent that reads PR content, so a prompt injection can write it. A tracking image or a hidden link is a leak.

## Legacy questions: best-effort options, never blocked

- **Decision**: Detect `A)`, `(B)`, `1.`, and `Option C:` and `I recommend A`; show cards when two or more match, else text and one field.
- **Why**: Old reports exist, and a free-text question must still be answerable. A wrong guess costs one misread card, and the full text shows beside it.

## Existing decision FRs stay; nothing deprecated

- **Decision**: `FR:reactor/sweep-driver/decision.rebase.ask`, `FR:reactor/queue/groups.decision`, and `FR:reactor/board-page/details.content` stay as released. This feature extends the line, the row, and the answer path through `@req` links and replaces only the Context, problem, and proposal fields of a row that holds a question set.
- **Why**: Their wording still holds. Every `ai-question` row without a block falls back to them. A downstream mention in those specs would break the upstream-only rule.

## Where the format lives: Reactor prompt now, Catalyst action later

- **Decision**: The Reactor startup prompt of every run carries the format (`FR:prompt.all`). Reactor changes no Catalyst action.
- **Date**: 2026-12-23
- **Why**: `CATALYST_DRIVER=reactor` is set only in Reactor runs. A prompt rule ships with Reactor and needs no Catalyst release.
- **Note for Catalyst actions (proposal, not an edit)**: When `CATALYST_DRIVER=reactor`, the playbooks that ask the user (`/catalyst:pr-review`, `/catalyst:pr-update`, `/catalyst:pr-sweep`, `/catalyst:create`, `/catalyst:change`, `/catalyst:fix`, and the shared AUQ action `actions/auq.md`) should not call AskUserQuestion or stop for input. They should end the report with `REACTOR-QUESTION:` and the `json reactor-question` block, with the recommended option marked and a consequence for each option. Outside Reactor they keep the AUQ behavior. One shared action would carry the format, so each playbook only calls it. The Catalyst repo owns this change and the format above is the contract.
