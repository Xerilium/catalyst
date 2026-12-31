---
id: reactor/release
title: Reactor Release
description: Signed builds, one update feed, a build that repeats from one commit, and a staged rollout of Reactor.
dependencies:
  - reactor/actions
  - reactor/app
  - reactor/setup
  - reactor/sweep-driver
---

<!-- markdownlint-disable single-title -->

# Feature: Reactor Release

## Purpose

Get a signed Reactor build to each owner, keep it current, and prove each build before it ships. Installing Reactor installs nothing else.

## Scenarios

### FR:get: Get Reactor and stay current

Project Maintainer needs to download one signed installer and get each later version in the app so that they never build from source.

- **FR:get.feed** (P1): Each release MUST publish its installers and update files to GitHub Releases of the public repo `Xerilium/reactor`, which holds releases only
  > - @req FR:reactor/app/install.update.feed
  - **FR:get.feed.tag** (P1): The release tag in the feed MUST be `v{version}`, and the source commit in the Catalyst repo MUST carry the tag `reactor-v{version}`
  - **FR:get.feed.fixed** (P1): A shipped build MUST read no other feed address, so the feed address never changes after the first tester build
- **FR:get.mac** (P1): The macOS release MUST be one disk image for the first install and one zip for updates, for Apple silicon, signed with a Developer ID certificate, notarized, and stapled
  > - @req FR:reactor/app/install.@installer.mac
  > - @req FR:reactor/app/install.signed
  - **FR:get.mac.min** (P1): The macOS build MUST set macOS 14 as its minimum system version
  - **FR:get.mac.place** (P1): While the app runs from a disk image or a read-only folder, App MUST offer `Move to Applications` and MUST NOT start an update
- **FR:get.windows** (P2): The Windows release MUST be one signed per-user installer for x64 that needs no administrator rights
  > - @req FR:reactor/app/install.@installer.windows
  - **FR:get.windows.min** (P2): The Windows installer MUST refuse a system older than Windows 10 22H2 with one plain line
  - **FR:get.windows.winget** (P3): From the public stage (`FR:stage.public`), each stable release MUST publish the winget package `Xerilium.Reactor` that points at the same signed installer
- **FR:get.version** (P1): Reactor MUST have its own semantic version, kept in the package file of the app and independent of the Catalyst CLI version
  - **FR:get.version.about** (P2): The About panel MUST show the Reactor version, the channel, and the oldest Catalyst version Reactor works with (`FR:mode.floor`)
- **FR:get.channel** (P1): The feed MUST have two channels: `stable` for a version with no pre-release part, and `beta` for a version that ends in `-beta.{n}`, published as a GitHub pre-release
  - **FR:get.channel.follow** (P1): A build MUST follow the channel of its own version unless the owner picks the other channel
  - **FR:get.channel.pick** (P2): Settings MUST let the owner join or leave `beta`, and a build that leaves `beta` MUST wait for the next `stable` version that is newer
- **FR:get.update** (P1): App MUST check the feed at start and once a day, ask before it downloads, and ask again before it restarts
  > - @req FR:reactor/app/install.update
  - **FR:get.update.verify** (P0): App MUST install an update only when its checksum matches the feed and its code signature is from the same publisher as the running app
  - **FR:get.update.up** (P0): App MUST NOT install a version that is lower than the running version
  - **FR:get.update.off** (P1): `REACTOR_NO_UPDATE=1` or the Settings choice MUST turn off the check, and App MUST send nothing to the feed while it is off
  - **FR:get.update.fail** (P1): When a check or a download fails, App MUST keep running the current version and say so in one line in Settings, with no dialog
- **FR:get.files** (P2): Each release MUST carry its notes, a SHA-256 checksum file, and the list of parts (`FR:build.sbom`)

### FR:alone: Install Reactor with nothing else

Project Maintainer needs the install of Reactor to change nothing but Reactor so that they trust it on a computer with many repos.

