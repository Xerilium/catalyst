#!/usr/bin/env tsx

/**
 * Generate the Catalyst AI plugin payloads from skill templates.
 *
 * One npm package, `@xerilium/catalyst`, built at `dist/`, carries everything:
 * the CLI, the Claude Code plugin (`.claude-plugin/plugin.json`,
 * `skills/{name}/SKILL.md`) and the Agent Plugins 1.0.0 payload at
 * `agent-plugin/`. The CLI launchers live in `launchers/`, never `bin/`,
 * because claude.ai, Cowork, and organization sync reject a plugin with a
 * top-level `bin/` directory. The Claude skills run a copy of the bootstrap at
 * `scripts/bootstrap.js`, beside the plugin manifest.
 *
 * Nothing generated is committed to this repository: the payloads are built on
 * demand and published from the build output. The release also commits the
 * portable payload and the Claude listing entry to the public
 * `xerilium/ai-plugins` repository (`--publish`), which holds one folder per plugin.
 *
 * Usage:
 *   tsx scripts/generate-plugin.ts              # add the plugin payloads to dist/
 *   tsx scripts/generate-plugin.ts --self-host  # copy the plugin from dist/ to .claude/skills/catalyst/
 *   tsx scripts/generate-plugin.ts --publish <dir> [--plugin <name>]  # write the plugin's folder and listing entry into the ai-plugins checkout
 *
 * @req FR:ai-plugin/skills.generate
 * @req FR:ai-plugin/plugin.no-bin
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export const PLUGIN_NAME = 'catalyst';
/** Build output, relative to the repository root. The package root is the plugin root. */
export const CLAUDE_PLUGIN_DIR = 'dist';
export const PORTABLE_DIR = 'agent-plugin';
export const PORTABLE_PREFIX = 'catalyst-';
export const AGENT_PLUGINS_SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json';
export const PACKAGE_NAME = '@xerilium/catalyst';
/**
 * Bootstrap location the Claude skills run. A copy of the compiled bootstrap
 * beside the plugin manifest, so it finds the declared minimum version.
 * Never `bin/`.
 */
export const BOOTSTRAP_SCRIPT = 'scripts/bootstrap.js';
/** Compiled bootstrap inside the package, run by the `catalyst-bootstrap` launcher. */
export const PACKAGE_BOOTSTRAP_SCRIPT = 'ai/plugin/bootstrap.js';
export const CLAUDE_BOOTSTRAP_COMMAND = 'node "${CLAUDE_PLUGIN_ROOT}/' + BOOTSTRAP_SCRIPT + '"';
export const PORTABLE_BOOTSTRAP_COMMAND = `npx -y -p ${PACKAGE_NAME} catalyst-bootstrap`;

const AI_PLATFORM_TOKEN = '$$AI_PLATFORM$$';
/**
 * Agent frontmatter each plugin format supports, `name` and `description` first.
 * Claude drops `hooks`, `mcpServers`, `permissionMode`, and `initialPrompt`
 * for plugin agents. Copilot model names differ from Claude's, so `model` stays
 * Claude-only; Copilot accepts Claude tool names as aliases.
 */
export const AGENT_FRONTMATTER: Record<Target, string[]> = {
  claude: [
    'name',
    'description',
    'tools',
    'disallowedTools',
    'model',
    'effort',
    'maxTurns',
    'skills',
    'memory',
    'background',
    'isolation',
    'color',
  ],
  portable: ['name', 'description', 'tools', 'target', 'disable-model-invocation', 'user-invocable', 'metadata'],
};
/** Agent Plugins host folder for GitHub Copilot custom agents. */
export const PORTABLE_AGENTS_DIR = 'com.github.copilot/agents';
const CLAUDE_FRONTMATTER = ['name', 'description', 'argument-hint', 'allowed-tools'];
const PORTABLE_PLATFORM = `your AI platform's name (e.g., "Copilot", "Cursor", "Codex")`;

