# Plan: Reactor Release

Spec: `.xe/features/reactor/release/spec.md`. This plan holds the decisions, the packaged-app risks, the go/no-go lists, the tasks, and the release checklist. It changes no code.

Owner roles: **Owner** (Michael), **Eng** (`catalyst:engineer`), **Arch** (`catalyst:architect`), **PM** (`catalyst:product-manager`), **CD** (`catalyst:creative-director`), **CS** (`catalyst:content-strategist`).

## Answer to the owner question

- Reactor installs like any desktop app: a signed disk image on macOS, a signed installer on Windows, then updates in the app.
- Installing Reactor installs nothing else: no tool, no Catalyst, no change to any repo.
- Catalyst enters a repo only when the owner clicks the install for that repo in Setup step 3 or in Settings. It arrives as a pull request the owner merges.
- Reactor works in a repo without Catalyst in a reduced mode (see Decision 2).

## Decisions

Each decision names the cheapest default that can be reversed and what was rejected.

### 1. Distribution

- **Feed**: GitHub Releases of a new public, release-only repo `Xerilium/reactor`. Tag `v{version}` there; source tag `reactor-v{version}` in the Catalyst repo.
  - **Why**: The updater reads the latest release of one repo. The Catalyst repo's latest release is a CLI release, which is why `RELEASE_FEED` is `false` today (`apps/reactor/electron/update.ts`). A release-only repo costs nothing to run and gives a clean latest release, pre-releases for beta, and download counts.
  - **Not reversible after the first tester build**: the feed address is baked into each shipped app. So it is set once, before stage 2. Stage 1 (owner only) can still change it.
  - **Rejected**: releases in `Xerilium/catalyst` (mixed with CLI releases); a generic feed on a fixed tag with replaced files (mutable release files, no history); a separate source repo (splits `packages/queue` and `packages/ui` from the code that uses them for no gain).
- **macOS (primary)**: Apple silicon only. Disk image for the first install, zip for updates. Developer ID signed, notarized, stapled. Minimum macOS 14.
  - **Why Apple silicon only**: one arch halves the build, the native prebuilds, and the test matrix. Reverse by adding one `x64` target.
  - **Why macOS 14**: it is a policy floor: the oldest system the team can test. The Electron floor is lower. Reverse by one config value (`minimumSystemVersion`). Verify the Electron 38 floor in T1.6.
- **Windows (second)**: x64 NSIS installer, per user, no administrator rights, signed. Minimum Windows 10 22H2. winget package `Xerilium.Reactor` from the public stage.
  - **Signing**: Azure Trusted Signing first (lowest cost, no hardware token, builds SmartScreen trust). Fall back to an OV certificate in a `.pfx`, which the builder rules already expect (`WIN_CSC_LINK`). Eligibility of Xerilium LLC for Trusted Signing is not verified: T4.1.
  - **Rejected**: Squirrel.Windows (the builder treats it as legacy; NSIS is what `electron-updater` supports best); a per-machine MSI (needs administrator rights); the Microsoft Store (review delay, sandbox rules that block spawning `git` and `gh`).
- **Updater**: `electron-updater` (already a dependency). Ask before download, ask before restart, never silent, never a lower version. Checksum and same-publisher signature are checked before install.
  - **Change to the MVP cut proposal**: the proposal put auto-install of updates out. Keep the ask-first updater in. Without it, each fix in stages 1 and 2 is a manual reinstall, and the first shipped updater is the only way to deliver every later fix. Silent install stays out.
- **Versions and channels**: Reactor has its own SemVer, independent of the Catalyst CLI. `stable` = no pre-release part. `beta` = `-beta.{n}`, a GitHub pre-release. Stages 1 and 2 ship `0.x.0-beta.n`. Public is `1.0.0`.
- **Later, not in this release**: Linux packages, Intel macOS, Windows arm64, a Homebrew cask, the Mac App Store, and cloud. Cloud means the same host in a container that serves the page to a browser. The only thing this release does for it is keep the host free of desktop-shell imports (true today).

### 2. Relationship to Catalyst

- **Where it ships from**: the `Xerilium/catalyst` monorepo, as the private workspace app `apps/reactor`. Not an npm package. Not a part of `@xerilium/catalyst`. Installing the Catalyst CLI never installs Reactor, and the reverse.
  - **Why**: Reactor imports `packages/queue` and `packages/ui` as raw TypeScript. One repo keeps one review, one spec tree, and one version of each. Reverse later by moving `apps/reactor` and its two packages out; the feed repo does not change.
