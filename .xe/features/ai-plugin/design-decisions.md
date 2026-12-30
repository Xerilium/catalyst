# Design Decisions: ai-plugin

## Plugin and CLI ship as one npm package

**Decision**: `@xerilium/catalyst` is the only npm package. It carries the CLI, the Claude Code plugin (`.claude-plugin/`, `skills/`), and the portable Agent Plugins payload (`agent-plugin/`). The CLI launchers live in `launchers/`, so the package has no top-level `bin/` directory. The marketplace entry sources `@xerilium/catalyst`.

**Date**: 2026-10-22 (reverses the 2026-10-20 split into `@xerilium/catalyst-plugin`)

**Why**: One package means one publish, one version, one artifact to verify, and no first-publish step for a second package name (trusted publishing cannot create a package that does not exist yet, which blocked the 0.3 release). The constraint behind the split was the top-level `bin/` directory, which claude.ai, Cowork, and organization sync reject; the rejection is about the directory, not the `package.json` `bin` field, so moving the launchers satisfies it without a second package. Nothing generated is committed to this repository: the build adds the plugin to `dist/` and the release publishes from it. The marketplace repository is different; see "ai-plugins holds the portable payload".

**Accepted cost**: Claude Code copies the whole package into the plugin cache to deliver the skills, roughly 1.2 MB of CLI, playbooks, and engine per install and update. The package's runtime `dependencies` are not installed into the cache: Claude Code installs a plugin's dependencies only when a lockfile sits beside `package.json`, and npm strips `package-lock.json` from published packages (see Evidence). That behavior is from the docs and has not been confirmed with a live marketplace install. The first decision weighed that heavier than a second package; it was reversed because the release complexity and the manual first publish cost more. The declared minimum version still turns skew between the skills and a project's pinned CLI into a loud failure.

**Rejected**:

- **Two packages** (`@xerilium/catalyst-plugin` plus the CLI) — the 2026-10-20 decision. Two names to publish and verify, and a manual first publish.
- **A git source on this repository** — a second distribution channel for one artifact, and it needs generated plugin files committed or a pinned release branch.
- **`archive` source on a release-asset zip** — needs a `sha256` recomputed and committed to the marketplace repository on every release, and Claude Code v2.1.224 or later.

**Known risk**: with an npm source, a release that does not publish leaves every plugin user on the previous version. The release workflow publishes the package and then verifies it is on npm at the released version, failing the run if not.

**Evidence**:

