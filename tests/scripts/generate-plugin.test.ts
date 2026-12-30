/**
 * Tests for the AI plugin generator (scripts/generate-plugin.ts).
 *
 * Generates the plugin from the real skill templates into a temp directory and
 * asserts on the output, so every template is covered.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import Ajv2020 from 'ajv/dist/2020';
import * as yaml from 'js-yaml';
import {
  AGENT_FRONTMATTER,
  AGENT_PLUGINS_SCHEMA,
  BOOTSTRAP_SCRIPT,
  PACKAGE_BOOTSTRAP_SCRIPT,
  CLAUDE_BOOTSTRAP_COMMAND,
  PLUGIN_NAME,
  assertPluginFolder,
  PORTABLE_BOOTSTRAP_COMMAND,
  PORTABLE_AGENTS_DIR,
  PORTABLE_DIR,
  PORTABLE_PREFIX,
  buildClaudeManifest,
  buildMarketplace,
  buildPortableManifest,
  generateClaudePlugin,
  generatePortablePlugin,
  minCatalystVersion,
  parseFrontmatter,
  publishListing,
  readPackageMeta,
  selfHost,
  type PackageMeta,
} from '../../scripts/generate-plugin';

const ROOT = path.join(__dirname, '../..');
const SOURCE_DIR = path.join(ROOT, 'src/resources/ai-plugin');
const TEMPLATES_DIR = path.join(SOURCE_DIR, 'skills');
const PACKAGE_JSON = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const templateNames = fs
  .readdirSync(TEMPLATES_DIR)
  .filter((f) => f.endsWith('.md'))
  .map((f) => path.basename(f, '.md'))
  .sort();

const AGENTS_DIR = path.join(SOURCE_DIR, 'agents');
const agentNames = fs
  .readdirSync(AGENTS_DIR)
  .filter((f) => f.endsWith('.md'))
  .map((f) => path.basename(f, '.md'))
  .sort();
const readAgentTemplate = (name: string) => fs.readFileSync(path.join(AGENTS_DIR, `${name}.md`), 'utf8');

const readTemplate = (name: string) => fs.readFileSync(path.join(TEMPLATES_DIR, `${name}.md`), 'utf8');
const usesPackage = (name: string) => readTemplate(name).includes('@xerilium/catalyst');

let out: string;
/** The Claude payload root inside `out`, mirroring the repository's `plugin/`. */
let claudeOut: string;
let meta: PackageMeta;
/** Stand-in for the compiled bootstrap the build copies into the payload. */
const BOOTSTRAP_STUB = '// compiled bootstrap\n';

const claudeSkill = (name: string) => fs.readFileSync(path.join(claudeOut, 'skills', name, 'SKILL.md'), 'utf8');
const portableSkill = (name: string) =>
  fs.readFileSync(path.join(out, PORTABLE_DIR, 'skills', `${PORTABLE_PREFIX}${name}`, 'SKILL.md'), 'utf8');
const readJson = (rel: string) => JSON.parse(fs.readFileSync(path.join(claudeOut, rel), 'utf8'));
const readPortableJson = (rel: string) => JSON.parse(fs.readFileSync(path.join(out, PORTABLE_DIR, rel), 'utf8'));

function listFiles(dir: string, prefix = ''): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) =>
      e.isDirectory()
        ? listFiles(path.join(dir, e.name), `${prefix}${e.name}/`)
        : [`${prefix}${e.name}`],
    )
    .sort();
}

beforeAll(() => {
  out = fs.mkdtempSync(path.join(os.tmpdir(), 'catalyst-plugin-'));
  claudeOut = out;
  meta = readPackageMeta(path.join(ROOT, 'package.json'));
  // The package already carries the compiled bootstrap when the plugin is added
  fs.mkdirSync(path.join(out, 'ai/plugin'), { recursive: true });
  fs.writeFileSync(path.join(out, PACKAGE_BOOTSTRAP_SCRIPT), BOOTSTRAP_STUB);
  generateClaudePlugin({ sourceDir: SOURCE_DIR, outDir: claudeOut, meta });
  generatePortablePlugin({ sourceDir: SOURCE_DIR, outDir: out, meta });
});

afterAll(() => {
  fs.rmSync(out, { recursive: true, force: true });
});

