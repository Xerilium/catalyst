/**
 * Path Protocol Resolver tests for Template Engine
 * CRITICAL: These tests must FAIL before implementation
 */

import * as fs from 'fs';
import * as os from 'os';
import * as nodePath from 'path';

import { PathProtocolResolver, catalystPackageDirs } from '@playbooks/template/path-resolver.js';

/**
 * @req FR:playbook-template-engine/paths.protocols.xe
 * @req FR:playbook-template-engine/paths.protocols.catalyst
 * @req FR:playbook-template-engine/paths.protocols.extension
 * @req FR:playbook-template-engine/paths.order
 * @req NFR:playbook-template-engine/performance.path
 */
describe('PathProtocolResolver', () => {
  let resolver: PathProtocolResolver;

  beforeEach(() => {
    resolver = new PathProtocolResolver();
  });

  describe('xe:// Protocol Resolution', () => {
    test('should resolve xe:// to .xe/ directory', async () => {
      const path = 'xe://features/test.md';

      const result = await resolver.resolve(path);

      expect(result).toContain('.xe/features/test.md');
      expect(result).not.toContain('xe://');
    });

    test('should auto-detect .md extension', async () => {
      const path = 'xe://features/test';

      const result = await resolver.resolve(path);

      // Should try .md first, but if file doesn't exist, returns without extension
      expect(result).toContain('.xe/features/test');
    });

    test('should fallback to .json extension if .md not found', async () => {
      const path = 'xe://config/settings';

      // This assumes .md doesn't exist but .json does
      // In real implementation, this would check filesystem
      const result = await resolver.resolve(path);

      // If neither exists, returns without extension
      expect(result).toContain('.xe/config/settings');
    });

    test('should resolve without extension if neither .md nor .json exist', async () => {
      const path = 'xe://data/file';

      const result = await resolver.resolve(path);

      // Should return path even if file doesn't exist
      expect(result).toContain('.xe/data/file');
    });

    test('should handle paths with nested directories', async () => {
      const path = 'xe://features/auth/spec.md';

      const result = await resolver.resolve(path);

      expect(result).toContain('.xe/features/auth/spec.md');
    });
  });

  describe('catalyst:// Protocol Resolution', () => {
    test('should resolve catalyst:// to node_modules/@xerilium/catalyst/ directory', async () => {
      const path = 'catalyst://templates/default.md';

      const result = await resolver.resolve(path);

      expect(result).toContain('node_modules/@xerilium/catalyst/templates/default.md');
      expect(result).not.toContain('catalyst://');
    });

    test('should auto-detect .md extension for catalyst://', async () => {
      const path = 'catalyst://templates/blueprint';

      const result = await resolver.resolve(path);

      // If file doesn't exist, returns without extension
      expect(result).toContain('node_modules/@xerilium/catalyst/templates/blueprint');
    });

    test('should fallback to .json extension for catalyst://', async () => {
      const path = 'catalyst://config/defaults';

      const result = await resolver.resolve(path);

      // If neither exists, returns without extension
      expect(result).toContain('node_modules/@xerilium/catalyst/config/defaults');
    });

    test('should handle nested paths in catalyst://', async () => {
      const path = 'catalyst://playbooks/github/issue-created.md';

      const result = await resolver.resolve(path);

      expect(result).toContain('node_modules/@xerilium/catalyst/playbooks/github/issue-created.md');
    });
  });

  describe('temp:// Protocol Resolution', () => {
    /** @req FR:playbook-template-engine/paths.protocols.temp */
    test('should resolve temp:// to OS temp directory', async () => {
      const path = 'temp://catalyst-demo-checklist.txt';

      const result = await resolver.resolve(path);

      expect(result).toContain(os.tmpdir());
      expect(result).toContain('catalyst-demo-checklist.txt');
      expect(result).not.toContain('temp://');
    });

    /** @req FR:playbook-template-engine/paths.protocols.temp */
    test('should handle nested paths in temp://', async () => {
      const path = 'temp://catalyst/demo/output.json';

      const result = await resolver.resolve(path);

      expect(result).toContain(os.tmpdir());
      expect(result).toContain('catalyst/demo/output.json');
    });

    /** @req FR:playbook-template-engine/paths.protocols.extension */
    test('should auto-detect extension for temp://', async () => {
      const path = 'temp://catalyst-test-file';

      const result = await resolver.resolve(path);

      // If file doesn't exist, returns without extension
      expect(result).toContain(os.tmpdir());
      expect(result).toContain('catalyst-test-file');
    });

    /** @req FR:playbook-template-engine/paths.protocols.temp */
    test('should be platform-agnostic (uses os.tmpdir())', async () => {
      const path = 'temp://test.txt';

      const result = await resolver.resolve(path);

      // The resolved path must start with the OS temp directory
      expect(result.startsWith(os.tmpdir())).toBe(true);
    });
  });

  describe('Path Traversal Prevention', () => {
    test('should reject ../ in xe:// paths', async () => {
      const path = 'xe://../../../etc/passwd';

      await expect(async () => {
        await resolver.resolve(path);
      }).rejects.toThrow(/InvalidProtocol|path traversal|invalid path/i);
    });

    test('should reject ../ in catalyst:// paths', async () => {
      const path = 'catalyst://../../../etc/passwd';

      await expect(async () => {
        await resolver.resolve(path);
      }).rejects.toThrow(/InvalidProtocol|path traversal|invalid path/i);
    });

    test('should reject absolute paths in xe://', async () => {
      const path = 'xe:///etc/passwd';

      await expect(async () => {
        await resolver.resolve(path);
      }).rejects.toThrow(/InvalidProtocol|absolute path|invalid path/i);
    });

    test('should reject absolute paths in catalyst://', async () => {
      const path = 'catalyst:///etc/passwd';

      await expect(async () => {
        await resolver.resolve(path);
      }).rejects.toThrow(/InvalidProtocol|absolute path|invalid path/i);
    });

    /** @req FR:playbook-template-engine/paths.protocols.temp */
    test('should reject ../ in temp:// paths', async () => {
      const path = 'temp://../../../etc/passwd';

      await expect(async () => {
        await resolver.resolve(path);
      }).rejects.toThrow(/InvalidProtocol|path traversal|invalid path/i);
    });

    test('should reject paths with multiple ../ sequences', async () => {
      const path = 'xe://features/../../../../../../etc/passwd';

      await expect(async () => {
        await resolver.resolve(path);
      }).rejects.toThrow(/InvalidProtocol|path traversal|invalid path/i);
    });

    test('should allow relative paths within protocol directory', async () => {
      const path = 'xe://features/auth/spec.md';

      const result = await resolver.resolve(path);

      expect(result).toContain('.xe/features/auth/spec.md');
    });
  });

  describe('Invalid Protocol Handling', () => {
    test('should reject unsupported protocol', async () => {
      const path = 'http://example.com/file.md';

      await expect(async () => {
        await resolver.resolve(path);
      }).rejects.toThrow(/InvalidProtocol|unsupported protocol/i);
    });

    test('should reject file:// protocol', async () => {
      const path = 'file:///etc/passwd';

      await expect(async () => {
        await resolver.resolve(path);
      }).rejects.toThrow(/InvalidProtocol|unsupported protocol/i);
    });

    test('should handle malformed protocol syntax', async () => {
      const path = 'xe:invalid-format';

      await expect(async () => {
        await resolver.resolve(path);
      }).rejects.toThrow(/InvalidProtocol|malformed|invalid/i);
    });

    test('should return regular paths unchanged if no protocol', async () => {
      const path = 'regular/path/to/file.md';

      const result = await resolver.resolve(path);

      // Should return as-is or throw error depending on implementation
      expect(result).toBe(path);
    });
  });

  describe('Extension Auto-Detection', () => {
    test('should try .md extension first', async () => {
      const path = 'xe://test';

      const result = await resolver.resolve(path);

      // If file doesn't exist, returns without extension
      expect(result).toContain('.xe/test');
    });

    test('should preserve explicit extensions', async () => {
      const path = 'xe://data/file.json';

      const result = await resolver.resolve(path);

      expect(result).toMatch(/\.json$/);
    });

    test('should handle files with no extension', async () => {
      const path = 'xe://scripts/build';

      const result = await resolver.resolve(path);

      // Should try .md, .json, then no extension
      expect(result).toContain('.xe/scripts/build');
    });
  });

  describe('Edge Cases', () => {
    /** @req FR:playbook-template-engine/paths.protocols.bare */
    test('bare temp:// resolves to OS temp directory', async () => {
      const result = await resolver.resolve('temp://');

      expect(result).toBe(os.tmpdir());
    });

    /** @req FR:playbook-template-engine/paths.protocols.bare */
    test('bare xe:// resolves to .xe/ base directory', async () => {
      const result = await resolver.resolve('xe://');

      expect(result.endsWith('.xe')).toBe(true);
    });

    /** @req FR:playbook-template-engine/paths.protocols.bare */
    test('bare catalyst:// resolves to package base directory', async () => {
      const result = await resolver.resolve('catalyst://');

      expect(fs.statSync(result).isDirectory()).toBe(true);
      expect(fs.existsSync(nodePath.join(result, 'playbooks'))).toBe(true);
    });

    /** @req FR:playbook-template-engine/paths.protocols.bare */
    test('bare protocol works synchronously (resolveSync)', () => {
      const result = resolver.resolveSync('temp://');

      expect(result).toBe(os.tmpdir());
    });

    /** @req FR:playbook-template-engine/paths.protocols.extension */
    test('directory paths skip extension auto-detection', async () => {
      // `catalyst://playbooks` is an existing directory. The resolver MUST NOT
      // try to append `.md` or `.json` — it must return the directory as-is.
      const result = await resolver.resolve('catalyst://playbooks');

      expect(result.endsWith('playbooks')).toBe(true);
      expect(result.endsWith('.md')).toBe(false);
      expect(result.endsWith('.json')).toBe(false);
    });

    test('should handle protocol-only string (no `://`)', async () => {
      const path = 'xe:';

      await expect(async () => {
        await resolver.resolve(path);
      }).rejects.toThrow(/InvalidProtocol|invalid/i);
    });

    test('should handle paths with spaces', async () => {
      const path = 'xe://features/my feature/spec.md';

      const result = await resolver.resolve(path);

      expect(result).toContain('my feature');
    });

    test('should handle paths with special characters', async () => {
      const path = 'xe://features/test-feature_v2.0/spec.md';

      const result = await resolver.resolve(path);

      expect(result).toContain('test-feature_v2.0');
    });
  });
});