- [Marketplace reference](https://code.claude.com/docs/en/plugins/marketplace-reference#npm-plugin-source) — `npm` source takes `package`, `version`, `registry`; fetched with the user's npm client, install scripts never run
- [Manifest reference](https://code.claude.com/docs/en/plugins/manifest-reference#standard-layout) — "Executables | `bin/` | … claude.ai and Cowork don't install a plugin that has this directory"
- [Host a marketplace](https://code.claude.com/docs/en/plugins/host-marketplace#distribute-through-organization-settings) — `Plugin contains a top-level bin/ directory`; keep executables in another directory such as `scripts/`
- [Plugin loading](https://code.claude.com/docs/en/plugins/loading#node-js-package-dependencies) — a plugin's dependencies install only when a supported lockfile sits beside its `package.json`, and npm strips `package-lock.json` from published packages, so a dependency-free plugin package needs no lockfile

## Minimum CLI version lives in the plugin manifest

**Decision**: The build writes `metadata.minCatalystVersion` into `plugin/.claude-plugin/plugin.json`, set to the plugin's own `major.minor.0`. The bootstrap reads it from the manifest beside itself and fails with the project's package manager's upgrade command when the installed package is older.

**Date**: 2026-10-19

**Why**: The version and its minimum are emitted by one generator from one `package.json` field, into one file, so they cannot drift from the release — and the plugin package's own `package.json` version comes from the same place, so the published tarball and the manifest inside it always agree. Zeroing the patch keeps CLI patch releases compatible while guaranteeing a skill never runs against a CLI that predates it. Comparing only `major.minor.patch` lets a local `0.3.0-dev` build satisfy a `0.3.0` minimum, which keeps this repository's own dogfooding working.

**Rejected**:

- A separate file in the payload (`min-version.json`) — one more generated file to keep in step for no gain; the manifest already travels with the version
- Declaring it in the marketplace entry — lives in another repository, so it drifts the moment a release skips the cross-repository update
- A semver range on the package dependency — the project's lockfile, not the plugin, decides the installed version; the plugin can only check and complain

**Evidence**:

- [Manifest reference](https://code.claude.com/docs/en/plugins/manifest-reference#metadata) — `metadata` is a free-form object Claude Code does not read; validators before v2.1.222 warn about it

## Two plugin roots in one package

**Decision**: Generate a Claude Code plugin at the npm package root (skills `skills/{name}/`) and a separate Agent Plugins 1.0.0 package at `agent-plugin/` (skills `skills/catalyst-{name}/`), both from the same templates.

**Date**: 2026-09-24

**Why**: Claude Code namespaces plugin skills as `/{plugin}:{skill}` and always scans `skills/`, so bare names keep today's `/catalyst:create`. Agent Plugins clients don't namespace skills, so bare names like `init` or `run` would collide with built-in commands; they need a `catalyst-` prefix. The Agent Skills spec requires `name` to equal the directory name, so one folder can't serve both naming schemes.

**Rejected**:

- Single folder with both manifests — Claude would expose `/catalyst:catalyst-create`, or portable clients would expose bare `/init`
- Claude-only plugin — excludes Cursor, VS Code/Copilot, Codex, Kiro, Antigravity

**Evidence**:

- [Claude Code plugins reference](https://code.claude.com/docs/en/plugins-reference) — `skills` custom paths add to, never replace, the default `skills/` scan
- [Agent Plugins 1.0.0 specification](https://agent-plugins.org/specification) — fixed `skills/` location, `name` must match directory

## Thin skills over a repo-pinned package

**Decision**: Skills only point at playbooks in the project's `node_modules/@xerilium/catalyst/`; the plugin never bundles playbooks or the engine.

**Date**: 2026-09-24

**Why**: Specs, traceability, and playbooks are tied to a Catalyst version, and that version belongs to the repository (lockfile) so every teammate runs the same behavior. Plugins install per user. Keeping behavior in the package also leaves the existing `node_modules/...` playbook paths valid and keeps the plugin nearly static between releases.

**Rejected**:

- Bundle the CLI and playbooks in the plugin — per-user versions drift across a team; requires rewriting 116 hard-coded playbook paths; bundle-size and relative-path-resolution risks
- MCP server for the engine — tool schemas cost context every session; shell calls cost only their output

## Bootstrap runs from the skill, not a session hook

**Decision**: One zero-dependency bootstrap module runs from the first line of each package-dependent skill. The plugin ships no hooks.

**Date**: 2026-10-19 (supersedes the 2026-09-24 SessionStart decision)

**Why**: The hook installed an npm package into whatever repository the user opened, before they asked for anything, and could hold session startup for up to its 300-second timeout. Every skill already carries the same check, so the hook bought nothing a skill invocation does not already do, at the cost of an unprompted install and a startup stall. Running the check from the skill also makes it the one place the minimum-version contract is enforced, which is why the Claude form runs unconditionally rather than only when the package is missing.

**Rejected**:

- Keep the hook with a shorter timeout — the objection is the unprompted install and the startup cost existing at all, not its duration
- A `/bootstrap` skill the user runs first — the per-skill check already does this without the user having to know

**Evidence**:

- [Hooks reference](https://code.claude.com/docs/en/hooks#hook-events) — `SessionStart` runs before the first prompt, so its cost is unconditional

## Portable fallback uses a package binary

**Decision**: Portable skills run `npx -y -p @xerilium/catalyst catalyst-bootstrap`; Claude skills run the bundled script through `${CLAUDE_PLUGIN_ROOT}`.

**Date**: 2026-09-24

**Why**: The fallback runs exactly when the package is missing from the project, so it can't depend on `node_modules/@xerilium/catalyst`. A dedicated binary locates its own code via `__dirname` and works from the npx cache.

**Rejected**:

- `catalyst bootstrap` YAML CLI command — dynamic commands resolve `catalyst://` to the project's `node_modules`, which is absent in this case
- Agent-written install commands — package-manager detection in prose isn't deterministic

## Marketplace entry lives in the public repository, generated from package.json

**Decision**: The shared `.claude-plugin/marketplace.json` in the public `xerilium/ai-plugins` repository holds an entry for plugin `catalyst` with an `npm` source pointing at `@xerilium/catalyst` (see the first decision on this page). The release workflow generates the entry from `package.json` and upserts it by name; this repository holds no copy. The entry declares no `version`.

**Date**: 2026-10-20 (package changed; location unchanged from 2026-09-24)

**Why**: Generating the entry keeps its metadata in step with `package.json` without hand editing. Leaving `version` off the entry makes `plugin.json` the only place a version is declared: setting both makes Claude Code silently prefer the manifest while `claude plugin validate` reports the mismatch.

**Rejected**:

- Sourcing the CLI package — see the first decision on this page
- Declaring `version` on the entry as well — guaranteed drift and a validator warning, for no benefit

**Evidence**:

- [Host a marketplace](https://code.claude.com/docs/en/plugins/host-marketplace#release-a-new-version) — "Don't set `version` in both `plugin.json` and the marketplace entry"

## Self-host through a project skills-directory plugin

**Decision**: Local builds copy the built plugin from `dist/` to `.claude/skills/catalyst/` (the folder ignores itself with a `.gitignore` containing `*`, so the repository `.gitignore` stays untouched), which Claude Code loads as `catalyst@skills-dir`, and inject feedback there.

**Date**: 2026-09-24 (source is `dist/` since 2026-10-22)

**Why**: Dogfooding should exercise the same plugin consumers install, while keeping `/catalyst:*` names and the feedback injection loop. A project skills-directory plugin loads in place without a marketplace or install step.

**Rejected**:

- Keep generating `.claude/commands/catalyst/` for this repository — dogfoods a path consumers no longer use
- `--plugin-dir` / `CLAUDE_CODE_PLUGIN_DIRS` — per-launch flags; the environment variable needs a newer Claude Code than some installs have

**Evidence**:

- [Skills-directory plugins](https://code.claude.com/docs/en/plugins-reference#skills-directory-plugins)

## Package check differs between Claude and portable skills

**Decision**: Claude skills run `node "${CLAUDE_PLUGIN_ROOT}/scripts/bootstrap.js"` unconditionally. Portable skills keep the conditional form, running `npx -y -p @xerilium/catalyst catalyst-bootstrap` only when the package is missing.

**Date**: 2026-10-19 (replaces "Bootstrap hook is Claude-only", 2026-10-16)

**Why**: The Claude plugin is distributed separately from the package, so its skills can be newer than the installed CLI, and only an unconditional run catches that. It costs one Node start. Portable skills ship inside the package itself, so plugin and CLI versions cannot skew, and their bootstrap goes through `npx`, which costs seconds — worth paying only when the package is genuinely absent.

**Rejected**:

- Unconditional `npx` in portable skills — seconds of latency on every invocation to detect a skew that cannot happen
- Conditional check in Claude skills — a package that is present but older than the plugin requires would slip through silently

## Skill templates are the only hand-maintained skill content

**Decision**: Every plugin artifact (manifests, `SKILL.md` files, the marketplace listing) is generated at build time from `src/resources/ai-plugin/skills/` and `package.json`; nothing generated is committed.

**Date**: 2026-10-20

**Why**: Two plugin formats and two packages from one source can't drift.

## Portable agents ship as GitHub Copilot custom agents

**Decision**: The portable payload puts each role agent in a Copilot-only folder: `com.github.copilot/agents/catalyst-{name}.agent.md`, with the frontmatter Copilot supports. The Claude plugin keeps its own `agents/{name}.md` layout. Both come from the same template.

**Date**: 2026-11-07

**Why**: The portable format has no place for agents. Agent Plugins 1.0.0 defines only skills and MCP servers, and defers agents to a later version. For host-specific components, the spec says to use a folder named for the host. Copilot CLI uses `com.github.copilot/` as its folder and loads custom agents from it. Claude plugins already have a native `agents/` folder, so they need no workaround. Copilot accepts Claude tool names as aliases, so the same template works in both.

**Rejected**:

- **A root `agents/` folder in the portable payload** — no 1.0-format host loads it.
- **No portable agents** — leaves Copilot users without the role agents.
- **An upstream spec PR now** — the spec owners want host formats to converge first; proposal [discussion #91](https://github.com/agentplugins/agent-plugins-spec/discussions/91) is open with no replies.

**Evidence**:

- [Agent Plugins specification](https://agent-plugins.org/specification) — §8.2 host namespace folders, §12 agents deferred
- [Copilot CLI plugins](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/plugins-creating) — `com.github.copilot/agents/NAME.agent.md` in 1.0-format plugins
- [Copilot custom agents](https://docs.github.com/en/copilot/reference/custom-agents-configuration) — frontmatter and tool aliases; unknown tools are ignored

## The repo's pin decides whether the loaded plugin is stale

**Decision**: Bootstrap compares the loaded plugin version only with the `@xerilium/catalyst` version the repo pins (lockfile first, then an exact `package.json` version). It fails only when the plugin is older than the pin. A plugin newer than the pin passes with a notice to upgrade the pin. A local-directory `xerilium` marketplace in user settings is a warning, not a failure. An install record alone also warns; the record plus a local-directory marketplace fails, because together they show which copy loaded.

**Date**: 2026-11-19

**Why**: Sessions loaded plugin 0.3.0-dev, with no `pr-sweep`, because user settings pointed the `xerilium` marketplace at a stale local directory. The repo owns its version, so no parent or user-level config can override it. A plugin newer than the pin is already caught by the minimum-version check, so failing it too would block users whose plugin auto-updated ahead of the repo. The plugin auto-updates from the marketplace, so a newer plugin shows the repo's pin is outdated; the notice tells the user without blocking work. The requirements use `FR:bootstrap.version`, because the check covers both directions, not only the pin.

**Rejected**:

- **Query the registry for the latest release** — adds a network call to every skill run; the loaded plugin is already a local signal for a newer release.
- **Fail on any version difference** — blocks work when the plugin is simply ahead of the repo.
- **Fail on a local-directory marketplace alone** — the loaded version is the real symptom; the setting is only a likely cause.
- **Tell agents to read `SKILL.md` directly** — hides the stale install instead of fixing it.

**Known gap**: A stale plugin ships its own old bootstrap with no pin check, so the skill Setup step cannot catch it. The CLI path (`catalyst check`, `catalyst init`) is what catches the original 0.3.0-dev case.

## ai-plugins holds one folder per plugin

**Decision**: `xerilium/ai-plugins` holds every Xerilium plugin. Each plugin gets one flat sibling folder named for the plugin (`catalyst/`, later `catalyst-foo/`), never nested in another plugin's folder. The release owns only `{plugin-name}/**` and the plugin's entry in the shared Claude Code `.claude-plugin/marketplace.json`, upserted by name. For Catalyst the folder holds the portable Agent Plugins payload (`plugin.json`, `skills/catalyst-*`, `com.github.copilot/agents/`) and a README. The payload carries the release version; the Claude entry stays version-less and sources the npm package. The release never writes the root README or another plugin's slice. Concurrent publishes retry from a fresh clone. This supersedes the earlier rule that nothing generated is committed, which covered this repository only.

**Date**: 2026-12-17

**Why**: Catalyst must not be Claude-only. Agent Plugins defines no marketplace or catalog file; a client installs a plugin from a directory holding `plugin.json`, so the files must sit in a repo. Because the repository is shared, ownership is per slice: one folder plus one list entry, so plugins publish without overwriting each other. Hosts pin a portable plugin by its manifest version, so the payload declares it; the Claude entry needs none because the npm package supplies it. The shared marketplace file is the one place releases can collide, so a rejected push re-runs from a fresh clone; the upsert is idempotent.

**Rejected**:

- **Payload at the repository root** — claims the root for one plugin.
- **Nested plugin folders** — the standard expects one plugin per root directory.
- **Whole-file overwrite of the marketplace file** — erases other plugins' entries.
- **Generated root README** — the root indexes every plugin; one release must not overwrite it.
- **Rebasing a rejected push** — a conflict in the shared JSON needs a human; regenerating from a fresh clone does not.
- **Per-host marketplace files** — one format per host, none in the standard. Possible follow-up.
- **Version-less payload** — hosts pin by the manifest version.

**Evidence**:

- [Agent Plugins specification](https://agent-plugins.org/specification) — `plugin.json` at the plugin root; no marketplace, registry, or source format

## Repos without Catalyst borrow a per-user cache

**Decision**: PR skills pass `--cache` to the bootstrap. A repo with no `.xe/` and no package gets `@xerilium/catalyst` installed in the user cache. The CLI runs through `bootstrap.js cli`, and `CATALYST_RUNS_DIR` moves run files into the cache.

**Date**: 2026-12-29

**Why**: Reviewing a PR must not change a repo that never chose Catalyst. One stable command also keeps the permission entry stable across versions.

**Rejected**:

- **`npx catalyst`** — outside a Catalyst repo it can resolve an unrelated registry package.
- **Run from the plugin folder** — Claude Code installs no dependencies for the npm plugin.
- **Global install** — changes the user machine and pins one version for every repo.

**Evidence**: "Plugin and CLI ship as one npm package", accepted cost. A plugin version that is not published (a `-dev` build) cannot fill the cache.