export interface PackageMeta {
  name: string;
  version: string;
  description?: string;
  author?: string | { name?: string; email?: string; url?: string };
  homepage?: string;
  repository?: string | { type?: string; url?: string };
  license?: string;
  keywords?: string[];
}

export interface Frontmatter {
  /** Raw values keyed by field, in file order; continuation lines joined with `\n` */
  fields: Map<string, string>;
  body: string;
}

type Target = 'claude' | 'portable';

/** Literal (non-pattern) replace-all. */
const replaceAll = (text: string, find: string, replacement: string): string => text.split(find).join(replacement);

/**
 * Parse simple `key: value` frontmatter without YAML coercion, so values like
 * `argument-hint: [issue]` stay strings.
 */
export function parseFrontmatter(content: string): Frontmatter {
  const fields = new Map<string, string>();
  if (!content.startsWith('---\n')) {return { fields, body: content };}
  const end = content.indexOf('\n---\n', 3);
  if (end === -1) {return { fields, body: content };}

  let current: string | undefined;
  for (const line of content.slice(4, end).split('\n')) {
    const match = /^([A-Za-z][\w-]*):\s?(.*)$/.exec(line);
    if (match) {
      current = match[1];
      fields.set(current, match[2]);
    } else if (current && /^\s/.test(line)) {
      fields.set(current, `${fields.get(current)}\n${line}`);
    }
  }
  return { fields, body: content.slice(end + 5) };
}

function unquote(value: string): string {
  const v = value.trim();
  return v.startsWith('"') && v.endsWith('"') ? (JSON.parse(v) as string) : v;
}