- **Does installing Reactor install Catalyst in a repo?** No. The expected answer holds after review. Evidence: the install is `POST /api/catalyst/install`, one repo per click, and it opens a pull request (`FR:reactor/app/host.install`, `FR:reactor/setup/install.catalyst`).
- **Reduced mode (a repo with no Catalyst, or Catalyst below 0.4.0)**:

  | Works | Off |
  | --- | --- |
  | Board, groups, counts, filters | `catalyst pr` and the status update |
  | PR pane, Focus, chat | Any merge by Reactor (the owner merges on GitHub) |
  | Every action by hand: done, review, approve, request changes, snooze, pin, labels | `/catalyst:pr-review`, `/catalyst:pr-sweep`, and every other `/catalyst:` command |
  | AI review, update, and sweep with the owner's repo commands, else the bundled guidance | Label sync and every Catalyst playbook |
  | The offer to install or upgrade Catalyst | |

  - **Why no merge**: the only merge path is `npx catalyst pr` (`FR:reactor/sweep-driver/merge`). A second merge path for plain repos would need its own gates. Not in this release.
- **How Reactor depends on `npx catalyst pr`**: The package carries the Catalyst of its commit (`FR:alone.shipped`), for repos with none of their own and PRs whose copy never runs. Else it runs `npx catalyst pr {n}` in a worktree of the repo after that repo's own install, so the version is the one the repo pins.
- **Version range**: floor **0.4.0** (`catalyst pr` needs 0.4; `safety.ts` already says so). **0.4.2** is advised (large-PR buffer fix). No hard ceiling: a newer major raises a notice and keeps running.
  - **Why no ceiling**: the merge gates live in Catalyst, not in Reactor. A block would stop work on every Catalyst major release until Reactor ships. Reverse by turning the notice into a block in one place.
- **Self-check**: one constant for the floor. Before each Catalyst step the host reads the version of the installed package in the run folder and skips below the floor with a History entry. Each release runs `catalyst pr` in the smoke test against the floor and against npm `latest`.
- **Claude Code skew**: the Agent SDK in the app talks to the `claude` on the computer. Setup compares its version with the oldest tested one and says `Update Claude Code`.

### 3. Genesis

- **Decision**: vendor built archives. `pnpm pack` each Genesis package (`core`, `ui`, `tsconfig`) at one recorded commit into `vendor/genesis/*.tgz`, with `vendor/genesis/SOURCE.json` (commit and SHA-512). Point the three names at the archives with `pnpm.overrides`. Commit `pnpm-lock.yaml` (it is gitignored today, `.gitignore:37`).
- **`.pnpmfile.cjs`**: links a checkout only while `GENESIS_DIR` is set. Remove the default path `~/dev/genesis.worktrees/release`. A release build fails while `GENESIS_DIR` is set.
- **Why**: `@xerilium/genesis-core` is not on the npm registry today (checked: 404). Archives work offline, on a clean Windows computer, and in CI with no access to the Genesis repo. The lock file pins their hashes. Genesis is bundled by vite and esbuild, so it never ships as a runtime dependency.
- **Reverse**: when Genesis publishes, delete the overrides and the folder (`FR:build.genesis.registry`).
- **Rejected**: wait for the npm publish (blocks the release on another product); a git dependency by SHA (needs repo access and a build at install); GitHub Packages (needs a token at install).
- **Also fix**: `vitest.config.ts` matches the folder name `genesis.worktrees`, and the comment of `vite.config.ts` assumes a link. Both go.

### 4. Build and release pipeline

- **One script, local first**: `pnpm release` in `apps/reactor` is the pipeline. The release computer runs it now. CI calls the same script when the runner is back and adds no step. So the CI outage blocks nothing on macOS.
- **Steps**: clean tree and tag check, frozen install, type check and tests, license check, SBOM, package, sign, notarize, verify (`codesign --verify --deep --strict`, `spctl -a -t exec`, `stapler validate`), smoke test, checksums, upload to a **draft** release. A person publishes.
- **Signing material**:
  - Local macOS: the Developer ID certificate in the login keychain and a `notarytool` keychain profile. No `.p12` file, no password in a file or the shell history.
  - `assertSigning` today demands `CSC_LINK` and an Apple ID password. Change it to accept the keychain identity and the keychain profile locally.
  - CI: secrets of one GitHub environment with a required approval. Same names as `apps/reactor/docs/release.md`.
