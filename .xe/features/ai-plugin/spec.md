---
id: ai-plugin
title: AI Plugin
description: Cross-platform AI agent plugin that exposes Catalyst workflows as skills and bootstraps the repo-pinned package.
dependencies:
  - context-storage
---

<!-- markdownlint-disable single-title -->

# Feature: AI Plugin

## Purpose

Package Catalyst as an AI agent plugin so any plugin-capable AI platform can invoke Catalyst workflows natively. The plugin ships entry points; workflow content stays in the `@xerilium/catalyst` package, never in the plugin. A project pins its own copy, and a repo that doesn't use Catalyst can borrow one.

## Scenarios

### FR:plugin: Plugin Delivery

Developer needs Catalyst delivered as an AI agent plugin so that any plugin-capable AI platform can invoke Catalyst workflows without per-platform setup.

- **FR:plugin.@ai-plugin** (P1): Interface: Catalyst AI plugin, one per supported plugin format
- **FR:plugin.name** (P1): Build MUST name the plugin `catalyst`
- **FR:plugin.version** (P1): Build MUST set the plugin version to the package version
- **FR:plugin.metadata** (P3): Build MUST copy the package's descriptive metadata into the plugin
- **FR:plugin.valid** (P1): Build MUST produce plugin manifests that validate against their published schema
- **FR:plugin.publish** (P1): Build MUST include the Claude Code plugin and the portable plugin payload in the one npm package, `@xerilium/catalyst`
- ~~**FR:plugin.package**~~: [deprecated: FR:plugin.publish]
  - ~~**FR:plugin.package.no-bin**~~: [deprecated: FR:plugin.no-bin]
  - ~~**FR:plugin.package.self-contained**~~: [deprecated: FR:plugin.publish]
- **FR:plugin.no-bin** (P1): Build MUST give the package no top-level `bin/` directory, which claude.ai, Cowork, and organization sync reject; the CLI launchers live in `launchers/`
- **FR:plugin.npm** (P1): Release MUST publish the package to npm with no manual step
  - **FR:plugin.npm.verified** (P1): Release MUST fail when the package is absent from npm at the released version after publishing
- **FR:plugin.min-version** (P1): Build MUST declare in the plugin manifest the minimum `@xerilium/catalyst` version the plugin's skills require, derived from the package version
- **FR:plugin.marketplace** (P1): Release MUST publish the plugin's entry in the Claude Code marketplace listing of the public `xerilium/ai-plugins` repository
  - **FR:plugin.marketplace.name** (P2): Release MUST name a marketplace it creates `xerilium`
  - **FR:plugin.marketplace.source** (P1): Release MUST source the entry from the `@xerilium/catalyst` package
  - **FR:plugin.marketplace.version** (P1): Release MUST NOT declare a plugin version in the entry, leaving the plugin manifest as the only source
  - **FR:plugin.marketplace.upsert** (P1): Release MUST upsert the entry by plugin name
    - Other plugins' entries and the marketplace's name and owner stay as they are
- **FR:plugin.listing** (P1): Release MUST publish the portable plugin payload to a folder named for the plugin in the public `xerilium/ai-plugins` repository
  - Rationale: Agent Plugins defines no marketplace file. Clients install a plugin from a directory holding `plugin.json`. The repository holds every Xerilium plugin, one flat sibling folder each (`catalyst/`, later `catalyst-foo/`), never nested.
  - **FR:plugin.listing.payload** (P1): Release MUST generate `plugin.json`, `skills/`, and `com.github.copilot/agents/` in the plugin's folder from the same templates as the npm package
  - **FR:plugin.listing.version** (P1): Release MUST set the payload's `plugin.json` version to the released version
  - **FR:plugin.listing.replace** (P2): Release MUST remove payload files the new release no longer generates from the plugin's folder only
  - **FR:plugin.listing.scope** (P1): Release MUST NOT change any file outside the plugin's folder and the plugin's entry in the listing
  - **FR:plugin.listing.name** (P1): Release MUST reject a plugin name that is not a single folder name
  - **FR:plugin.listing.commit** (P1): Release MUST commit the repository with the message `Release {Plugin} v{version}` when the plugin's folder or entry changed
  - **FR:plugin.listing.concurrent** (P2): Release MUST retry from a fresh clone when the push loses a race with another plugin's publish
  - **FR:plugin.listing.readme** (P2): Release MUST write `README.md` in the plugin's folder with the plugin name, version, and install steps
    - **FR:plugin.listing.readme.agent-plugins** (P2): README MUST give install steps for Agent Plugins clients
    - **FR:plugin.listing.readme.claude** (P2): README MUST give install steps for Claude Code