- **FR:alone.none** (P0): An install or an update of Reactor MUST NOT install a tool, MUST NOT install Catalyst, and MUST NOT write to any repo
- **FR:alone.consent** (P0): Reactor MUST add Catalyst to a repo only after one click for that repo, and only as a pull request that the owner merges
  > - @req FR:reactor/setup/install.catalyst
  > - @req FR:reactor/app/host.install
- **FR:alone.source** (P1): The Reactor source MUST stay a private workspace app of the Catalyst repo, and MUST NOT be a part of the `@xerilium/catalyst` package or of any npm package
- ~~**FR:alone.nocopy**~~: [deprecated: FR:alone.shipped] Reactor MUST NOT carry a copy of the Catalyst CLI, and MUST run each Catalyst step with the version the repo pins
- ~~**FR:alone.pinned**~~: [deprecated: FR:alone.shipped] Reactor MUST run each Catalyst step with the version the repo pins, except where `FR:reactor/sweep-driver/merge.bundled`, `status.enobufs`, or `switch.untrusted.base` runs the Catalyst beside its own source, and the packaged app MUST NOT carry a copy of the Catalyst CLI
- **FR:alone.shipped** (P0): Reactor MUST run each Catalyst step with the version the repo pins, except where `FR:reactor/sweep-driver/merge.bundled`, `status.enobufs`, or `switch.untrusted.base` runs the Catalyst that ships with Reactor, and the packaged app MUST carry that Catalyst, built from the same commit, with its dependencies, as files outside the app archive
  > - @req FR:reactor/sweep-driver/status.run

### FR:mode: Work in repos with and without Catalyst

Project Maintainer needs Reactor to work in every repo and to say what Catalyst adds so that a repo without Catalyst is not a broken repo.

- **FR:mode.class** (P1): Host MUST give each repo one mode: `catalyst` when it has `.xe/config/catalyst.json` and a Catalyst version at or above the floor (`FR:mode.floor`), else `reduced`
  > - @req FR:reactor/app/host.catalyst
- **FR:mode.reduced** (P1): In `reduced` mode, Reactor MUST keep the board, the PR pane, Focus, every action the owner does by hand, and the AI review, update, and sweep that run the commands the owner set or the bundled guidance
  > - @req FR:reactor/actions/dispatch.command.repo
  > - @req FR:reactor/actions/dispatch.command.fallback
  - ~~**FR:mode.reduced.off**~~: [deprecated: FR:mode.reduced.writes] In `reduced` mode, Host MUST NOT run `catalyst pr`, a status update, a merge, a `/catalyst:` command, the label sync, or a Catalyst playbook
  - **FR:mode.reduced.writes** (P0): In `reduced` mode, Host MUST NOT run a status update, a `/catalyst:` command, the label sync, or a Catalyst playbook other than the merge step of `FR:reactor/sweep-driver/merge.bundled`
    > - @req FR:reactor/sweep-driver/merge
  - **FR:mode.reduced.say** (P2): Settings MUST show, for each `reduced` repo, one line that names what is off and one `Install Catalyst` or `Upgrade Catalyst` action
- **FR:mode.floor** (P1): The oldest Catalyst version Reactor works with MUST be 0.4.0, held as one constant that the host, the About panel, and the release notes read
  - **FR:mode.floor.old** (P1): A repo with Catalyst below the floor MUST run in `reduced` mode and MUST raise the `old-catalyst` decision with the upgrade as its fix
    > - @req FR:reactor/sweep-driver/prep.oldpin
  - **FR:mode.floor.advise** (P2): A repo with Catalyst below 0.4.2 MUST show one line that says a large PR needs 0.4.2 or later
    > - @req FR:reactor/sweep-driver/status.enobufs
  - **FR:mode.floor.newer** (P2): A repo on a Catalyst major version above the newest one this build was tested with MUST stay in `catalyst` mode and MUST raise one notice that names both versions
- **FR:mode.check** (P1): Before each Catalyst step, Host MUST read the Catalyst version from the installed package in the folder of the run and MUST skip the step, with a History entry and no failure, when it is below the floor
  > - @req FR:reactor/app/host.catalyst.version
  - **FR:mode.check.tested** (P1): Each release MUST pass the Catalyst steps of the smoke test (`FR:proof.smoke`) against the floor version and against the `latest` version of the npm registry
