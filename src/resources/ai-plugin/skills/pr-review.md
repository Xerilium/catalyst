---
name: "pr-review"
description: Review a pull request for quality, correctness, and project alignment
allowed-tools: Read, Glob, Grep, Task, TodoWrite, Bash(gh pr list:*), Bash(gh pr view:*), Bash(gh pr edit:*), Bash(npx catalyst pr:*), Bash(gh pr diff:*), Bash(gh pr checkout:*), Bash(gh api user:*), Bash(gh api repos/*/pulls/*/reviews:*), Bash(gh api graphql:*), Bash(gh issue view:*), Bash(gh repo view:*), Bash(git branch:*), Bash(git status:*), Bash(jq:*)
argument-hint: [pr-number] [autonomous|interactive]
Usage: /catalyst:pr-review [pr-number] [autonomous|interactive]
Examples: /catalyst:pr-review 123, /catalyst:pr-review 123 autonomous
---

# Review Pull Request

Execute @node_modules/@xerilium/catalyst/playbooks/review-pull-request.md

Map inputs:

- First argument → `pr-number`
- `autonomous` or `interactive` → `execution-mode`
- A `json catalyst-answers` block → `answers`
- `ai-platform` → "$$AI_PLATFORM$$"