### FR:skills: Workflow Skills

Developer needs Catalyst workflows available as skills in their AI platform so that they can invoke them without per-platform setup.

- **FR:skills.@ai-skill** (P1): Interface: `src/resources/ai-plugin/skills/{name}.md` — one skill template per workflow entry point
  > - @req FR:context-storage/storage.framework
- **FR:skills.run-structure** (P2): Run skill template MUST tell the agent to follow the playbook's own phase and step sections
  - Rationale: Agents otherwise cite sections that no playbook has. Template is `src/resources/ai-plugin/skills/run.md`.
  - **FR:skills.run-structure.inputs** (P2): Run skill template MUST tell the agent to map only inputs the playbook declares
- **FR:skills.generate** (P1): Build MUST generate one skill per template for each supported plugin format
- **FR:skills.frontmatter** (P1): Build MUST limit each skill's frontmatter to the fields its plugin format supports, with `name` set to the skill's directory name
- **FR:skills.transform** (P2): Build MUST rewrite `/catalyst:{name}` references to the invocation syntax of each plugin format
  - **FR:skills.transform.platform-claude** (P2): Build MUST replace `$$AI_PLATFORM$$` with `Claude` in Claude skills
  - **FR:skills.transform.platform-portable** (P2): Build MUST replace `$$AI_PLATFORM$$` in portable skills with an instruction to use the running AI platform's name
- **FR:skills.ensure** (P1): Build MUST prepend a package check to every skill whose body references the `@xerilium/catalyst` package
  - **FR:skills.ensure.allowed-tools** (P3): Build MUST let the package check run without a permission prompt in skills that restrict tools
  - **FR:skills.ensure.in-repo** (P2): Package check MUST tell the agent to read `node_modules/@xerilium/catalyst/` paths from `src/resources/` when working in the Catalyst repo
  - **FR:skills.ensure.min-version** (P1): Build MUST make Claude skills run the bootstrap unconditionally, so a package that is installed but older than the declared minimum is caught
  - **FR:skills.ensure.cache** (P1): Build MUST let the package check of an opted-in skill use the per-user cache
    - A skill template opts in with `runs-without-xe: true`; the pull request skills do
    - **FR:skills.ensure.cache.allowed-tools** (P2): Build MUST let an opted-in Claude skill run the cached pull request command without a permission prompt

### FR:bootstrap: Package Bootstrap

AI Agent needs the project's Catalyst package installed before running a workflow so that skills work in fresh clones and new projects without manual setup.

- **FR:bootstrap.@cli** (P1): Interface: `catalyst-bootstrap` package binary, and `scripts/bootstrap.js` in the plugin payload
- **FR:bootstrap.input** (P2):
  - Start directory (string) — `CLAUDE_PROJECT_DIR` when set, else the working directory
  - Minimum version (string, optional) — the plugin manifest's declared minimum, or `--min-version`
- **FR:bootstrap.root** (P1): Bootstrap MUST resolve the project root to the outermost workspace root (`pnpm-workspace.yaml` or `package.json` `workspaces`) within the git root
  - **FR:bootstrap.root.fallback** (P2): Bootstrap MUST otherwise resolve the nearest `package.json` directory, then the git root, then the start directory
- **FR:bootstrap.installed** (P1): Bootstrap MUST NOT install when `node_modules/@xerilium/catalyst/package.json` exists at the project root
- **FR:bootstrap.min-version** (P1): Bootstrap MUST fail with the package manager's upgrade command when the installed version is older than the declared minimum
  - **FR:bootstrap.min-version.prerelease** (P2): Bootstrap MUST compare `major.minor.patch` only, so a local prerelease build of the minimum version passes
- **FR:bootstrap.package-manager** (P1): Bootstrap MUST honor the `package.json` `packageManager` field
  - **FR:bootstrap.package-manager.lockfile** (P1): Bootstrap MUST otherwise infer the package manager from lockfiles: `pnpm-lock.yaml` → pnpm, `yarn.lock` → yarn, `bun.lock`/`bun.lockb` → bun, `package-lock.json`/`npm-shrinkwrap.json` → npm
  - **FR:bootstrap.package-manager.default** (P2): Bootstrap MUST default to npm
- **FR:bootstrap.restore** (P1): Bootstrap MUST run the package manager's install command when `package.json` declares `@xerilium/catalyst`
- ~~**FR:bootstrap.add**~~: [deprecated: FR:bootstrap.adopt] Bootstrap MUST add `@xerilium/catalyst` as a dev dependency when `package.json` doesn't declare it
  - ~~**FR:bootstrap.add.workspace-root**~~: [deprecated: FR:bootstrap.adopt.workspace-root] Bootstrap MUST pass the workspace-root flag when adding at a workspace root