function yamlString(value: string): string {
  return /^[A-Za-z0-9(][^\n]*$/.test(value) && !/:\s|\s#/.test(value) ? value : JSON.stringify(value);
}

/** Split a tool list on top-level commas (commas inside `Bash(...)` are kept). */
function splitTools(tools: string): string[] {
  const items: string[] = [];
  let depth = 0;
  let item = '';
  for (const ch of tools) {
    if (ch === '(') {depth++;}
    if (ch === ')') {depth--;}
    if (ch === ',' && depth === 0) {
      items.push(item.trim());
      item = '';
    } else {
      item += ch;
    }
  }
  if (item.trim()) {items.push(item.trim());}
  return items;
}

/** @req FR:ai-plugin/skills.ensure */
function usesPackage(template: string): boolean {
  return template.includes(PACKAGE_NAME);
}

/**
 * Appended to the package check. Inside the Catalyst repo the package is built
 * from `src/resources/`, so the installed copy may be missing or stale.
 *
 * @req FR:ai-plugin/skills.ensure.in-repo
 */
const IN_REPO_NOTE =
  ' In the Catalyst repo itself (`src/resources/` exists), read every `node_modules/' +
  PACKAGE_NAME +
  '/` path from `src/resources/` instead.';

/**
 * Appended when the skill may run from the per-user cache. The bootstrap prints
 * the folders and the command; this says they hold for the whole run.
 *
 * @req FR:ai-plugin/skills.ensure.cache
 */
const CACHE_NOTE =
  ' When it says the repo doesn\'t use Catalyst, follow its paths and command for the whole run,' +
  ' pass them to every subagent, and write nothing else into the repo.';

/**
 * The package check at the top of every skill that reaches into the package.
 *
 * Claude skills run the bootstrap unconditionally: it is the only place the
 * plugin's minimum-version contract is enforced, and a version that is present
 * but too old would slip past a "only if missing" check. It exits immediately
 * when the installed package is present and new enough.
 *
 * Portable skills keep the conditional form, because their bootstrap runs
 * through `npx` (seconds, not milliseconds) and those skills ship inside the
 * package itself, so plugin and CLI versions cannot skew.
 *
 * @req FR:ai-plugin/skills.ensure
 * @req FR:ai-plugin/skills.ensure.min-version
 */
function packageCheck(target: Target, cache: boolean): string {
  const flag = cache ? ' --cache' : '';
  const note = (cache ? CACHE_NOTE : '') + IN_REPO_NOTE;
  if (target === 'claude') {
    return (
      `> **Setup**: Run \`${CLAUDE_BOOTSTRAP_COMMAND}${flag}\` before continuing. It installs ` +
      `\`${PACKAGE_NAME}\` if the project is missing it and stops with upgrade instructions if the ` +
      `installed version is older than this plugin requires, or with the exact settings fix if the loaded plugin is older than the repo's pin. Stop if it reports an error.${note}`
    );
  }
  return `> **Setup**: If \`node_modules/${PACKAGE_NAME}/package.json\` doesn't exist, run \`${PORTABLE_BOOTSTRAP_COMMAND}${flag}\` before continuing.${note}`;
}

/**
 * @req FR:ai-plugin/skills.transform
 * @req FR:ai-plugin/skills.transform.platform-claude
 * @req FR:ai-plugin/skills.transform.platform-portable
 */
function transformBody(body: string, target: Target): string {
  if (target === 'claude') {return replaceAll(body, AI_PLATFORM_TOKEN, 'Claude');}
  let result = replaceAll(body, '/catalyst:', `/${PORTABLE_PREFIX}`);
  result = replaceAll(result, `"${AI_PLATFORM_TOKEN}"`, PORTABLE_PLATFORM);
  return replaceAll(result, AI_PLATFORM_TOKEN, "your AI platform's name");
}

/**
 * Render one skill for a target platform.
 *
 * @req FR:ai-plugin/skills.frontmatter
 * @req FR:ai-plugin/skills.frontmatter
 * @req FR:ai-plugin/skills.frontmatter
 * @req FR:ai-plugin/skills.ensure
 * @req FR:ai-plugin/skills.ensure.allowed-tools
 */
export function renderSkill(name: string, template: string, target: Target): string {
  const { fields, body } = parseFrontmatter(template);
  const needsCheck = usesPackage(template);
  const cache = fields.get('runs-without-xe') === 'true';
  const description = unquote(fields.get('description') ?? '');

  const lines: string[] = [];
  if (target === 'claude') {
    lines.push(`name: ${name}`, `description: ${yamlString(description)}`);
    for (const key of CLAUDE_FRONTMATTER.slice(2)) {
      let value = fields.get(key);
      if (value === undefined) {continue;}
      if (key === 'allowed-tools' && needsCheck && !splitTools(value).includes('Bash')) {
        // @req FR:ai-plugin/skills.ensure.cache.allowed-tools
        const commands = cache
          ? ['--cache', 'cli pr:*', 'cli check:*', 'cli deps:*'].map((args) => `${CLAUDE_BOOTSTRAP_COMMAND} ${args}`)
          : [CLAUDE_BOOTSTRAP_COMMAND];
        value = [value, ...commands.map((command) => `Bash(${command})`)].join(', ');
      }
      // Hints like `[pr-number] [max-rounds]` aren't valid unquoted YAML
      lines.push(`${key}: ${key === 'argument-hint' ? yamlString(unquote(value)) : value}`);
    }
  } else {
    lines.push(`name: ${PORTABLE_PREFIX}${name}`, `description: ${yamlString(description)}`);
  }

  const content = transformBody(body.replace(/^\n+/, ''), target);
  const sections = needsCheck ? [packageCheck(target, cache), content] : [content];
  return `---\n${lines.join('\n')}\n---\n\n${sections.join('\n\n')}`;
}

/**
 * Render one agent for a target platform, keeping only the frontmatter it supports.
 * Peer agent references get the name each host registers: `catalyst:{peer}` in
 * Claude, which namespaces plugin agents, and the prefix in the portable payload.
 *
 * @req FR:ai-plugin/agents.frontmatter
 * @req FR:ai-plugin/agents.portable
 */
export function renderAgent(name: string, template: string, target: Target, peers: string[] = []): string {
  const { fields, body } = parseFrontmatter(template);
  const agentName = target === 'claude' ? name : `${PORTABLE_PREFIX}${name}`;
  const lines = [`name: ${agentName}`, `description: ${yamlString(unquote(fields.get('description') ?? ''))}`];
  for (const key of AGENT_FRONTMATTER[target].slice(2)) {
    const value = fields.get(key);
    if (value !== undefined) {lines.push(`${key}: ${value}`);}
  }
  let content = transformBody(body.replace(/^\n+/, ''), target);
  for (const peer of peers) {
    const registered = target === 'claude' ? `${PLUGIN_NAME}:${peer}` : `${PORTABLE_PREFIX}${peer}`;
    content = replaceAll(content, `\`${peer}\``, `\`${registered}\``);
  }
  return `---\n${lines.join('\n')}\n---\n\n${content}`;
}

function parseAuthor(author: PackageMeta['author']): { name?: string; email?: string; url?: string } | undefined {
  if (!author) {return undefined;}
  if (typeof author !== 'string') {return prune({ name: author.name, email: author.email, url: author.url });}
  const match = /^([^<(]+?)\s*(?:<([^>]+)>)?\s*(?:\(([^)]+)\))?$/.exec(author.trim());
  return match ? prune({ name: match[1], email: match[2], url: match[3] }) : { name: author };
}

function repositoryUrl(repository: PackageMeta['repository']): string | undefined {
  const url = typeof repository === 'string' ? repository : repository?.url;
  return url?.replace(/^git\+/, '').replace(/\.git$/, '');
}

function prune<T extends Record<string, unknown>>(obj: T): T {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T;
}

/**
 * @req FR:ai-plugin/plugin.metadata
 * @req FR:ai-plugin/plugin.metadata
 */
function sharedMetadata(meta: PackageMeta) {
  return prune({
    description: meta.description,
    author: parseAuthor(meta.author),
    homepage: meta.homepage,
    repository: repositoryUrl(meta.repository),
    license: meta.license,
    keywords: meta.keywords,
  });
}

/**
 * Minimum `@xerilium/catalyst` version this plugin release requires: the
 * plugin's own `major.minor`, patch zeroed, so CLI patch releases stay
 * compatible and a skill never runs against a CLI that predates it.
 *
 * @req FR:ai-plugin/plugin.min-version
 */
export function minCatalystVersion(version: string): string {
  const match = /^(\d+)\.(\d+)\./.exec(version);
  return match ? `${match[1]}.${match[2]}.0` : version;
}

/**
 * @req FR:ai-plugin/plugin.@ai-plugin
 * @req FR:ai-plugin/plugin.name
 * @req FR:ai-plugin/plugin.version
 * @req FR:ai-plugin/plugin.min-version
 */
export function buildClaudeManifest(meta: PackageMeta): Record<string, unknown> {
  return {
    name: PLUGIN_NAME,
    displayName: 'Catalyst',
    version: meta.version,
    ...sharedMetadata(meta),
    metadata: { minCatalystVersion: minCatalystVersion(meta.version) },
  };
}

/**
 * @req FR:ai-plugin/plugin.@ai-plugin
 * @req FR:ai-plugin/plugin.valid
 */
export function buildPortableManifest(meta: PackageMeta, pluginName: string = PLUGIN_NAME): Record<string, unknown> {
  return { $schema: AGENT_PLUGINS_SCHEMA, name: pluginName, version: meta.version, ...sharedMetadata(meta) };
}

export const MARKETPLACE_NAME = 'xerilium';

/**
 * Build the plugin's entry in the Claude Code marketplace listing, and a new
 * listing holding it. The release upserts the entry into the shared listing
 * and uses the whole listing only when the repository has none.
 *
 * The entry sources the `@xerilium/catalyst` npm package, which is also the plugin.
 *
 * It deliberately carries no `version`: `plugin.json` is the single source of
 * truth for it, and setting both makes Claude Code silently prefer the
 * manifest while `claude plugin validate` reports the mismatch.
 *
 * @req FR:ai-plugin/plugin.marketplace
 * @req FR:ai-plugin/plugin.marketplace.name
 * @req FR:ai-plugin/plugin.marketplace.source
 * @req FR:ai-plugin/plugin.marketplace.version
 */
export function buildMarketplaceEntry(meta: PackageMeta, pluginName: string = PLUGIN_NAME): { name: string } & Record<string, unknown> {
  return {
    name: pluginName,
    displayName: 'Catalyst',
    ...sharedMetadata(meta),
    source: { source: 'npm', package: PACKAGE_NAME },
    category: 'development',
  };
}

export function buildMarketplace(meta: PackageMeta, pluginName: string = PLUGIN_NAME): Record<string, unknown> {
  const author = parseAuthor(meta.author);
  return {
    name: MARKETPLACE_NAME,
    owner: { name: 'Xerilium', email: author?.email, url: 'https://github.com/xerilium' },
    description: 'Xerilium plugins for AI coding agents',
    plugins: [buildMarketplaceEntry(meta, pluginName)],
  };
}

/**
 * Reject a plugin name that is not one folder name, so a plugin's folder is
 * always a flat sibling and never reaches outside or inside another's.
 *
 * @req FR:ai-plugin/plugin.listing.name
 */
export function assertPluginFolder(pluginName: string): void {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(pluginName)) {
    throw new Error(`Plugin name "${pluginName}" is not a single folder name`);
  }
}