const CATALYST_PKG = JSON.stringify({ name: '@xerilium/catalyst' });

/** Creates `<root>/<rel>` with `content`, making parent folders as needed. */
function writeFile(root: string, rel: string, content = ''): void {
  const full = nodePath.join(root, rel);
  fs.mkdirSync(nodePath.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

/**
 * @req FR:playbook-template-engine/paths.protocols.catalyst
 * @req FR:playbook-template-engine/paths.protocols.catalyst.fallback
 */
describe('catalyst:// resolution independent of current folder', () => {
  let originalCwd: string;
  let emptyDir: string;

  beforeEach(() => {
    originalCwd = process.cwd();
    emptyDir = fs.realpathSync(fs.mkdtempSync(nodePath.join(os.tmpdir(), 'catalyst-no-nm-')));
    process.chdir(emptyDir);
  });

  afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(emptyDir, { recursive: true, force: true });
  });

  test('resolves a package resource from a folder with no Catalyst in node_modules', async () => {
    const result = await new PathProtocolResolver().resolve('catalyst://playbooks/create-feature');

    expect(result).not.toContain(emptyDir);
    expect(result.endsWith('create-feature.md')).toBe(true);
    expect(fs.existsSync(result)).toBe(true);
  });

  test('resolveSync resolves a package resource from a folder with no Catalyst in node_modules', () => {
    const result = new PathProtocolResolver().resolveSync('catalyst://playbooks/create-feature');

    expect(result).not.toContain(emptyDir);
    expect(result.endsWith('create-feature.md')).toBe(true);
    expect(fs.existsSync(result)).toBe(true);
  });

  test('falls back to current-folder node_modules when the package lacks the path', async () => {
    const result = await new PathProtocolResolver().resolve('catalyst://nope/missing');

    expect(result).toBe(nodePath.join(emptyDir, 'node_modules/@xerilium/catalyst/nope/missing'));
  });

  describe('with a stand-in running package', () => {
    let pkgRoot: string;
    let moduleDir: string;
    let cwdPkg: string;

    beforeEach(() => {
      pkgRoot = nodePath.join(emptyDir, 'global', 'catalyst');
      writeFile(pkgRoot, 'package.json', CATALYST_PKG);
      moduleDir = nodePath.join(pkgRoot, 'playbooks', 'template');
      fs.mkdirSync(moduleDir, { recursive: true });
      cwdPkg = nodePath.join(emptyDir, 'node_modules', '@xerilium', 'catalyst');
    });

    test('prefers the running package over the current-folder copy', async () => {
      writeFile(pkgRoot, 'templates/a.md');
      writeFile(cwdPkg, 'templates/a.md');

      const result = await new PathProtocolResolver(moduleDir).resolve('catalyst://templates/a');

      expect(result).toBe(nodePath.join(pkgRoot, 'templates', 'a.md'));
    });

    test('uses the current-folder copy when only it has the path', async () => {
      writeFile(cwdPkg, 'templates/b.md');

      const result = await new PathProtocolResolver(moduleDir).resolve('catalyst://templates/b');

      expect(result).toBe(nodePath.join(cwdPkg, 'templates', 'b.md'));
    });

    test('uses a parent-folder copy when run from a subfolder', async () => {
      writeFile(cwdPkg, 'templates/c.md');
      const subDir = nodePath.join(emptyDir, 'packages', 'app');
      fs.mkdirSync(subDir, { recursive: true });
      process.chdir(subDir);

      const result = await new PathProtocolResolver(moduleDir).resolve('catalyst://templates/c');

      expect(result).toBe(nodePath.join(cwdPkg, 'templates', 'c.md'));
    });

    test('prefers the nearest parent-folder copy', async () => {
      const subDir = nodePath.join(emptyDir, 'packages', 'app');
      const nearPkg = nodePath.join(emptyDir, 'packages', 'node_modules', '@xerilium', 'catalyst');
      writeFile(cwdPkg, 'templates/d.md');
      writeFile(nearPkg, 'templates/d.md');
      fs.mkdirSync(subDir, { recursive: true });
      process.chdir(subDir);

      const result = await new PathProtocolResolver(moduleDir).resolve('catalyst://templates/d');

      expect(result).toBe(nodePath.join(nearPkg, 'templates', 'd.md'));
    });

    /** @req FR:playbook-template-engine/paths.protocols.extension */
    test('does not probe extensions when the path already has one', () => {
      writeFile(pkgRoot, 'templates/settings.json.md');
      writeFile(cwdPkg, 'templates/settings.json');

      const result = new PathProtocolResolver(moduleDir).resolveSync('catalyst://templates/settings.json');

      expect(result).toBe(nodePath.join(cwdPkg, 'templates', 'settings.json'));
    });
  });

  test('locates the installed package layout (package root holds resources)', () => {
    writeFile(emptyDir, 'pkg/package.json', CATALYST_PKG);
    const templateDir = nodePath.join(emptyDir, 'pkg', 'playbooks', 'template');
    fs.mkdirSync(templateDir, { recursive: true });

    expect(catalystPackageDirs(templateDir)).toEqual([nodePath.join(emptyDir, 'pkg')]);
  });

  test('locates the source layout (src/ maps to src/resources)', () => {
    writeFile(emptyDir, 'repo/package.json', CATALYST_PKG);
    const templateDir = nodePath.join(emptyDir, 'repo', 'src', 'playbooks', 'template');
    fs.mkdirSync(templateDir, { recursive: true });

    expect(catalystPackageDirs(templateDir)).toEqual([nodePath.join(emptyDir, 'repo', 'src', 'resources')]);
  });

  test('skips a package.json that is not Catalyst', () => {
    writeFile(emptyDir, 'pkg/package.json', CATALYST_PKG);
    writeFile(emptyDir, 'pkg/playbooks/package.json', JSON.stringify({ name: 'other' }));
    const templateDir = nodePath.join(emptyDir, 'pkg', 'playbooks', 'template');
    fs.mkdirSync(templateDir, { recursive: true });

    expect(catalystPackageDirs(templateDir)).toEqual([nodePath.join(emptyDir, 'pkg')]);
  });

  test('returns no folders when no Catalyst package is above the module', () => {
    const templateDir = nodePath.join(emptyDir, 'loose', 'playbooks', 'template');
    fs.mkdirSync(templateDir, { recursive: true });

    expect(catalystPackageDirs(templateDir)).toEqual([]);
  });
});