- **FR:bootstrap.adopt** (P1): Bootstrap MUST add `@xerilium/catalyst` as a dev dependency when `package.json` doesn't declare it and the per-user cache doesn't apply
  - **FR:bootstrap.adopt.workspace-root** (P2): Bootstrap MUST pass the workspace-root flag when adding at a workspace root (pnpm `-w`, Yarn classic `-W`)
- **FR:bootstrap.self** (P1): Bootstrap MUST NOT add `@xerilium/catalyst` to the project when the project's `package.json` name is `@xerilium/catalyst`
  - **FR:bootstrap.self.stale** (P2): Bootstrap MUST tell the user to refresh the repo's own install or use another checkout's CLI when the Catalyst repo's installed package is missing or older than the declared minimum
- **FR:bootstrap.corepack** (P3): Bootstrap SHOULD run pnpm or yarn through Corepack when the binary isn't on PATH
- **FR:bootstrap.pnp** (P2): Bootstrap MUST skip installation in Yarn Plug'n'Play projects
- **FR:bootstrap.cache** (P1): Bootstrap MUST use a per-user package cache when `--cache` is given and the repository doesn't use Catalyst
  - **FR:bootstrap.cache.detect** (P1): Bootstrap MUST count a repository that has `.xe/` or the package as using Catalyst
    - The package counts when declared, installed, or the repository itself
    - The search runs from the start directory up to the git root
  - **FR:bootstrap.cache.no-write** (P1): Bootstrap MUST NOT write into the repository when it uses the cache
  - **FR:bootstrap.cache.version** (P1): Bootstrap MUST cache the package version that matches the running plugin
  - **FR:bootstrap.cache.location** (P2): Bootstrap MUST keep the cache in the user's cache folder
    - `CATALYST_CACHE_DIR`, else `XDG_CACHE_HOME/catalyst`, else `LOCALAPPDATA\catalyst` on Windows, else `~/.cache/catalyst`
  - **FR:bootstrap.cache.isolation** (P1): Bootstrap MUST run the package manager from inside the cache
    - Rationale: A repository's npm config must not choose where Catalyst comes from.
  - **FR:bootstrap.cache.concurrent** (P2): Bootstrap MUST leave one complete package when parallel runs fill the cache
  - **FR:bootstrap.cache.report** (P1): Bootstrap MUST print where the package is, how to run the CLI, and where run files go
- **FR:bootstrap.run** (P1): Bootstrap MUST run the Catalyst CLI for `cli <args>`
  - **FR:bootstrap.run.project** (P1): Bootstrap MUST run the repository's own CLI when the repository uses Catalyst
  - **FR:bootstrap.run.cached** (P1): Bootstrap MUST run the cached CLI when the repository doesn't use Catalyst
  - **FR:bootstrap.run.state** (P1): Bootstrap MUST point the cached CLI's run files at a per-repository folder in the cache