/**
 * README for the Catalyst folder of the public `xerilium/ai-plugins` repository.
 *
 * @req FR:ai-plugin/plugin.listing.readme
 * @req FR:ai-plugin/plugin.listing.readme.agent-plugins
 * @req FR:ai-plugin/plugin.listing.readme.claude
 */
export function buildListingReadme(meta: PackageMeta, pluginName: string = PLUGIN_NAME): string {
  return `# ${pluginName}

Version ${meta.version}. ${meta.description ?? ''}

Generated by the Catalyst release; do not edit.

## Agent Plugins

This folder is an [Agent Plugins](https://agent-plugins.org) plugin: \`plugin.json\`, \`skills/\`, and \`com.github.copilot/agents/\`. Install it in your AI platform from the \`${pluginName}\` folder of \`xerilium/ai-plugins\`.

## Claude Code

\`\`\`bash
claude plugin marketplace add xerilium/ai-plugins
claude plugin install ${pluginName}@${MARKETPLACE_NAME}
\`\`\`
`;
}

/**
 * Write one plugin's slice of the shared `xerilium/ai-plugins` checkout: the
 * portable Agent Plugins payload and README in the `{pluginName}/` folder, and
 * the plugin's entry in the Claude listing, upserted by name. Removes payload
 * files an earlier release generated and this one does not, from that folder
 * only. Writes nothing else: other plugins' folders and entries and the root
 * README are left alone.
 *
 * @req FR:ai-plugin/plugin.listing
 * @req FR:ai-plugin/plugin.listing.payload
 * @req FR:ai-plugin/plugin.listing.version
 * @req FR:ai-plugin/plugin.listing.replace
 * @req FR:ai-plugin/plugin.listing.scope
 * @req FR:ai-plugin/plugin.listing.readme
 * @req FR:ai-plugin/plugin.marketplace.upsert
 */