- **Windows with CI down**: no cross-build. Windows ships when a Windows host runs the script: a Windows VM of the owner, or CI. Stage 1 does not need it.
- **Repeatable build**: committed lock file, frozen install, pinned Node and pnpm (`packageManager`), exact Electron version, vendored Genesis. Signed files are not bit-identical; the target is the same files in the archive (`NFR:repeat`).
- **License and SBOM**: `pnpm licenses list --json` against an allow list (MIT, Apache-2.0, BSD, ISC, 0BSD, CC0, BlueOak). Named exceptions are reviewed by hand. CycloneDX JSON attached to each release.
  - **Known exception to clear**: `@anthropic-ai/claude-agent-sdk` is under Anthropic's commercial terms, not an open-source license. See G3.4.

#### Packaged-app risks

| # | Risk | State | Check or fix |
| --- | --- | --- | --- |
| R1 | The Agent SDK is not in the package. esbuild marks it external, the builder excludes `node_modules`, and only `node-pty` is copied to `dist/node_modules`. | **Confirmed** by reading `build-electron.mjs`, `release.ts`, and `dist/node_modules` | Copy the SDK like `node-pty`; `FR:proof.smoke.sdk` |
| R2 | The SDK starts a program from its own folder. A program cannot run from inside the app archive. | Untested | Unpack the SDK; pass the path of the owner's `claude` (`pathToClaudeCodeExecutable`); never run a program from the archive |
| R3 | The `runAsNode` fuse is off, so the app binary cannot act as Node. Any code that starts a script with `process.execPath` fails. | Untested | Search for `execPath` uses; start `node` from the PATH; smoke test |
| R4 | `node-pty`: the prebuild of the arch, the `spawn-helper` mode, and the signature of each unpacked binary. Notarization refuses an unsigned helper. | Mode handled; signing untested | Verify step lists each Mach-O file and its signature; `FR:proof.smoke.pty` |
| R5 | PATH of an app started from the Dock or the Start menu. The login-shell read can hang or miss shims (nvm, fnm, volta, asdf, fish). | Resolver exists (`host/path.ts`); packaged run untested | `FR:proof.smoke.path` with a launcher PATH; timeout on the shell read |
| R6 | The dev build and the installed app share `~/.xe/reactor` and the host lock. | Confirmed by reading `userdir.ts` | `FR:proof.apart` |
| R7 | State is in `~/.xe/reactor`; the window state and the pane session are in the Electron user-data folder. Two places to back up and to remove. | By design | Document both on the install page; `FR:keep.remove` |
| R8 | First run on a clean computer: no `git` (Xcode tools prompt), no Homebrew, no `winget`. | Setup covers it; never run on a clean account | `FR:proof.clean` each stage |
| R9 | The app runs from the disk image (translocated, read-only). The update fails. | Untested | `FR:get.mac.place` |
| R10 | Windows: paths over 260 characters in worktrees with `node_modules`; Defender scans slow the installs. | Untested | Set `core.longpaths` in the worktree clone; note in the Windows test plan |
| R11 | The terminal fallback opens the Terminal app. An AppleScript path would cause an Automation prompt and need an entitlement. | Not verified | Open a `.command` file with `open`; `FR:trust.prompts.none` |
| R12 | The entitlements file has `allow-unsigned-executable-memory` and two sandbox keys that do nothing without the sandbox. | Confirmed by reading `entitlements.mac.plist` | Reduce to `allow-jit`; add back only with a failing smoke test (`FR:trust.runtime.add`) |
| R13 | The keychain item of the cookie encryption changes owner when a dev-signed build and a release build share the app id. A prompt shows. | Untested | The dev build uses its own app id and state folder (R6) |

### 5. Security and privacy

- **Credentials**: Reactor keeps no password, token, or key. `gh` and Claude Code keep their own. The honest exception is the GitHub session cookie of the PR pane, encrypted by the OS keystore, removed by `Sign out`. The install page says so.
- **Telemetry**: none, and no switch to turn it on. No crash upload. The owner sends a bug report by hand through the existing anonymize path.
  - **Cost**: stage results come from the checklist and from people, not from numbers. Accepted for stages of 1 and of 3 to 5 people.
