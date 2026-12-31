---
id: cli-pr
title: CLI PR
description: CLI commands that post Catalyst comments, keep PR state, and record dependencies on pull requests without AI judgment.
dependencies:
  - cli-engine
  - playbook-actions-git
---

<!-- markdownlint-disable single-title -->

# Feature: CLI PR

## Purpose

Give AI agents and scripts one reliable command per pull request chore, so comments, state, and dependencies come out the same every time. Reconciling labels, assignees and merges stays in `catalyst pr sync` (`FR:cli-engine/pr`).

## Scenarios

### FR:marker: Print the comment marker

AI Agent needs the Catalyst comment marker as text so that a comment it builds by hand, such as a line comment in a review, starts with the same marker as every other.

- **FR:marker.@cli** (P2): Interface: `catalyst pr marker --type {type} [--severity {severity}] [--platform {ai-platform}]`
  > - @req FR:cli-engine/cli.dynamic.subcommands
- **FR:marker.print** (P2): Command MUST print the marker line that the marker builder produces for the given type, severity and platform

### FR:comment: Post a pull request comment

AI Agent needs to post a top-level comment on a pull request so that every Catalyst comment starts with the marker and the visible prefix.

- **FR:comment.@cli** (P2): Interface: `catalyst pr comment <pr-number> [--body <text>] [--thread {node-id}] [--thread-state resolve|discuss] [--path {file} --line {n}] [--comments {json}] [--type {type}] [--severity {severity}] [--platform {ai-platform}]`
  > - @req FR:cli-engine/cli.dynamic.positional
  > - @req FR:cli-engine/cli.dynamic.subcommands
- **FR:comment.@playbook** (P2): Interface: `src/resources/cli-commands/pr/comment.yaml`
- **FR:comment.post** (P2): Command MUST post the body as a top-level comment that starts with the marker for the given type, `Status` when none is given
  > - @req FR:playbook-actions-git/github-pr-comment.marker
- **FR:comment.thread** (P2): Command MUST reply in an existing review thread when given the thread
  > - @req FR:playbook-actions-git/github-pr-comment.thread
- **FR:comment.thread-resolve** (P2): Command MUST resolve the thread when given `--thread-state resolve`
  > - @req FR:playbook-actions-git/github-pr-comment.thread-resolve
- **FR:comment.thread-discuss** (P2): Command MUST reopen the thread as needing discussion when given `--thread-state discuss`
  > - @req FR:playbook-actions-git/github-pr-comment.thread-discuss
- **FR:comment.line** (P2): Command MUST post a line comment, with its file and line, in one review with the other comments it is given
  > - @req FR:playbook-actions-git/github-pr-comment.line

### FR:block: Block a pull request

AI Agent needs to record that a pull request waits on other pull requests or issues so that GitHub shows it as blocked until they land.

- **FR:block.@cli** (P2): Interface: `catalyst pr block <pr-number> --blocked-by {blocker}[,{blocker}] [--platform {ai-platform}]`, where a blocker is a PR or an issue as `owner/repo#N`, `#N` or `N`
  > - @req FR:cli-engine/cli.dynamic.subcommands
- **FR:block.@playbook** (P2): Interface: `src/resources/cli-commands/pr/block.yaml`
- **FR:block.set** (P2): Command MUST set each blocker as a native GitHub blocked-by dependency on the PR, skipping any it already has
  > - @req FR:playbook-actions-git/github-pr-edit.blocked-by
- **FR:block.comment** (P2): Command MUST post a comment on the PR that names each blocker
  - **FR:block.comment.skip** (P2): Command MUST NOT post the comment when every blocker was already set

### FR:state: Read and write pull request state

AI Agent needs one command that reads and writes a pull request's state, so that it works with or without a checkout.

- **FR:state.@cli** (P2): Interface: `catalyst pr state <pr-number> [--patch <json>] [--repository {owner}/{repo}]`
  > - @req FR:cli-engine/cli.dynamic.positional
  > - @req FR:cli-engine/cli.dynamic.subcommands
- **FR:state.@playbook** (P2): Interface: `src/resources/cli-commands/pr/state.yaml`
- **FR:state.read** (P2): Command MUST print the state as JSON when it gets no patch
  > - @req FR:playbook-actions-git/github-pr-state-get.output
- **FR:state.write** (P2): Command MUST merge the patch and write when it gets a patch
  > - @req FR:playbook-actions-git/github-pr-state-set.output

## Data Model

None.

## Architecture Constraints

None.

## External Dependencies

None.
