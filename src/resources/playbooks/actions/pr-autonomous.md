# Run Pull Request Commands Unattended

Rules for `/catalyst:pr-sweep`, `/catalyst:pr-update`, `/catalyst:pr-review`, and `/catalyst:pr-loop` when `execution-mode` is `autonomous`. An external driver sends only the command and `autonomous`; no wrapper prompt is needed.

‼️ Write for **Plain Language**: like a human explaining it to a teammate

## Inputs

- `execution-mode`: `autonomous` or `interactive`. `interactive` keeps the command's own consultation. Skip this action unless the mode is `autonomous`.
- `answers` (optional): fenced block `json reactor-answers` with answers to an earlier escalation (see Answers)

## Instructions

### 1. Never ask

Never ask: no AskUserQuestion, no "should I continue?", no wait for a reply. This overrides every consult, approval, and AUQ step in the delegated playbook.

Take the safe default for any decision that has one, then continue. A safe default is reversible, stays inside the PR, and needs no judgment call about scope, design, customers, or security. Examples:

- Unsubmitted review blocks threaded replies → post one unthreaded comment (update), or skip the PR and report it as a gap (review)
- Uncommitted changes on the PR branch elsewhere → defer the PR and report it
- Fork code needs confirmation → treat it as declined
- PR number missing → report it as a gap and stop

### 2. Denied commands

When a command is denied, report the exact command once in the report's gaps and continue with the rest of the work. Never retry a denied command and never work around it.

### 3. Wait on checks

A queued, pending, or in-progress check means wait. Set a background timer for the repo's usual check time and re-check when it fires; never block. Never report a PR as unchanged or still being worked on while a check is queued or pending. Still pending after two waits → report the PR as testing.

### 4. Escalate only when no safe default exists

Escalate to the owner only when no safe default exists: a scope or design fork, a change that affects customers or system reliability, a change to a user interface, user experience, or public API, a change to security or legal posture, or a judgment finding the author could reasonably contest.

Never escalate an open review thread, a failing check, or a queued or pending check. Work those.

Leave the covered item untouched until the owner answers. Any number of questions are allowed in one report. Each question has a one-line summary, the context the owner needs, and options with one recommended.

### 5. Report with the escalation block

When any question is open, the escalation block is the last thing in the report: nothing after it, at most one block. When no question is open, omit the block.

The block is one line, then a fenced block, with nothing between them:

- Line: `REACTOR-QUESTION: {summary}`, where `{summary}` is one line naming the question count
- Fence: info string `json reactor-question`, holding one JSON object

Field rules:

- `questions`: one entry per open question; at least 1
- `id`: `{pr-number}-{n}`, unique in the block
- `pr`: PR number
- `question`: one line; `context`: one line
- `options`: at least 2; each has `label` and `action` (what happens if chosen); the first option is the recommended one
- `allowText`: true when the owner may answer in free text

Example:

````text
REACTOR-QUESTION: 2 questions need the owner
```json reactor-question
{
  "questions": [
    {
      "id": "448-1",
      "pr": 448,
      "question": "Reviewer wants the public flag renamed. Rename it?",
      "context": "The flag ships in the CLI; renaming breaks scripts that pass it.",
      "options": [
        { "label": "Keep the name", "action": "Reply with the reasoning; no code change" },
        { "label": "Rename it", "action": "Rename and keep the old name as an alias" }
      ],
      "allowText": true
    },
    {
      "id": "451-1",
      "pr": 451,
      "question": "Review keeps widening scope. Split the PR?",
      "context": "Three review rounds added unrelated changes to a half-done set.",
      "options": [
        { "label": "Split it", "action": "Move the new work to a follow-up PR" },
        { "label": "Absorb it", "action": "Keep growing this PR" }
      ],
      "allowText": false
    }
  ]
}
```
````

### 6. Answers

When `answers` is given, apply each answer to its PR and treat that question as resolved. The answer is `{"answers": [{"pr": 448, "id": "448-1", "option": 0}]}` in a fenced block with info string `json reactor-answers`; each entry has `pr`, `id`, and either `option` (zero-based index into the options) or `text`.

A stale answer (its PR or question no longer applies): ignore it and name it in the report.

## Exit Criteria

- [ ] Nothing asked; every decision with a safe default took it
- [ ] Each denied command reported once with its exact text
- [ ] Queued or pending checks waited on, never reported as unchanged
- [ ] No thread, failing check, or pending check escalated
- [ ] Escalation block last in the report when a question is open; omitted otherwise
- [ ] Each answer applied or named as stale