- **Network calls of Reactor itself**: `api.github.com` and `github.com` (board, actions, update feed), `registry.npmjs.org` (the `latest` Catalyst version). Claude traffic is Claude Code's own. An install the owner clicks reaches its official source.
- **OS prompts the owner can see**: Gatekeeper first open; Files and Folders when a repo or a worktree is in Documents, Desktop, or Downloads; notifications; on Windows, SmartScreen until the certificate has trust, and UAC only from a tool installer the owner started.
- **Prompts Reactor must never cause**: Accessibility, Full Disk Access, Automation, Local Network, screen recording, camera, microphone, Windows Firewall (the host listens on loopback only).
- **Hardened runtime**: on, with `allow-jit` only. Never `disable-library-validation` or `allow-dyld-environment-variables`.
- **The real exposure is the agent run, not the installer.** See G2.1 and G2.2: a run has the owner's credentials and reads untrusted PR text. No signed installer fixes that.

### 6. Migration and upgrades

- **One schema number** for the whole folder in `~/.xe/reactor/version.json`, not one per file. Today each store has its own version habit and none is checked on read (architect review S10).
- **At start**: read the number; back up the state files; run the migrations in order; write the new number. Caches are dropped, not migrated.
- **Newer data than the app**: write nothing; offer the latest Reactor or Quit. This is what makes a manual downgrade safe.
- **Rollback is roll forward**: withdraw the faulty release from the feed and publish a higher patch. The updater never goes down. By hand: install the older release and restore the backup of its schema number.
- **Promise**: each release reads the data of the previous stable release.
- **Cheapest default**: schema 1 is "what the first tester build writes". No migration code is needed until the first change; only the version file, the backup, and the newer-data guard ship in stage 2.

### 7. Rollout

| Stage | Who | Build | Passes when |
| --- | --- | --- | --- |
| 1 `owner` | Michael, macOS | `0.1.0-beta.n`, signed and notarized, local script | 5 working days of daily use; no lost state; no wrong write to GitHub; 2 updates installed from the feed; clean-account first run passes |
| 2 `testers` | 3 to 5 invited people; macOS, Windows when a Windows build exists | `0.2.0-beta.n` | 10 working days; each finished Setup with no help; no open blocker; one N-1 to N update per person |
| 3 `public` | Anyone | `1.0.0` stable, macOS and Windows, winget | Install page and notes live; G3 list closed |

Stop rule for every stage: lost state, a merge the owner did not allow, or a secret in a log or a run withdraws the release the same day.

## Go/no-go lists

Sources: `architect-review.md`, `engineer-review.md`, `mvp-cut-proposal.md`, `research-structural-patterns.md`, and a read of the build files. Each item must be closed before its stage opens.

### G1: before stage 1 (owner)

| # | Item | Source | Owner |
| --- | --- | --- | --- |
| G1.1 | Genesis vendored, lock file committed, clean-clone install works | Arch S8 | Eng |
| G1.2 | Agent SDK in the package and runs the owner's `claude` (R1, R2, R3) | Build read | Eng |
| G1.3 | Local release script signs, notarizes, verifies, and smoke-tests | This plan | Eng |
| G1.4 | Feed repo exists; `RELEASE_FEED` on; update N-1 to N proven once | Arch G, `update.ts` | Eng, Owner |
| G1.5 | Dev build and installed app use separate state folders (R6) | Build read | Eng |
| G1.6 | Developer ID certificate and notary profile on the release computer | This plan | Owner |
| G1.7 | Stage 1 runs only on the owner's own repos; adopted and bot PRs get no worktree run and no install until G2.1 and G2.2 close | Arch B1, B2 | Eng |

### G2: before stage 2 (testers)

