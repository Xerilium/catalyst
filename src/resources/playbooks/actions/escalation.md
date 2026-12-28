# Escalate Decisions

Decide whether a change needs a human before you apply it. Playbooks and agents link here instead of listing the criteria.

‼️ Write for **Plain Language**: like a human explaining it to a teammate

> - @req FR:ai-autonomy/escalate

## Inputs

- `change`: The fix, answer, or decision you are about to apply

## Instructions

Escalate the change instead of applying it when it:

- Changes scope or design, or forces a design fork
- Goes against the intent or scope of the PR or the repo
- Affects customers or system reliability
- Affects performance, reliability, usability, or overall quality
- Changes a user interface, user experience, or external interface (API, CLI, or MCP)
- Changes security or legal posture
- Keeps widening a partly done set of changes: escalate once, do not absorb each batch

When no criterion applies, apply the change.

Report the escalation: link and the exact action the human takes. Where it goes (report, AUQ, thread reply) is the calling playbook's call.

## Exit Criteria

- [ ] Every change checked against each criterion above
- [ ] Each match reported, not applied