export function publishListing(options: {
  sourceDir: string;
  repoDir: string;
  meta: PackageMeta;
  pluginName?: string;
}): void {
  const { sourceDir, repoDir, meta, pluginName = PLUGIN_NAME } = options;
  assertPluginFolder(pluginName);
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-listing-'));
  try {
    generatePortablePlugin({ sourceDir, outDir: staging, meta, pluginName });
    const target = path.join(repoDir, pluginName);
    fs.rmSync(target, { recursive: true, force: true });
    fs.cpSync(path.join(staging, PORTABLE_DIR), target, { recursive: true });
    writeFile(path.join(target, 'README.md'), buildListingReadme(meta, pluginName));
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }

  const file = path.join(repoDir, '.claude-plugin', 'marketplace.json');
  if (!fs.existsSync(file)) {
    writeJson(file, buildMarketplace(meta, pluginName));
    return;
  }
  const entry = buildMarketplaceEntry(meta, pluginName);
  const listing = JSON.parse(fs.readFileSync(file, 'utf8')) as { plugins?: { name: string }[] };
  const plugins = listing.plugins ?? [];
  const at = plugins.findIndex((p) => p.name === pluginName);
  if (at === -1) {plugins.push(entry);} else {plugins[at] = entry;}
  writeJson(file, { ...listing, plugins });
}