| # | Item | Source | Owner |
| --- | --- | --- | --- |
| G2.1 | Token never reaches a PR-branch install: `--ignore-scripts`, fixed env names, owner-authored PRs only | Arch B2 | Eng |
| G2.2 | Runs on PRs not authored by the owner: no permission bypass, a scoped token with an empty `gh` config folder, the Claude Code sandbox settings on, default branch read not guessed | Arch B1 | Arch (design), Eng |
| G2.3 | The doctor proposes and the owner approves; no automatic, permanent privilege gain | Arch S7 | Arch, Eng |
| G2.4 | Host lock cannot be stolen; a recycled pid does not block the host | Eng 1, Arch S10 | Eng |
| G2.5 | Bot logins from GraphQL carry no `[bot]` suffix: verify with one live read, then fix | Eng B1 | Eng |
| G2.6 | Schema version file, backup, newer-data guard, and the corrupt-file rename | Arch S10 | Eng |
| G2.7 | Manual refresh and one-PR reads respect the quota hold | Arch S1 to S4 | Eng |
| G2.8 | The four skipped pane security tests run, DevTools off in a packaged build included | Eng 11 | Eng |
| G2.9 | Feed address final (it cannot change after this stage) | Decision 1 | Owner |
| G2.10 | MVP cut decided, so testers are not shown surfaces that are out (cloud runs, Monitoring view) | `mvp-cut-proposal.md` | PM, Owner |
| G2.11 | Install page: what Reactor keeps and sends, the OS prompts, how to remove it | Decision 5 | CS |

### G3: before stage 3 (public)

| # | Item | Source | Owner |
| --- | --- | --- | --- |
| G3.1 | Windows build signed, smoke-tested on a clean Windows VM, worktree size read fixed | Eng 6, Arch S9 | Eng |
| G3.2 | A hung local run raises a notice and frees its slot | Arch S5 | Eng |
| G3.3 | Worktree sweep cannot remove the folder of a live adopted run | Arch S9 | Eng |
| G3.4 | Anthropic terms cleared for a public app built on the Agent SDK that uses the owner's Claude sign-in, and for shipping the SDK files | License check | Owner |
| G3.5 | CI runs the release script on macOS and Windows with environment secrets | This plan | Eng |
| G3.6 | Board resolved once in the host, and every count is the length of its list (fixes 1 and 2 of the structural research) | `research-structural-patterns.md` | Arch, Eng |
| G3.7 | winget manifest accepted | Decision 1 | Eng |

Not a gate: the host in a utility process (Arch S11), the typed cause registry and the snapshot (structural fixes 3 to 8), retry state on disk (Arch S6). They are quality work after 1.0, unless stage 2 reports them.

## Tasks

Order is top to bottom. `[P]` can run in parallel with its neighbors.

### T1: Unblock the build (G1)

- [ ] T1.1 Eng: Pack Genesis `core`, `ui`, `tsconfig` to `vendor/genesis/`; write `SOURCE.json`; add `pnpm.overrides`
- [ ] T1.2 Eng: `.pnpmfile.cjs` links only while `GENESIS_DIR` is set; remove the default path; remove the folder-name match in `vitest.config.ts`
- [ ] T1.3 Eng: Remove `/pnpm-lock.yaml` from `.gitignore`; commit the lock file; prove a clean-clone frozen install
- [ ] T1.4 Eng: Pin Node and pnpm (`packageManager`, `.nvmrc`) and the exact Electron version
- [ ] T1.5 [P] Eng: Copy the Agent SDK to `dist/node_modules`, unpack it, pass the path of the owner's `claude`; search for `process.execPath` uses
- [ ] T1.6 [P] Arch: Verify the Electron 38 minimum macOS and Windows versions against the Electron docs; correct `FR:get.mac.min` if 14 is below the floor
- [ ] T1.7 [P] Eng: Dev build keeps state in `~/.xe/reactor-dev` and uses its own app id

### T2: Release script and smoke test (G1)

- [ ] T2.1 Eng: `scripts/release.ts` with the steps of Decision 4 and `--dry`
- [ ] T2.2 Eng: `assertSigning` accepts the keychain identity and the `notarytool` profile locally
- [ ] T2.3 Eng: Smoke test of the packaged app (`FR:proof.smoke.*`), with an empty home and a launcher PATH
- [ ] T2.4 [P] Eng: License check with the allow list and the named exceptions; CycloneDX output
- [ ] T2.5 [P] Eng: Reduce `entitlements.mac.plist` to `allow-jit`; run the smoke test; add back only what fails
- [ ] T2.6 [P] Eng: Tests for the script that run no signing, upload, or network (`NFR:test`)
- [ ] T2.7 CS: Rewrite `apps/reactor/docs/release.md` to the script and the checklist

### T3: Feed and updater (G1)

