---
id: reactor/app
title: Reactor App
description: Desktop shell and local host that run the Reactor page on the owner's own GitHub sign-in.
dependencies:
  - reactor/queue
  - reactor/ui
---

<!-- markdownlint-disable single-title -->

# Feature: Reactor App

## Purpose

Give the owner one app that answers "what must I do now" on first open, with no token to set and none exposed. The page lives in the UI package; this feature owns the host, the shell, and how they start.

## Scenarios

### FR:open: Open Reactor in a window

Project Maintainer needs to open a desktop window so that the queue appears and the count shows on the dock without a terminal.

- **FR:open.@command** (P1): Interface: `pnpm start` in `apps/reactor`
- **FR:open.window** (P1): Shell MUST open one window on the page, served by its own host
  > - @req FR:reactor/ui/open.@page
- **FR:open.single** (P2): Shell MUST open at most one window per user session
- **FR:open.bridge** (P1): Shell MUST give the page a bridge with one call, `open(url)`
  - **FR:open.bridge.allow** (P1): Bridge MUST open only `https://github.com/` addresses, in the default browser
- **FR:open.badge** (P2): Shell MUST show the number in the window title `Reactor (n)` as the dock badge
  - **FR:open.badge.zero** (P2): Shell MUST show no badge for zero
  > - @req FR:reactor/ui/open.count.title
- **FR:open.isolation** (P1): Window MUST run locked down
  - **FR:open.isolation.context** (P1): Window MUST turn context isolation on
  - **FR:open.isolation.node** (P1): Window MUST turn Node integration off
  - **FR:open.isolation.sandbox** (P1): Window MUST turn the sandbox on
- **FR:open.navigate** (P1): Window MUST refuse navigation away from the host address

### FR:fresh: See a fresh queue without waiting

Project Maintainer needs the queue to appear at once and stay current so that they never wait on GitHub.

- **FR:fresh.@http** (P1): Interface: HTTP on the loopback address
  - **FR:fresh.@http.queue** (P1): `GET /api/queue`
  - **FR:fresh.@http.refresh** (P1): `POST /api/refresh`
    - **FR:fresh.@http.refresh.now** (P2): Host MUST read at once on this call, whatever the age of the queue, unless a rate limit holds
  - **FR:fresh.@http.events** (P2): `GET /api/events`, a server-sent event stream
- **FR:fresh.output** (P1): `GET /api/queue` answers with the queue (@req FR:reactor/queue/$queue-list)
- **FR:fresh.cache** (P1): Host MUST answer from the last good queue and refresh it in the background
  - **FR:fresh.cache.stale** (P2): Host MUST refresh in the background only when the queue is older than 60 seconds
  - **FR:fresh.cache.first** (P2): Host MUST wait for the first read when it has no queue
  - **FR:fresh.cache.keep** (P2): Host MUST keep the last good queue when a read fails
  - **FR:fresh.cache.disk** (P1): Host MUST save each good queue to a file in the user's Catalyst folder
    - **FR:fresh.cache.disk.start** (P1): Host MUST show the saved queue at once, in under one second, on the next start
    - **FR:fresh.cache.disk.token** (P2): The saved file MUST hold no token
    - **FR:fresh.cache.disk.shape** (P2): Host MUST ignore a saved file that is not a queue
    - **FR:fresh.cache.disk.atomic** (P2): Host MUST write the saved file so a crash never leaves a part of it
- **FR:fresh.limit** (P1): Host MUST keep serving the last good queue when GitHub rate limits a read
  - **FR:fresh.limit.time** (P1): Host MUST serve the reset time with that queue
  - **FR:fresh.limit.hold** (P1): Host MUST NOT read GitHub again before the reset time
- **FR:fresh.events** (P2): Host MUST send a change event after each refresh that changes the queue
- **FR:fresh.error** (P1): Host MUST answer a failed first read with a status 502 and the readable message
  > - @req FR:reactor/queue/list.exit

### FR:private: Keep my GitHub token private

Project Maintainer needs the app to read GitHub on their sign-in so that no token is set, shown, or reachable from outside.

- **FR:private.token** (P1): Host MUST NOT send a GitHub token to the window or in any response
  > - @req FR:reactor/queue/trust.auth.private
- **FR:private.loopback** (P1): Host MUST listen on the loopback address only
- **FR:private.origin** (P1): Host MUST reject a request whose `Host` or `Origin` header is not the host's own address
- **FR:private.write** (P1): Host MUST stay read-only toward GitHub
- **FR:private.csp** (P2): Host MUST serve the page with a content policy that allows only the host's own files and `data:` fonts

## Data Model

None.

## Architecture Constraints

These govern `apps/reactor`, `packages/queue`, and `packages/ui` alike unless a row names one.

- **FR:arch.layout** (P2): Each app MUST live in `apps/{name}` and each shared library in `packages/{name}`
- **FR:arch.adapter** (P1): Source of `packages/ui` MUST reach Genesis only through its `src/genesis.ts` adapter file
  - **FR:arch.adapter.file** (P2): The package MUST have one adapter file
  - **FR:arch.adapter.surface** (P2): Adapter MUST export only the config, logging, error, and i18n pieces the package uses
  - **FR:arch.adapter.ui** (P2): Packages MUST import no list components from `@xerilium/genesis-ui`
  - **FR:arch.adapter.standin** (P2): The `packages/ui` adapter MUST hold plain stand-ins for the list components it needs
- **FR:arch.link** (P2): `.pnpmfile.cjs` at the repo root links unpublished Genesis packages from the checkout named by `GENESIS_DIR`
  - **FR:arch.link.dir** (P2): Install MUST read the Genesis checkout path from `GENESIS_DIR`
  - **FR:arch.link.rewrite** (P2): Hook MUST resolve each `@xerilium/genesis-*` dependency to the matching `packages/*` folder under `GENESIS_DIR`
  - **FR:arch.link.missing** (P2): Hook MUST fail the install with a message naming `GENESIS_DIR` when it is unset
- **FR:arch.isolation** (P2): The pnpm workspace of `apps/*` and `packages/*` MUST NOT join the root npm install, build, lint, or test runs

## External Dependencies

- Electron
- GitHub CLI (`gh`) for sign-in