describe('skill templates', () => {
  // @req FR:ai-plugin/skills.@ai-skill
  it.each(templateNames)('%s declares a name matching its file and a description', (name) => {
    const { fields } = parseFrontmatter(readTemplate(name));
    expect(fields.get('name')?.replace(/"/g, '')).toBe(name);
    expect(fields.get('description')).toBeTruthy();
  });
});

describe('skill generation', () => {
  // @req FR:ai-plugin/skills.generate
  // @req FR:ai-plugin/skills.generate
  it('writes one Claude skill per template', () => {
    expect(fs.readdirSync(path.join(claudeOut, 'skills')).sort()).toEqual(templateNames);
  });

  // @req FR:session-status/checkin.@ai-skill
  it('publishes the sitrep skill as /catalyst:sitrep', () => {
    expect(parseFrontmatter(claudeSkill('sitrep')).fields.get('name')).toBe('sitrep');
    expect(readJson('.claude-plugin/plugin.json').name).toBe('catalyst');
  });

  // @req FR:ai-plugin/skills.generate
  // @req FR:ai-plugin/skills.generate
  it('writes one portable skill per template with the catalyst- prefix', () => {
    expect(fs.readdirSync(path.join(out, PORTABLE_DIR, 'skills')).sort()).toEqual(
      templateNames.map((n) => `${PORTABLE_PREFIX}${n}`),
    );
  });

  // @req FR:ai-plugin/skills.frontmatter
  it.each(templateNames)('%s skills are named after their directories', (name) => {
    expect(parseFrontmatter(claudeSkill(name)).fields.get('name')).toBe(name);
    expect(parseFrontmatter(portableSkill(name)).fields.get('name')).toBe(`${PORTABLE_PREFIX}${name}`);
  });

  // @req FR:ai-plugin/skills.frontmatter
  it.each(templateNames)('%s Claude skill keeps only supported frontmatter', (name) => {
    const keys = [...parseFrontmatter(claudeSkill(name)).fields.keys()];
    for (const key of keys) {
      expect(['name', 'description', 'argument-hint', 'allowed-tools']).toContain(key);
    }
    expect(keys).toEqual(expect.arrayContaining(['name', 'description']));
  });

  // @req FR:ai-plugin/skills.frontmatter
  it('preserves argument hints and tool grants from templates', () => {
    const fields = parseFrontmatter(claudeSkill('create')).fields;
    expect(fields.get('argument-hint')).toBe('"[description]"');
    expect(fields.get('allowed-tools')).toBe('Read, Edit, Write, Glob, Grep, Bash, Task, TodoWrite');
  });

  // @req FR:ai-plugin/skills.frontmatter
  // @req FR:ai-plugin/skills.frontmatter
  it.each(templateNames)('%s skills have frontmatter that parses as YAML strings', (name) => {
    for (const skill of [claudeSkill(name), portableSkill(name)]) {
      const data = yaml.load(skill.slice(4, skill.indexOf('\n---\n'))) as Record<string, unknown>;
      for (const value of Object.values(data)) expect(typeof value).toBe('string');
    }
  });

  // @req FR:ai-plugin/skills.frontmatter
  it.each(templateNames)('%s portable skill keeps only Agent Skills fields', (name) => {
    const { fields } = parseFrontmatter(portableSkill(name));
    expect([...fields.keys()].sort()).toEqual(['description', 'name']);
    expect(fields.get('name')).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(fields.get('name')!.length).toBeLessThanOrEqual(64);
    const description = fields.get('description')!.replace(/^"|"$/g, '');
    expect(description.length).toBeGreaterThan(0);
    expect(description.length).toBeLessThanOrEqual(1024);
  });
});

describe('skill transforms', () => {
  // @req FR:ai-plugin/skills.transform
  it.each(templateNames)('%s portable skill uses catalyst- skill references', (name) => {
    const skill = portableSkill(name);
    expect(skill).not.toMatch(/\/catalyst:/);
    if (parseFrontmatter(readTemplate(name)).body.includes('/catalyst:')) {
      expect(skill).toMatch(/\/catalyst-[a-z]/);
    }
  });

  // @req FR:ai-plugin/skills.transform
  it('keeps /catalyst: references in Claude skills', () => {
    expect(claudeSkill('run')).toContain('/catalyst:run');
  });

  // @req FR:ai-plugin/skills.transform.platform-claude
  it('names Claude as the platform in Claude skills', () => {
    for (const name of templateNames) expect(claudeSkill(name)).not.toContain('$$AI_PLATFORM$$');
    expect(claudeSkill('pr-review')).toContain('`ai-platform` → "Claude"');
  });

  // @req FR:ai-plugin/skills.transform.platform-portable
  it('asks the running platform for its name in portable skills', () => {
    for (const name of templateNames) expect(portableSkill(name)).not.toContain('$$AI_PLATFORM$$');
    expect(portableSkill('pr-review')).toMatch(/`ai-platform` → your AI platform's name/);
  });
});

describe('package check', () => {
  // @req FR:ai-plugin/skills.ensure
  it.each(templateNames)('%s gets a package check only when it uses the package', (name) => {
    const expected = usesPackage(name);
    expect(claudeSkill(name).includes(CLAUDE_BOOTSTRAP_COMMAND)).toBe(expected);
    expect(portableSkill(name).includes(PORTABLE_BOOTSTRAP_COMMAND)).toBe(expected);
  });

  // @req FR:ai-plugin/skills.ensure
  it('leaves the read-only sitrep skill without a package check', () => {
    expect(usesPackage('sitrep')).toBe(false);
    expect(claudeSkill('sitrep')).not.toContain('bootstrap');
  });

  // @req FR:ai-plugin/skills.ensure
  it('points Claude checks at the bundled script', () => {
    expect(CLAUDE_BOOTSTRAP_COMMAND).toBe(`node "\${CLAUDE_PLUGIN_ROOT}/${BOOTSTRAP_SCRIPT}"`);
  });

  // @req FR:ai-plugin/skills.ensure
  it('points portable checks at the package binary', () => {
    expect(PORTABLE_BOOTSTRAP_COMMAND).toBe('npx -y -p @xerilium/catalyst catalyst-bootstrap');
  });

  // @req FR:ai-plugin/skills.ensure
  it('places the check before the skill body', () => {
    const body = parseFrontmatter(claudeSkill('create')).body.trimStart();
    expect(body.startsWith('>')).toBe(true);
    expect(body.indexOf(CLAUDE_BOOTSTRAP_COMMAND)).toBeLessThan(body.indexOf('# '));
  });

  // @req FR:ai-plugin/skills.ensure.in-repo
  it.each(templateNames.filter(usesPackage))('%s check maps package paths to src/resources in the Catalyst repo', (name) => {
    for (const skill of [claudeSkill(name), portableSkill(name)]) {
      expect(skill).toContain('read every `node_modules/@xerilium/catalyst/` path from `src/resources/`');
    }
  });

  // @req FR:ai-plugin/skills.ensure.allowed-tools
  it('pre-approves the bootstrap command when Bash is restricted', () => {
    const tools = parseFrontmatter(claudeSkill('pr-review')).fields.get('allowed-tools')!;
    expect(tools).toContain(`Bash(${CLAUDE_BOOTSTRAP_COMMAND} --cache)`);
  });

  // @req FR:ai-plugin/skills.ensure.allowed-tools
  it('leaves unrestricted Bash grants untouched', () => {
    const tools = parseFrontmatter(claudeSkill('create')).fields.get('allowed-tools')!;
    expect(tools).not.toContain('bootstrap');
  });
});

describe('per-user cache check', () => {
  const PR_SKILLS = ['pr-loop', 'pr-review', 'pr-sweep', 'pr-update'];

  // @req FR:ai-plugin/skills.ensure.cache
  it.each(templateNames.filter(usesPackage))('%s allows the cache only when it is a pull request skill', (name) => {
    const expected = PR_SKILLS.includes(name);
    expect(claudeSkill(name).includes(`${CLAUDE_BOOTSTRAP_COMMAND} --cache`)).toBe(expected);
    expect(portableSkill(name).includes(`${PORTABLE_BOOTSTRAP_COMMAND} --cache`)).toBe(expected);
  });

  // @req FR:ai-plugin/skills.ensure.cache.allowed-tools
  it.each(PR_SKILLS)('%s may run the cached pull request command, but not any playbook', (name) => {
    const tools = parseFrontmatter(claudeSkill(name)).fields.get('allowed-tools')!;
    expect(tools).toContain(`Bash(${CLAUDE_BOOTSTRAP_COMMAND} --cache)`);
    expect(tools).toContain(`Bash(${CLAUDE_BOOTSTRAP_COMMAND} cli pr:*)`);
    expect(tools).not.toContain(`${CLAUDE_BOOTSTRAP_COMMAND} cli:*`);
  });
});

describe('agent generation', () => {
  const claudeAgent = (name: string) => fs.readFileSync(path.join(claudeOut, 'agents', `${name}.md`), 'utf8');
  const portableAgent = (name: string) =>
    fs.readFileSync(path.join(out, PORTABLE_DIR, PORTABLE_AGENTS_DIR, `${PORTABLE_PREFIX}${name}.agent.md`), 'utf8');

  // @req FR:ai-plugin/agents.@ai-agent
  it.each(agentNames)('%s template declares a name matching its file and a description', (name) => {
    const { fields } = parseFrontmatter(readAgentTemplate(name));
    expect(fields.get('name')?.replace(/"/g, '')).toBe(name);
    expect(fields.get('description')).toBeTruthy();
  });

  // @req FR:ai-plugin/agents.generate
  it('writes one agent per template for each plugin format', () => {
    expect(agentNames.length).toBeGreaterThan(0);
    expect(fs.readdirSync(path.join(claudeOut, 'agents')).sort()).toEqual(agentNames.map((n) => `${n}.md`));
    expect(fs.readdirSync(path.join(out, PORTABLE_DIR, PORTABLE_AGENTS_DIR)).sort()).toEqual(
      agentNames.map((n) => `${PORTABLE_PREFIX}${n}.agent.md`),
    );
  });

  // @req FR:ai-plugin/agents.generate
  it.each(agentNames)('%s Claude agent keeps the template body and name, with namespaced peers', (name) => {
    const agent = parseFrontmatter(claudeAgent(name));
    let expected = parseFrontmatter(readAgentTemplate(name)).body.trim();
    for (const peer of agentNames) expected = expected.split(`\`${peer}\``).join(`\`${PLUGIN_NAME}:${peer}\``);
    expect(agent.body.trim()).toBe(expected);
    expect(agent.fields.get('name')).toBe(name);
  });

  // @req FR:ai-plugin/agents.portable
  it.each(agentNames)('%s portable agent is a prefixed Copilot custom agent', (name) => {
    const agent = parseFrontmatter(portableAgent(name));
    expect(agent.fields.get('name')).toBe(`${PORTABLE_PREFIX}${name}`);
    expect(agent.fields.get('description')).toBeTruthy();
    expect(agent.body).not.toMatch(/\/catalyst:/);
    for (const peer of agentNames) expect(agent.body).not.toContain(`\`${peer}\``);
  });

  // @req FR:ai-plugin/agents.frontmatter
  it.each(agentNames)('%s agents keep only supported frontmatter', (name) => {
    for (const [file, target] of [[claudeAgent(name), 'claude'], [portableAgent(name), 'portable']] as const) {
      const keys = [...parseFrontmatter(file).fields.keys()];
      for (const key of keys) expect(AGENT_FRONTMATTER[target]).toContain(key);
      expect(keys).toEqual(expect.arrayContaining(['name', 'description']));
    }
  });

  // @req FR:ai-plugin/agents.frontmatter
  it('keeps fields each format supports and drops the rest', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalyst-agent-src-'));
    const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'catalyst-agent-out-'));
    try {
      fs.mkdirSync(path.join(dir, 'skills'));
      fs.mkdirSync(path.join(dir, 'agents'));
      fs.writeFileSync(
        path.join(dir, 'agents', 'demo.md'),
        '---\nname: demo\ndescription: Demo agent\ntools: Read\nmodel: opus\ncolor: blue\npermissionMode: acceptEdits\nhooks: x\nuser-invocable: true\n---\n\n# Demo\n',
      );
      fs.mkdirSync(path.join(dest, 'ai/plugin'), { recursive: true });
      fs.writeFileSync(path.join(dest, PACKAGE_BOOTSTRAP_SCRIPT), BOOTSTRAP_STUB);
      generateClaudePlugin({ sourceDir: dir, outDir: dest, meta });
      generatePortablePlugin({ sourceDir: dir, outDir: dest, meta });
      const claude = parseFrontmatter(fs.readFileSync(path.join(dest, 'agents', 'demo.md'), 'utf8'));
      expect([...claude.fields.keys()]).toEqual(['name', 'description', 'tools', 'model', 'color']);
      const portable = parseFrontmatter(
        fs.readFileSync(path.join(dest, PORTABLE_DIR, PORTABLE_AGENTS_DIR, `${PORTABLE_PREFIX}demo.agent.md`), 'utf8'),
      );
      expect([...portable.fields.keys()]).toEqual(['name', 'description', 'tools', 'user-invocable']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(dest, { recursive: true, force: true });
    }
  });

  // @req FR:ai-plugin/agents.frontmatter
  it.each(agentNames)('%s Claude agent frontmatter parses as YAML strings', (name) => {
    const agent = claudeAgent(name);
    const data = yaml.load(agent.slice(4, agent.indexOf('\n---\n'))) as Record<string, unknown>;
    for (const value of Object.values(data)) expect(typeof value).toBe('string');
  });

  // @req FR:ai-plugin/plugin.publish
  it('publishes agents/ in the npm package', () => {
    expect(PACKAGE_JSON.files).toContain('agents');
  });

  // @req NFR:ai-plugin/cost.agent-description
  it.each(agentNames)('%s description is at most 200 characters', (name) => {
    const description = parseFrontmatter(claudeAgent(name)).fields.get('description')!.replace(/^"|"$/g, '');
    expect(description.length).toBeGreaterThan(0);
    expect(description.length).toBeLessThanOrEqual(200);
  });
});

describe('manifests', () => {
  const schema = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'tests/fixtures/agent-plugins/plugin.schema.json'), 'utf8'),
  );

  // @req FR:ai-plugin/plugin.@ai-plugin
  // @req FR:ai-plugin/plugin.name
  // @req FR:ai-plugin/plugin.version
  it('writes the Claude manifest at .claude-plugin/plugin.json', () => {
    const manifest = readJson('.claude-plugin/plugin.json');
    expect(manifest.name).toBe(PLUGIN_NAME);
    expect(PLUGIN_NAME).toBe('catalyst');
    expect(manifest.version).toBe(PACKAGE_JSON.version);
  });

  // @req FR:ai-plugin/plugin.@ai-plugin
  // @req FR:ai-plugin/plugin.name
  // @req FR:ai-plugin/plugin.version
  it('writes the portable manifest at agent-plugin/plugin.json', () => {
    const manifest = readPortableJson('plugin.json');
    expect(manifest.$schema).toBe(AGENT_PLUGINS_SCHEMA);
    expect(manifest.name).toBe(PLUGIN_NAME);
    expect(manifest.version).toBe(PACKAGE_JSON.version);
  });

  // @req FR:ai-plugin/plugin.valid
  it('produces a portable manifest valid against the Agent Plugins 1.0.0 schema', () => {
    const ajv = new Ajv2020({ strict: false });
    const validate = ajv.compile(schema);
    const manifest = readPortableJson('plugin.json');
    expect(validate(manifest)).toBe(true);
    expect(validate.errors ?? null).toBeNull();
  });

  // @req FR:ai-plugin/plugin.metadata
  // @req FR:ai-plugin/plugin.metadata
  it('copies package metadata into both manifests', () => {
    const input: PackageMeta = {
      name: '@acme/tool',
      version: '1.2.3',
      description: 'Tool',
      author: 'Acme Corp <dev@acme.test> (https://acme.test)',
      homepage: 'https://acme.test',
      repository: { type: 'git', url: 'git+https://github.com/acme/tool.git' },
      license: 'MIT',
      keywords: ['a', 'b'],
    };
    const expected = {
      description: 'Tool',
      author: { name: 'Acme Corp', email: 'dev@acme.test', url: 'https://acme.test' },
      homepage: 'https://acme.test',
      repository: 'https://github.com/acme/tool',
      license: 'MIT',
      keywords: ['a', 'b'],
    };
    expect(buildClaudeManifest(input)).toMatchObject({ name: PLUGIN_NAME, version: '1.2.3', ...expected });
    expect(buildPortableManifest(input)).toMatchObject({ name: PLUGIN_NAME, version: '1.2.3', ...expected });
  });

  // @req FR:ai-plugin/plugin.min-version
  it('declares the minimum package version as its own major.minor.0', () => {
    expect(minCatalystVersion('0.3.0-dev')).toBe('0.3.0');
    expect(minCatalystVersion('0.3.7')).toBe('0.3.0');
    expect(minCatalystVersion('1.4.2')).toBe('1.4.0');
    expect(buildClaudeManifest({ name: 'x', version: '0.3.7' })).toMatchObject({
      metadata: { minCatalystVersion: '0.3.0' },
    });
  });

  // @req FR:ai-plugin/plugin.min-version
  it('declares a minimum the real payload bootstrap can read back', () => {
    expect(readJson('.claude-plugin/plugin.json').metadata.minCatalystVersion)
      .toBe(minCatalystVersion(PACKAGE_JSON.version));
  });

  // @req FR:ai-plugin/plugin.publish
  it('publishes the Claude plugin, the portable payload, and the CLI in one package', () => {
    for (const entry of ['.claude-plugin', 'agents', 'skills', 'scripts/bootstrap.js', 'agent-plugin', 'ai', 'launchers']) {
      expect(PACKAGE_JSON.files).toContain(entry);
    }
    expect(PACKAGE_JSON.bin['catalyst-bootstrap']).toBe('./launchers/catalyst-bootstrap.js');
    expect(fs.existsSync(path.join(ROOT, 'launchers/catalyst-bootstrap.js'))).toBe(true);
  });

  // claude.ai, Cowork, and organization sync reject a plugin whose root has a
  // bin/ directory; the bin field may point anywhere else.
  // @req FR:ai-plugin/plugin.no-bin
  it('has no bin/ directory and keeps the launchers in launchers/', () => {
    expect(PACKAGE_JSON.files).not.toContain('bin');
    expect(fs.existsSync(path.join(ROOT, 'bin'))).toBe(false);
    for (const target of Object.values(PACKAGE_JSON.bin as Record<string, string>)) {
      expect(target.startsWith('./launchers/')).toBe(true);
    }
  });
});

