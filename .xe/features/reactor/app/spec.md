---
id: reactor/app
title: Reactor App
description: Desktop app that hosts the Reactor pages in one locked-down window and installs on macOS, Windows, and Linux.
dependencies:
  - reactor/board-page
  - reactor/queue-feed
---

<!-- markdownlint-disable single-title -->

# Feature: Reactor App

## Purpose

Give the owner one installed app that hosts every Reactor page and answers "what must I do now" on first open.

## Scenarios

### FR:install: Install Reactor on my computer

Project Maintainer needs to install Reactor like any desktop app so that they never need a terminal, a checkout, or a developer toolchain to use it.

- **FR:install.@installer** (P1): Interface: one installer per platform
  - **FR:install.@installer.mac** (P1): macOS disk image
  - **FR:install.@installer.windows** (P1): Windows installer
  - **FR:install.@installer.linux** (P2): Linux package
- **FR:install.signed** (P1): Installer MUST be signed for its platform
- **FR:install.start** (P1): Installed app MUST start from the platform's usual launcher
- **FR:install.update** (P2): App MUST offer to update itself when a newer version exists
- **FR:install.standalone** (P1): Installed app MUST run with no checkout, package manager, or Node install on the computer

### FR:host: Host Reactor in a window

Project Maintainer needs one window that hosts the Reactor pages so that the queue appears and the count shows on the dock.

- **FR:host.window** (P1): Shell MUST open one window on the board page, served by its own host
  > - @req FR:reactor/board-page/open.@page
  > - @req FR:reactor/queue-feed/fresh.@http
- **FR:host.config** (P1): Shell MUST give the host its own folder as the start of the policy file search
  > - @req FR:reactor/queue-feed/fresh.config.walk
- **FR:host.genesis** (P1): Window MUST load the Genesis values, config, and i18n before it mounts the page
  - **FR:host.genesis.theme** (P1): Window MUST read the `ui.theme` setting from the address query, then the app default
- **FR:host.single** (P2): Shell MUST open at most one window per user session
- **FR:host.bridge** (P1): Shell MUST give the page a bridge with one call, `open(url)`
  - **FR:host.bridge.allow** (P1): Bridge MUST open only `https://github.com/` addresses, in the default browser
- **FR:host.focus** (P2): Host MUST give the page the `queue.focus` repos, where Autopilot is left out
  - **FR:host.focus.@http** (P2): Interface: `GET /api/focus` returns the repos as a JSON list
  > - @req FR:reactor/board-page/act.select.focus
- **FR:host.state** (P1): Host MUST give the page a way to save its page state, through the same `state` call that reads it
  > - @req FR:reactor/board-page/keep.save
- **FR:host.badge** (P2): Shell MUST show the number in the window title `Reactor (n)` as the dock badge
  - **FR:host.badge.zero** (P2): Shell MUST show no badge for zero
  > - @req FR:reactor/board-page/open.count.title
- **FR:host.isolation** (P1): Window MUST run locked down
  - **FR:host.isolation.context** (P1): Window MUST turn context isolation on
  - **FR:host.isolation.node** (P1): Window MUST turn Node integration off
  - **FR:host.isolation.sandbox** (P1): Window MUST turn the sandbox on
- **FR:host.navigate** (P1): Window MUST refuse navigation away from the host address
- **FR:host.csp** (P2): Host MUST serve the page with a content policy
  - **FR:host.csp.own** (P2): Policy MUST allow the host's own files
  - **FR:host.csp.fonts** (P2): Policy MUST allow `data:` fonts
  - **FR:host.csp.styles** (P2): Policy MUST allow inline styles
    - Fluent UI sets inline styles on its controls.
  - **FR:host.csp.scripts** (P2): Policy MUST NOT allow inline scripts or `eval`
  - **FR:host.csp.other** (P2): Policy MUST NOT allow any other source

## Data Model

None

## Architecture Constraints

None

## External Dependencies

- Electron
- `@xerilium/genesis-core` — config and i18n
- `@xerilium/genesis-ui` — values and themes