- **FR:mode.claude** (P1): Host MUST compare the version of the owner's Claude Code with the oldest version this build was tested with, and Setup MUST say `Update Claude Code` when it is older

### FR:build: Build the same app from the same commit

Project Maintainer needs one command that builds a release from one commit on any release computer so that a build never depends on one person's folders.

- **FR:build.lock** (P0): The repo MUST keep the pnpm lock file of the workspace, and a release build MUST install with the lock file frozen
- **FR:build.genesis** (P0): A release build MUST take each Genesis package from a package archive kept in `vendor/genesis/` of the repo, and MUST read no folder outside the repo
  - **FR:build.genesis.source** (P1): `vendor/genesis/SOURCE.json` MUST name the Genesis commit and the SHA-512 of each archive, and the build MUST fail when an archive does not match
  - **FR:build.genesis.dev** (P2): The install MUST link a Genesis checkout only while `GENESIS_DIR` is set, and a release build MUST fail while it is set
  - **FR:build.genesis.registry** (P3): Once Genesis publishes to the npm registry, the build MUST take Genesis from the registry and `vendor/genesis/` MUST be removed
- **FR:build.tools** (P1): The repo MUST pin the Node version, the pnpm version, and the exact Electron version of a release build
- **FR:build.script** (P1): One command, `pnpm release`, MUST run every release step in order on the release computer, and a CI job MUST call that same command and add no step of its own
  - **FR:build.script.clean** (P0): The script MUST stop when the work tree has a change or the commit does not carry the tag `reactor-v{version}`
  - **FR:build.script.verify** (P1): The script MUST run the type check and every test of the app and its packages, and MUST stop on a failure
  - **FR:build.script.sign** (P0): The script MUST build, sign, and notarize the installer, then MUST check the signature, the notarization ticket, and the Gatekeeper verdict of the result
    > - @req FR:reactor/app/install.signed
  - **FR:build.script.smoke** (P0): The script MUST run the smoke test (`FR:proof.smoke`) on the signed app and MUST stop on a failure
  - **FR:build.script.draft** (P1): The script MUST upload the files to a draft release of the feed, and only a person publishes the draft
  - **FR:build.script.dry** (P2): `pnpm release --dry` MUST run every step with no signing, no notarization, and no upload
- **FR:build.os** (P1): Each platform MUST be built on its own OS, with no cross-build
- **FR:build.secrets** (P0): No signing certificate, password, or key MUST be in the repo, in a file under the work tree, or in the output of the script
  - **FR:build.secrets.local** (P1): On the release computer, the script MUST sign with the certificate of the login keychain and MUST notarize with a keychain profile of `notarytool`
  - **FR:build.secrets.ci** (P2): In CI, the signing inputs MUST be secrets of one environment that needs an approval by a person for each run
- **FR:build.license** (P1): The script MUST stop when a shipped part has a license that is not in the allow list or in the list of named exceptions
- **FR:build.sbom** (P2): The script MUST write a CycloneDX list of every shipped part and attach it to the release
- **FR:build.record** (P2): The release notes MUST record the commit, the hash of the lock file, the Genesis commit, and the Node, pnpm, and Electron versions

### FR:proof: Prove the packaged app

Project Maintainer needs each build tested as an installed app so that a fault of packaging never reaches an owner.

- **FR:proof.smoke** (P0): The smoke test MUST start the packaged app with an empty home folder and an empty settings folder, and MUST end with one pass or fail line for each check
  - **FR:proof.smoke.page** (P0): The smoke test MUST fail unless the host answers and the board page loads in the window
  - **FR:proof.smoke.pty** (P0): The smoke test MUST fail unless the terminal module loads from the app and runs one shell command
  - **FR:proof.smoke.sdk** (P0): The smoke test MUST fail unless the Claude Agent SDK loads from the app and starts the `claude` command of the computer
  - **FR:proof.smoke.path** (P0): The smoke test MUST fail unless the app, started with the PATH of a launcher and not of a shell, finds `git`, `gh`, `node`, `npx`, and `claude`
    > - @req FR:reactor/app/host.path
  - **FR:proof.smoke.fuses** (P1): The smoke test MUST fail unless the fuses of the app match the build rules
    > - @req FR:reactor/app/install.fuses
  - **FR:proof.smoke.catalyst** (P1): The smoke test MUST run `catalyst pr` with no merge in one test repo at the floor version and in one at the `latest` version