describe('marketplace', () => {
  const marketplace = buildMarketplace(readPackageMeta(path.join(ROOT, 'package.json'))) as any;

  // @req FR:ai-plugin/plugin.marketplace
  // @req FR:ai-plugin/plugin.marketplace.name
  it('is named xerilium with an owner', () => {
    expect(marketplace.name).toBe('xerilium');
    expect(marketplace.owner?.name).toBeTruthy();
  });

  // @req FR:ai-plugin/plugin.marketplace.source
  it('sources the one npm package', () => {
    expect(marketplace.plugins).toHaveLength(1);
    expect(marketplace.plugins[0]).toMatchObject({
      name: PLUGIN_NAME,
      source: { source: 'npm', package: PACKAGE_JSON.name },
    });
  });

  // plugin.json is the only place a version is declared; setting both makes
  // Claude Code silently prefer the manifest and the validator warn.
  // @req FR:ai-plugin/plugin.marketplace.version
  it('declares no version on the entry', () => {
    expect(marketplace.plugins[0]).not.toHaveProperty('version');
    expect(buildClaudeManifest(meta)).toHaveProperty('version');
  });
});

describe('ai-plugins listing', () => {
  let repo: string;
  const dir = () => path.join(repo, 'catalyst');
  const marketplace = () => JSON.parse(fs.readFileSync(path.join(repo, '.claude-plugin/marketplace.json'), 'utf8'));
  const readme = () => fs.readFileSync(path.join(dir(), 'README.md'), 'utf8');
  const other = { name: 'other', source: { source: 'npm', package: '@xerilium/other' } };

  beforeAll(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'catalyst-listing-'));
    // A repository holding another plugin, a root README, and a stale earlier Catalyst file
    fs.mkdirSync(path.join(repo, '.claude-plugin'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, '.claude-plugin/marketplace.json'),
      JSON.stringify({ name: 'xerilium', owner: { name: 'Owner' }, plugins: [other, { name: PLUGIN_NAME, old: true }] }),
    );
    fs.writeFileSync(path.join(repo, 'README.md'), 'hand-written');
    fs.mkdirSync(path.join(repo, 'other'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'other/plugin.json'), 'other plugin');
    fs.mkdirSync(path.join(dir(), 'skills/catalyst-retired'), { recursive: true });
    fs.writeFileSync(path.join(dir(), 'skills/catalyst-retired/SKILL.md'), 'old');
    publishListing({ sourceDir: SOURCE_DIR, repoDir: repo, meta });
  });

  // @req FR:ai-plugin/plugin.listing
  // @req FR:ai-plugin/plugin.listing.payload
  it('writes the portable payload to catalyst/', () => {
    expect(listFiles(path.join(dir(), 'skills'))).toEqual(
      templateNames.map((n) => `${PORTABLE_PREFIX}${n}/SKILL.md`).sort(),
    );
    expect(listFiles(path.join(dir(), PORTABLE_AGENTS_DIR))).toEqual(
      agentNames.map((n) => `${PORTABLE_PREFIX}${n}.agent.md`).sort(),
    );
    expect(fs.existsSync(path.join(repo, 'plugin.json'))).toBe(false);
  });

  // @req FR:ai-plugin/plugin.listing.version
  // @req FR:ai-plugin/plugin.valid
  it('declares the released version in a schema-valid plugin.json', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir(), 'plugin.json'), 'utf8'));
    const validate = new Ajv2020({ strict: false }).compile(
      JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/agent-plugins/plugin.schema.json'), 'utf8')),
    );
    expect(validate(manifest)).toBe(true);
    expect(manifest.version).toBe(meta.version);
  });

  // @req FR:ai-plugin/plugin.marketplace.upsert
  it('replaces only the catalyst entry and keeps the name, owner, and other plugins', () => {
    const m = marketplace();
    expect(m.name).toBe('xerilium');
    expect(m.owner).toEqual({ name: 'Owner' });
    expect(m.plugins).toHaveLength(2);
    expect(m.plugins[0]).toEqual(other);
    expect(m.plugins[1]).toMatchObject({ name: PLUGIN_NAME, source: { source: 'npm', package: PACKAGE_JSON.name } });
    expect(m.plugins[1]).not.toHaveProperty('old');
  });

  // @req FR:ai-plugin/plugin.marketplace.upsert
  it('creates the listing when the repository has none', () => {
    const fresh = fs.mkdtempSync(path.join(os.tmpdir(), 'catalyst-listing-'));
    publishListing({ sourceDir: SOURCE_DIR, repoDir: fresh, meta });
    const m = JSON.parse(fs.readFileSync(path.join(fresh, '.claude-plugin/marketplace.json'), 'utf8'));
    expect(m.name).toBe('xerilium');
    expect(m.plugins.map((p: { name: string }) => p.name)).toEqual([PLUGIN_NAME]);
  });

  // @req FR:ai-plugin/plugin.marketplace.version
  it('keeps the Claude entry version-less', () => {
    expect(marketplace().plugins[1]).not.toHaveProperty('version');
  });

  // @req FR:ai-plugin/plugin.listing.replace
  it('removes stale files from catalyst/', () => {
    expect(fs.existsSync(path.join(dir(), 'skills/catalyst-retired'))).toBe(false);
  });

  // @req FR:ai-plugin/plugin.listing.scope
  it('leaves the root README and other plugins untouched', () => {
    expect(fs.readFileSync(path.join(repo, 'README.md'), 'utf8')).toBe('hand-written');
    expect(fs.readFileSync(path.join(repo, 'other/plugin.json'), 'utf8')).toBe('other plugin');
  });

  // @req FR:ai-plugin/plugin.listing
  // @req FR:ai-plugin/plugin.listing.scope
  it('publishes a second plugin as a flat sibling without touching the first', () => {
    const before = fs.readFileSync(path.join(dir(), 'plugin.json'), 'utf8');
    publishListing({ sourceDir: SOURCE_DIR, repoDir: repo, meta, pluginName: 'catalyst-foo' });
    expect(fs.readFileSync(path.join(dir(), 'plugin.json'), 'utf8')).toBe(before);
    expect(fs.existsSync(path.join(repo, 'catalyst-foo/plugin.json'))).toBe(true);
    expect(fs.existsSync(path.join(dir(), 'catalyst-foo'))).toBe(false);
    expect(JSON.parse(fs.readFileSync(path.join(repo, 'catalyst-foo/plugin.json'), 'utf8')).name).toBe('catalyst-foo');
    expect(marketplace().plugins.map((p: { name: string }) => p.name)).toEqual(['other', PLUGIN_NAME, 'catalyst-foo']);
  });

  // @req FR:ai-plugin/plugin.listing.name
  it.each(['', '.', '..', 'a/b', '../x', '.claude-plugin', 'Catalyst'])('rejects the plugin name %j', (name) => {
    expect(() => assertPluginFolder(name)).toThrow(/single folder name/);
    expect(() => publishListing({ sourceDir: SOURCE_DIR, repoDir: repo, meta, pluginName: name })).toThrow();
  });

  // @req FR:ai-plugin/plugin.listing.readme
  it('writes catalyst/README.md with the name and version', () => {
    expect(readme()).toContain('Catalyst');
    expect(readme()).toContain(`Version ${meta.version}.`);
    expect(readme()).not.toMatch(/no version|latest release/i);
  });

  // @req FR:ai-plugin/plugin.listing.readme.agent-plugins
  it('gives Agent Plugins install steps', () => {
    expect(readme()).toContain('Agent Plugins');
    expect(readme()).toContain('xerilium/ai-plugins');
  });

  // @req FR:ai-plugin/plugin.listing.readme.claude
  it('gives Claude Code install steps', () => {
    expect(readme()).toContain(`claude plugin install ${PLUGIN_NAME}@xerilium`);
  });
});

