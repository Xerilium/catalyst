---
name: "quality-blitz"
description: Find and fix problems in your product, branch, or pull request with every role agent at once
allowed-tools: Read, Edit, Write, Glob, Grep, Bash, Task, TodoWrite
argument-hint: "[pr-number|branch] [loop] [architect|content-strategist|creative-director|engineer|product-manager ...]"
Usage: /catalyst:quality-blitz [pr-number|branch] [loop] [roles...]
Examples: /catalyst:quality-blitz, /catalyst:quality-blitz branch, /catalyst:quality-blitz 123 architect engineer, /catalyst:quality-blitz branch loop
---

# Quality Blitz

Execute @node_modules/@xerilium/catalyst/playbooks/quality-blitz.md

Map inputs:

- Arguments that are role names → `roles`
- The argument `loop` → `loop`
- At most one other argument → `target`
- `ai-platform` → "$$AI_PLATFORM$$"