- **FR:bootstrap.failure** (P1): Bootstrap MUST exit non-zero when installation fails, is skipped, or the version check fails
- **FR:bootstrap.output** (P2): One status line when bootstrap installed, skipped, or failed (with the remedy); no output when no action was needed, except the cache report
- **FR:bootstrap.version** (P1): Bootstrap MUST fail when the loaded plugin is older than the `@xerilium/catalyst` version the repo pins (the pin)
  - **FR:bootstrap.version.source** (P1): Bootstrap MUST read the pin from the lockfile of the project's package manager, else from `package.json`
    - Both files are read from the project root
    - The lockfile gives the resolved version; `package.json` must give an exact version
    - Supported lockfiles: `package-lock.json`, `npm-shrinkwrap.json`, `pnpm-lock.yaml`, `yarn.lock`
  - **FR:bootstrap.version.repo-wins** (P1): Bootstrap MUST decide pass or fail only from the repo's pin, ignoring latest releases, parent configs, and user-level configs
  - **FR:bootstrap.version.none** (P1): Bootstrap MUST skip the pin check when the repo declares no `@xerilium/catalyst` dependency or the pin is not a version
  - **FR:bootstrap.version.loaded** (P1): Bootstrap MUST take the loaded plugin version from the first source that gives one
    - Sources in order: the plugin manifest beside the running script, then `CLAUDE_PLUGIN_ROOT`
    - Last source: the newest applicable `catalyst@xerilium` install in `~/.claude/plugins/installed_plugins.json` (`CLAUDE_CONFIG_DIR` overrides `~/.claude`)
    - Applicable installs are user-scope installs, plus project- and local-scope installs whose project path contains the project root
    - **FR:bootstrap.version.loaded.record** (P2): Bootstrap MUST warn, not fail, when only an install record shows a plugin older than the pin
      - It fails when user settings also point the `xerilium` marketplace at a local directory
  - **FR:bootstrap.version.newer** (P2): Bootstrap MUST pass a plugin newer than the pin
    - **FR:bootstrap.version.newer.notify** (P2): Bootstrap MUST print the upgrade command when the plugin is a newer release than the pin
      - A prerelease plugin gets no notice, because its package is not published
      - The command targets the plugin's version with the project's package manager
  - **FR:bootstrap.version.message** (P1): The failure message MUST give the exact fix for a stale plugin copy, which it names as the cause
    - Set `extraKnownMarketplaces.xerilium.source` in `~/.claude/settings.json` to `{"source":"github","repo":"xerilium/ai-plugins"}`
    - Run `claude plugin marketplace remove xerilium && claude plugin marketplace add xerilium/ai-plugins && claude plugin install catalyst@xerilium`
    - Restart the session
    - Note that plugin development uses `--plugin-dir`, never a local marketplace
  - **FR:bootstrap.version.local-marketplace** (P2): Bootstrap MUST warn with the same fix when user settings point the `xerilium` marketplace at a local directory
    - The warning applies only when the repo pins a version
    - The warning alone does not fail the check
    - Settings are read from `~/.claude/settings.json` (`CLAUDE_CONFIG_DIR` overrides `~/.claude`)
    - The warning stays visible when the package step also reports
  - **FR:bootstrap.version.unreadable** (P2): Bootstrap MUST skip the check when the pin, plugin version, or settings are missing, unreadable, or unparsable

### FR:agents: Role Agents

Developer needs Catalyst role agents available in their AI platform so that they can hand a task to a specialist without per-project agent setup.

- **FR:agents.@ai-agent** (P2): Interface: `src/resources/ai-plugin/agents/{name}.md` — one agent template per role
  > - @req FR:context-storage/storage.framework
- **FR:agents.generate** (P2): Build MUST generate one agent per template for each supported plugin format
- **FR:agents.frontmatter** (P2): Build MUST keep each agent frontmatter field the plugin format supports and drop the rest
- **FR:agents.portable** (P2): Build MUST write portable agents as GitHub Copilot custom agents in the payload's `com.github.copilot/` folder
  - Rationale: Agent Plugins 1.0.0 does not define agents and puts host-specific components in a host folder.

### FR:local: Self-Hosting

Developer needs local builds to load the freshly built plugin in this repository so that Catalyst is dogfooded through the same plugin consumers install.

- **FR:local.self-host** (P3): Local builds MUST install the built plugin at `.claude/skills/catalyst/` as a project skills-directory plugin
  - **FR:local.self-host.ignored** (P3): Local builds MUST keep the self-hosted plugin out of version control without changing the project's `.gitignore`

### Non-functional Requirements

**NFR:performance**: Performance

- **NFR:performance.noop** (P4): Bootstrap MUST finish in <100ms when the package is already installed

**NFR:portability**: Portability

- **NFR:portability.zero-deps** (P2): Bootstrap script MUST import only Node.js built-in modules

**NFR:cost**: Context Cost

The AI platform lists every agent's frontmatter `description` in each session, so descriptions are a standing cost. Agent bodies load only when the agent runs.

- **NFR:cost.agent-description** (P2): Agent frontmatter `description` MUST NOT exceed 200 characters

## Data Model

None

## Architecture Constraints

- **AC:thin-skills** (P2): Skills MUST reach playbooks, templates, and the engine only through the project's `node_modules/@xerilium/catalyst/` or the per-user cache, never through the plugin's own files (the bootstrap script excepted)

## External Dependencies

- [Agent Plugins 1.0.0](https://agent-plugins.org/specification) — portable plugin package format (`plugin.json`, `skills/`)
- [Agent Skills](https://agentskills.io/specification) — `SKILL.md` format
- [Claude Code plugins](https://code.claude.com/docs/en/plugins-reference) — `.claude-plugin/plugin.json`, marketplaces, hooks
- [Claude Code subagents](https://code.claude.com/docs/en/sub-agents) — agent frontmatter fields
- [GitHub Copilot custom agents](https://docs.github.com/en/copilot/reference/custom-agents-configuration) — `.agent.md` frontmatter and tool aliases