describe('architecture constraints', () => {
  // @req FR:ai-plugin/skills.generate
  it('generates every artifact from the templates and nothing else', () => {
    expect(listFiles(claudeOut).filter((f) => !f.startsWith(`${PORTABLE_DIR}/`))).toEqual(
      [
        '.claude-plugin/plugin.json',
        'ai/plugin/bootstrap.js',
        BOOTSTRAP_SCRIPT,
        ...agentNames.map((n) => `agents/${n}.md`),
        ...templateNames.map((n) => `skills/${n}/SKILL.md`),
      ].sort(),
    );
    expect(listFiles(path.join(out, PORTABLE_DIR))).toEqual(
      [
        'plugin.json',
        ...agentNames.map((n) => `${PORTABLE_AGENTS_DIR}/${PORTABLE_PREFIX}${n}.agent.md`),
        ...templateNames.map((n) => `skills/${PORTABLE_PREFIX}${n}/SKILL.md`),
      ].sort(),
    );
  });

  // claude.ai, Cowork, and organization sync reject a plugin with a top-level bin/.
  // @req FR:ai-plugin/plugin.no-bin
  it('puts the bootstrap copy in scripts/, never a top-level bin/', () => {
    expect(fs.existsSync(path.join(claudeOut, 'bin'))).toBe(false);
    expect(fs.readFileSync(path.join(claudeOut, BOOTSTRAP_SCRIPT), 'utf8')).toBe(BOOTSTRAP_STUB);
    expect(BOOTSTRAP_SCRIPT.startsWith('scripts/')).toBe(true);
  });
});

