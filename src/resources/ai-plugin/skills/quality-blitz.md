---
name: "quality-blitz"
description: Find and fix problems in your product, branch, or pull request with every role agent at once, then commit the fixes and push where allowed
allowed-tools: Read, Edit, Write, Glob, Grep, Task, TodoWrite, Bash(gh pr list:*), Bash(gh pr view:*), Bash(gh pr checkout:*), Bash(gh pr comment:*), Bash(gh pr edit:*), Bash(gh pr diff:*), Bash(gh search prs:*), Bash(gh api repos/*/pulls/*/reviews:*), Bash(gh api repos/*/pulls/*/comments/*/replies:*), Bash(gh api graphql:*), Bash(gh issue view:*), Bash(gh repo view:*), Bash(git branch:*), Bash(git status:*), Bash(git fetch:*), Bash(git worktree:*), Bash(git push:*), Bash(git log:*), Bash(gh run list:*), Bash(npx catalyst pr:*), Bash(git diff:*), Bash(git add:*), Bash(git commit:*), Bash(jq:*), Bash(git switch:*), Bash(gh pr create:*), Bash(gh api user:*), Bash(npm ci:*), Bash(pnpm install:*), Bash(npm test:*), Bash(npm run:*), Bash(pnpm test:*), Bash(pnpm run:*), Bash(dotnet test:*)
argument-hint: "[pr-number|pr-url|branch|branch-name] [loop] [architect|content-strategist|creative-director|engineer|product-manager ...]"
Usage: /catalyst:quality-blitz [pr-number|pr-url|branch|branch-name] [loop] [roles...]
Examples: /catalyst:quality-blitz, /catalyst:quality-blitz branch, /catalyst:quality-blitz 123 architect engineer, /catalyst:quality-blitz branch loop
---

# Quality Blitz

Execute @node_modules/@xerilium/catalyst/playbooks/quality-blitz.md

Map inputs:

- Arguments that are role names → `roles`
- The argument `loop` → `loop`
- Any other argument → `target`
- `ai-platform` → "$$AI_PLATFORM$$"