- **FR:proof.sdk** (P0): The packaged app MUST carry the Claude Agent SDK as files outside the app archive, MUST start the `claude` command the owner installed, and MUST NOT start a program from inside the archive
- **FR:proof.clean** (P1): Before each stage (`FR:stage`), a person MUST do the first run on a computer account with none of `git`, `gh`, `node`, and `claude`, and record the result in the checklist
  > - @req FR:reactor/setup/first.open
- **FR:proof.update** (P1): Before a release is published, a person MUST update an install of the previous release to it through the feed and record the result
- **FR:proof.apart** (P1): A build that is not installed MUST keep its state in `~/.xe/reactor-dev`, so it never shares state or the host lock with the installed app

### FR:trust: Know what Reactor keeps, sends, and asks

Project Maintainer needs a short and true statement of what Reactor stores and sends so that they can decide to install it.

- **FR:trust.secret** (P0): Reactor MUST keep no password, token, API key, or one-time code, in a file, in the log, or in the OS keystore
  > - @req FR:reactor/setup/first.private
  - **FR:trust.secret.pane** (P1): The only sign-in data Reactor keeps MUST be the GitHub session of the PR pane, encrypted with a key of the OS keystore and removed by `Sign out`
    > - @req FR:reactor/app/pane.session.keep
    > - @req FR:reactor/app/pane.session.clear
- **FR:trust.silent** (P0): Reactor MUST send no usage data, no analytics, and no crash report, and MUST have no setting that turns one on
  > - @req NFR:reactor/app/privacy
- **FR:trust.calls** (P1): The network calls of Reactor itself MUST go only to GitHub and to the npm registry, and the release notes MUST list each host and its purpose
  - **FR:trust.calls.loopback** (P0): Host MUST listen only on the loopback address of the computer, so no firewall prompt shows and no other computer reaches it
- **FR:trust.runtime** (P1): The macOS app MUST use the hardened runtime with the JIT entitlement only
  - **FR:trust.runtime.add** (P1): Each further entitlement MUST have a recorded reason and a smoke test that fails without it
  - **FR:trust.runtime.never** (P0): The macOS app MUST NOT turn off library validation and MUST NOT allow environment variables of the loader
- **FR:trust.prompts** (P2): The install page MUST list each prompt of the OS the owner can see and why: the first-open check, access to a repo folder in Documents, Desktop, or Downloads, notifications, and on Windows the SmartScreen check
  - **FR:trust.prompts.none** (P1): Reactor MUST NOT cause a prompt for Accessibility, Full Disk Access, Automation, Local Network, screen recording, camera, or microphone
  - **FR:trust.prompts.admin** (P1): Reactor MUST NOT ask for administrator rights to install, update, or run
    > - @req FR:reactor/setup/install.terminal.admin

### FR:keep: Keep my data across updates

Project Maintainer needs an update to keep every setting and every piece of state so that they never set up Reactor twice.

- **FR:keep.version** (P1): Host MUST keep one schema number for the whole settings folder in `~/.xe/reactor/version.json` (`FR:$schema`)
  - **FR:keep.version.damaged** (P1): Host MUST keep a copy of a version file that it cannot read, and tell the owner, before it writes a new one
- **FR:keep.migrate** (P1): At start, before any store is read, Host MUST run each migration from the kept schema number to its own, in order, and each migration MUST be safe to run twice
  - **FR:keep.migrate.backup** (P1): Before the first migration, Host MUST copy every state file, with no cache, log, or work tree, to `~/.xe/reactor/backups/{schema}-{time}/` and MUST keep the last 3 copies
  - **FR:keep.migrate.fail** (P0): When a migration fails, Host MUST restore the copy, start no run, and show one line with `Open log` and `Quit`