describe('no session hook', () => {
  // The hook installed a package into any repository the user opened and could
  // hold session start for its 300s timeout; every skill already checks.
  // @req FR:ai-plugin/skills.ensure.min-version
  it('ships no hooks and no hook mode', () => {
    expect(listFiles(claudeOut).some((f) => f.startsWith('hooks/'))).toBe(false);
    expect(readJson('.claude-plugin/plugin.json')).not.toHaveProperty('hooks');
    expect(fs.existsSync(path.join(SOURCE_DIR, 'claude-hooks'))).toBe(false);
    expect(CLAUDE_BOOTSTRAP_COMMAND).not.toContain('--hook');
  });

  // @req AC:ai-plugin/thin-skills
  it.each(templateNames)('%s reaches Catalyst resources only through node_modules', (name) => {
    for (const skill of [claudeSkill(name), portableSkill(name)]) {
      const pluginRefs = skill.match(/\$\{CLAUDE_PLUGIN_ROOT\}[^\s"`)]*/g) ?? [];
      expect(pluginRefs.every((ref) => ref === `\${CLAUDE_PLUGIN_ROOT}/${BOOTSTRAP_SCRIPT}`)).toBe(true);
      for (const ref of skill.match(/[\w@./-]*playbooks\/[\w./-]+\.md/g) ?? []) {
        expect(ref).toMatch(/node_modules\/@xerilium\/catalyst\/playbooks\//);
      }
    }
  });

  it('declares no MCP servers or always-on context', () => {
    const files = listFiles(claudeOut);
    expect(files.some((f) => /(^|\/)\.?mcp\.json$/.test(f))).toBe(false);
    expect(readJson('.claude-plugin/plugin.json')).not.toHaveProperty('mcpServers');
    expect(files.some((f) => /(^|\/)(CLAUDE|AGENTS)\.md$/.test(f))).toBe(false);
  });
});

describe('self-hosting', () => {
  let target: string;

  beforeEach(() => {
    target = fs.mkdtempSync(path.join(os.tmpdir(), 'catalyst-self-host-'));
  });

  afterEach(() => {
    fs.rmSync(target, { recursive: true, force: true });
  });

  // @req FR:ai-plugin/local.self-host
  it('copies the committed payload, replacing stale files', () => {
    fs.mkdirSync(path.join(target, 'skills/removed'), { recursive: true });
    fs.writeFileSync(path.join(target, 'skills/removed/SKILL.md'), 'stale');

    selfHost({ pluginDir: claudeOut, targetDir: target });

    expect(listFiles(target)).toEqual(
      [
        '.gitignore',
        '.claude-plugin/plugin.json',
        BOOTSTRAP_SCRIPT,
        ...agentNames.map((n) => `agents/${n}.md`),
        ...templateNames.map((n) => `skills/${n}/SKILL.md`),
      ].sort(),
    );
  });

  // @req FR:ai-plugin/local.self-host.ignored
  it('ignores itself without a root .gitignore entry', () => {
    selfHost({ pluginDir: claudeOut, targetDir: target });
    expect(fs.readFileSync(path.join(target, '.gitignore'), 'utf8').trim()).toBe('*');
    const rootIgnore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
    expect(rootIgnore).not.toContain('.claude/skills/catalyst');
  });
});