export function readPackageMeta(packageJsonPath: string): PackageMeta {
  return JSON.parse(fs.readFileSync(packageJsonPath, 'utf8')) as PackageMeta;
}

function writeFile(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content.endsWith('\n') ? content : `${content}\n`);
}

const writeJson = (file: string, data: unknown) => writeFile(file, JSON.stringify(data, null, 2));

/** Skill template names, in a stable order. @req FR:ai-plugin/skills.@ai-skill */
export function listSkills(sourceDir: string): string[] {
  return fs
    .readdirSync(path.join(sourceDir, 'skills'))
    .filter((f) => f.endsWith('.md'))
    .map((f) => path.basename(f, '.md'))
    .sort();
}

/** Agent template names, in a stable order. @req FR:ai-plugin/agents.@ai-agent */
export function listAgents(sourceDir: string): string[] {
  const dir = path.join(sourceDir, 'agents');
  if (!fs.existsSync(dir)) {return [];}
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .map((f) => path.basename(f, '.md'))
    .sort();
}

/**
 * Add the Claude Code plugin to the package root: `skills/` and
 * `.claude-plugin/plugin.json`, plus `scripts/bootstrap.js`, a copy of the
 * compiled bootstrap already in the package. No `hooks/`: every skill carries its own
 * package check, so the plugin costs nothing until a skill runs.
 *
 * @req FR:ai-plugin/skills.generate
 * @req FR:ai-plugin/agents.generate
 * @req FR:ai-plugin/plugin.@ai-plugin
 */
export function generateClaudePlugin(options: {
  sourceDir: string;
  outDir: string;
  meta: PackageMeta;
}): { skills: string[]; agents: string[] } {
  const { sourceDir, outDir, meta } = options;
  fs.rmSync(path.join(outDir, 'skills'), { recursive: true, force: true });
  fs.rmSync(path.join(outDir, 'agents'), { recursive: true, force: true });
  fs.rmSync(path.join(outDir, '.claude-plugin'), { recursive: true, force: true });
  fs.rmSync(path.join(outDir, BOOTSTRAP_SCRIPT), { force: true });
  const bootstrap = path.join(outDir, PACKAGE_BOOTSTRAP_SCRIPT);
  if (!fs.existsSync(bootstrap)) {
    throw new Error(`Compiled bootstrap not found at ${bootstrap}. Run: pnpm run build`);
  }

  const skills = listSkills(sourceDir);
  for (const name of skills) {
    const template = fs.readFileSync(path.join(sourceDir, 'skills', `${name}.md`), 'utf8');
    writeFile(path.join(outDir, 'skills', name, 'SKILL.md'), renderSkill(name, template, 'claude'));
  }

  const agents = listAgents(sourceDir);
  for (const name of agents) {
    const template = fs.readFileSync(path.join(sourceDir, 'agents', `${name}.md`), 'utf8');
    writeFile(path.join(outDir, 'agents', `${name}.md`), renderAgent(name, template, 'claude', agents));
  }

  writeJson(path.join(outDir, '.claude-plugin', 'plugin.json'), buildClaudeManifest(meta));
  writeFile(path.join(outDir, BOOTSTRAP_SCRIPT), fs.readFileSync(bootstrap, 'utf8'));
  return { skills, agents };
}

/**
 * Generate the portable Agent Plugins payload inside the npm package.
 *
 * @req FR:ai-plugin/skills.generate
 * @req FR:ai-plugin/plugin.@ai-plugin
 * @req FR:ai-plugin/plugin.publish
 * @req FR:ai-plugin/agents.generate
 * @req FR:ai-plugin/agents.portable
 */