- [ ] T3.1 Owner: Create the public repo `Xerilium/reactor` (releases only); enroll the Developer ID certificate; store the notary profile
- [ ] T3.2 Eng: Point `publish` at the feed repo with tag `v{version}`; set `RELEASE_FEED` on; add the daily check
- [ ] T3.3 Eng: Channels: a build follows its own channel; the Settings choice; never a lower version
- [ ] T3.4 Eng: `Move to Applications` when the app runs from a disk image
- [ ] T3.5 Eng: About shows the Reactor version, the channel, and the Catalyst floor
- [ ] T3.6 Owner: Publish `0.1.0-beta.1`, then `beta.2`; install the update from the feed. **Stage 1 opens.**

### T4: Harden for testers (G2)

- [ ] T4.1 [P] Owner: Check Azure Trusted Signing eligibility; else buy an OV certificate
- [ ] T4.2 Eng: G2.1 token and install scripts
- [ ] T4.3 Arch then Eng: G2.2 run isolation design, recorded in `sweep-driver/design-decisions.md`, then built
- [ ] T4.4 Arch then Eng: G2.3 doctor consent
- [ ] T4.5 [P] Eng: G2.4 host lock; G2.5 bot logins; G2.7 quota hold; G2.8 pane tests
- [ ] T4.6 Eng: `version.json`, backup, newer-data guard, corrupt-file rename, one `readJson` helper for every store
- [ ] T4.7 Eng: Catalyst floor constant, the version read before each Catalyst step, the Claude Code version check
- [ ] T4.8 Eng: `reduced` mode line and action in Settings (after CD and CS give the design and the words)
- [ ] T4.9 [P] PM: Decide the MVP cut; retag priorities
- [ ] T4.10 [P] CS: Install page and release notes template
- [ ] T4.11 Owner: Clean-account first run; invite 3 to 5 testers. **Stage 2 opens.**

### T5: Public (G3)

- [ ] T5.1 Eng: Windows build on a Windows host; clean-VM smoke test; long paths; worktree size
- [ ] T5.2 Eng: CI job that calls `pnpm release` on macOS and Windows with an approval-gated environment
- [ ] T5.3 [P] Eng: G3.2 hung run notice; G3.3 worktree sweep
- [ ] T5.4 [P] Arch then Eng: G3.6 board resolved once; counts from lists
- [ ] T5.5 [P] Owner: G3.4 Anthropic terms
- [ ] T5.6 Eng: winget manifest
- [ ] T5.7 Owner: Publish `1.0.0`. **Stage 3 opens.**

## Release checklist (every release)

| # | Line | Owner |
| --- | --- | --- |
| 1 | Go/no-go list of the stage is closed | Owner |
| 2 | Version bumped; notes written; commit tagged `reactor-v{version}` | Eng |
| 3 | `pnpm release` ended with every step green, on each platform of the release | Eng |
| 4 | Signature, notarization ticket, and Gatekeeper verdict checked by the script | Eng |
| 5 | Smoke test green against Catalyst 0.4.0 and npm `latest` | Eng |
| 6 | License check green; SBOM and checksums attached | Eng |
| 7 | No new entitlement, network host, or OS prompt since the last release; else recorded and approved | Arch |
| 8 | Schema number unchanged, or a migration with a test and a backup exists | Arch |
| 9 | Clean-account first run done (first release of each stage) | Owner |
| 10 | Update from the previous release through the feed done | Owner |
| 11 | Notes list what changed, the Catalyst floor, and each network host | CS |
| 12 | Draft release published by a person; the previous release kept | Owner |
| 13 | Scope of the release matches the accepted cut | PM |

## Spec follow-ups in other features

These FRs conflict with a decision above. This plan commits only the release folder, so each is a handoff.

- `reactor/app` `FR:install.update.check`: reads the latest release of the Catalyst repository. It must read the Reactor feed. PM.
- `reactor/app` `FR:arch.link*` and `.xe/architecture.md` (Workspace paragraph): describe the `GENESIS_DIR` link as the install path. Change to the vendored archives with the link as a dev override. Arch.
- `reactor/app` `FR:host.version` and `FR:native.about.content`: About shows the Catalyst version of the repo root. Change to the Reactor version (`FR:get.version.about`). PM.
- `reactor/app` `FR:install.@installer.linux` (P2): Linux is out of this release. Lower the priority. PM.
- `reactor/sweep-driver`: record the G2.2 and G2.3 designs in its `design-decisions.md`. Arch.
- Move the Decisions section of this plan to `release/design-decisions.md` when the plan is accepted. Arch.