- **FR:keep.newer** (P0): When the kept schema number is above its own, Host MUST write nothing to the settings folder and MUST show `This data is from a newer Reactor. Get the latest Reactor to open it.` with `Get the latest Reactor` and `Quit`
- **FR:keep.previous** (P1): A release MUST read the settings folder of the previous `stable` release with no loss
- **FR:keep.cache** (P2): Host MUST drop a cache file of an older schema and MUST NOT migrate it
- **FR:keep.corrupt** (P1): When a state file does not parse, Host MUST rename it to `{name}.corrupt-{time}`, log it, start with an empty one, and raise one notice
- **FR:keep.back** (P1): A faulty release MUST be withdrawn from the feed and replaced by a release with a higher version, and MUST NOT be replaced by a lower one
  - **FR:keep.back.hand** (P2): The install page MUST say how to go back by hand: install the older release, then restore the backup copy of its schema number
- **FR:keep.remove** (P2): An uninstall MUST leave `~/.xe/reactor`, and the install page MUST say how to remove it

### FR:stage: Roll out in three stages

Project Maintainer needs each wider audience to get a build only after the narrower one proved it so that a fault reaches the fewest people.

- **FR:stage.order** (P1): A release line MUST pass the stages `owner`, `testers`, and `public` in that order
  - **FR:stage.order.gate** (P0): A stage MUST NOT open while one item of its go/no-go list is open
- **FR:stage.owner** (P1): The `owner` stage MUST be one owner on macOS on the `beta` channel, and passes after 5 working days with no lost state, no wrong write to GitHub, and 2 updates installed from the feed
- **FR:stage.testers** (P1): The `testers` stage MUST be 3 to 5 invited people on the `beta` channel, and passes after 10 working days when each finished Setup with no help and no blocker is open
- **FR:stage.public** (P1): The `public` stage MUST be the first `stable` version, 1.0.0, for macOS and Windows, with the install page and the release notes
- **FR:stage.stop** (P0): A lost state file, a merge the owner did not allow, or a secret in a log or a run MUST withdraw the release from the feed on the same day
- **FR:stage.list** (P1): Each release MUST record the release checklist with the name of the person who checked each line

## Non-Functional Requirements

- **NFR:repeat** (P1): Two release builds of one commit on two computers MUST ship the same files in the app archive, apart from signatures and time stamps
- **NFR:fast** (P2): The release script MUST end in under 20 minutes on the release computer, notarization included
- **NFR:small** (P3): The macOS disk image SHOULD be under 200 MB
- **NFR:test** (P1): A test of the release script MUST run no signing, no notarization, no upload, and no network

## Data Model

### FR:$schema: Kept schema version

- `schema` (number) — The schema number of the settings folder
- `app` (string) — The Reactor version that wrote it
- `at` (string) — The time of the last migration

### FR:$release: Release record

- `version` (string) — The Reactor version
- `channel` (string) — `stable` or `beta`
- `commit` (string) — The source commit, tagged `reactor-v{version}`
- `lock` (string) — The hash of the lock file
- `genesis` (string) — The Genesis commit of the archives
- `tools` (object) — The Node, pnpm, and Electron versions
- `catalyst` (object) — `floor` and `tested` (the newest version the smoke test ran)
- `files` (object[]) — `name`, `sha256`, and `platform` of each file

## Architecture Constraints

- The release adds no second builder and no second updater: it uses the builder rules and the update rules of the app
- The host keeps no import of the desktop shell, so the same host can later run in a container and serve the page to a browser
- The feed address is the one choice a shipped build cannot change, so it is set once

## External Dependencies

- GitHub Releases, Apple Developer ID and the Apple notary service, a Windows code-signing service
- electron-builder, electron-updater, pnpm, a CycloneDX tool
- The npm registry (`@xerilium/catalyst`), Claude Code, winget