export function generatePortablePlugin(options: {
  sourceDir: string;
  outDir: string;
  meta: PackageMeta;
  pluginName?: string;
}): { skills: string[]; agents: string[] } {
  const { sourceDir, outDir, meta, pluginName } = options;
  const target = path.join(outDir, PORTABLE_DIR);
  fs.rmSync(target, { recursive: true, force: true });

  const skills = listSkills(sourceDir);
  for (const name of skills) {
    const template = fs.readFileSync(path.join(sourceDir, 'skills', `${name}.md`), 'utf8');
    writeFile(path.join(target, 'skills', `${PORTABLE_PREFIX}${name}`, 'SKILL.md'), renderSkill(name, template, 'portable'));
  }

  const agents = listAgents(sourceDir);
  for (const name of agents) {
    const template = fs.readFileSync(path.join(sourceDir, 'agents', `${name}.md`), 'utf8');
    const file = path.join(target, PORTABLE_AGENTS_DIR, `${PORTABLE_PREFIX}${name}.agent.md`);
    writeFile(file, renderAgent(name, template, 'portable', agents));
  }

  writeJson(path.join(target, 'plugin.json'), buildPortableManifest(meta, pluginName));
  return { skills, agents };
}

/**
 * Install the built plugin as a project skills-directory plugin.
 *
 * @req FR:ai-plugin/local.self-host
 * @req FR:ai-plugin/local.self-host.ignored
 */
export function selfHost(options: { pluginDir: string; targetDir: string }): void {
  const { pluginDir, targetDir } = options;
  fs.rmSync(targetDir, { recursive: true, force: true });
  for (const rel of ['.claude-plugin', 'agents', 'skills', BOOTSTRAP_SCRIPT]) {
    if (!fs.existsSync(path.join(pluginDir, rel))) {continue;}
    fs.cpSync(path.join(pluginDir, rel), path.join(targetDir, rel), { recursive: true });
  }
  // Keep the generated copy out of version control without touching the project's .gitignore
  fs.writeFileSync(path.join(targetDir, '.gitignore'), '*\n');
}

if (require.main === module) {
  const root = path.resolve(__dirname, '..');
  const sourceDir = path.join(root, 'src', 'resources', 'ai-plugin');
  const meta = readPackageMeta(path.join(root, 'package.json'));
  const pluginDir = path.join(root, CLAUDE_PLUGIN_DIR);
  const publishArg = process.argv.indexOf('--publish');
  const pluginArg = process.argv.indexOf('--plugin');

  if (publishArg !== -1) {
    const target = path.resolve(process.argv[publishArg + 1] ?? 'ai-plugins');
    const pluginName = pluginArg === -1 ? PLUGIN_NAME : process.argv[pluginArg + 1];
    publishListing({ sourceDir, repoDir: target, meta, pluginName });
    console.log(`  Wrote ${pluginName}/ and its listing entry in ${target}`);
  } else if (process.argv.includes('--self-host')) {
    const targetDir = path.join(root, '.claude', 'skills', PLUGIN_NAME);
    selfHost({ pluginDir, targetDir });
    console.log(`  Self-hosted plugin at ${path.relative(root, targetDir)}`);
  } else {
    const claude = generateClaudePlugin({ sourceDir, outDir: pluginDir, meta });
    const portable = generatePortablePlugin({ sourceDir, outDir: path.join(root, 'dist'), meta });
    console.log(`  Added the Claude plugin and ${PORTABLE_DIR}/ to ${CLAUDE_PLUGIN_DIR}/ with ${claude.skills.length} skills and ${claude.agents.length} agents`);
    if (portable.skills.length !== claude.skills.length) {
      throw new Error('Payloads disagree on skill count');
    }
    if (portable.agents.length !== claude.agents.length) {
      throw new Error('Payloads disagree on agent count');
    }
  }
}
