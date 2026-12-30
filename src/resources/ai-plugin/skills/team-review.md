---
name: "team-review"
description: Find and fix problems in your product, branch, or pull request with every role agent at once
allowed-tools: Read, Edit, Write, Glob, Grep, Bash, Task, TodoWrite
argument-hint: "[pr-number|branch] [architect|content-strategist|creative-director|engineer|product-manager ...]"
Usage: /catalyst:team-review [pr-number|branch] [roles...]
Examples: /catalyst:team-review, /catalyst:team-review branch, /catalyst:team-review 123 architect engineer
---

# Team Review

Execute @node_modules/@xerilium/catalyst/playbooks/review-team.md

Map inputs:

- Arguments that are role names → `roles`
- At most one other argument → `target`
- `ai-platform` → "$$AI_PLATFORM$$"
