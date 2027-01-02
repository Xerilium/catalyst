/**
 * The built package is an ES module package whose binaries load under plain Node.
 *
 * Requires `pnpm run build`; skipped when the output is absent.
 */

import { spawn, spawnSync } from "child_process";
import { pathToFileURL } from 'url';
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath as toFilePath } from 'url';
const TEST_DIR = toFilePath(new URL('.', import.meta.url)).replace(/[\\/]$/, '');

const ROOT = path.join(TEST_DIR, "../../..");
const DIST = path.join(ROOT, "dist");
const describeBuilt = fs.existsSync(path.join(DIST, "cli", "index.js")) ? describe : describe.skip;
const read = (file: string): string => fs.readFileSync(path.join(DIST, file), "utf8");

/** Run a packed launcher with no loader flags and no test-runner environment. */
function launch(name: string, ...args: string[]) {
  return spawnSync(process.execPath, [path.join(DIST, "launchers", name), ...args], {
    cwd: ROOT,
    encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NO_COLOR: "1" },
  });
}

describeBuilt("built package module format", () => {
  /** @req FR:devops-build/build.compile.esm */
  it("ships ES modules", () => {
    expect(JSON.parse(read("package.json")).type).toBe("module");
    for (const file of ["cli/index.js", "ai/plugin/bootstrap.js", "playbooks/registry/playbook-provider.js"]) {
      expect(read(file)).toMatch(/^import /m);
      expect(read(file)).not.toMatch(/^(exports\.|Object\.defineProperty\(exports)/m);
    }
  });

  /** @req FR:devops-build/build.layout.bins */
  it.each([
    ["catalyst.js", ["--version"]],
    ["catalyst.js", ["--help"]],
    ["catalyst-bootstrap.js", []],
  ])("runs %s %j under plain Node", (name, args) => {
    const result = launch(name, ...args);
    expect(result.stderr).not.toMatch(/SyntaxError|ERR_[A-Z_]+|ReferenceError|TypeError/);
    expect(result.status).toBe(0);
  });

  /**
   * `catalyst-github` has no CLI behind it (removed before this change), so it
   * can only prove that the launcher itself loads and reports that.
   *
   * @req FR:devops-build/build.layout.bins
   */
  it("loads catalyst-github.js under plain Node", () => {
    const result = launch("catalyst-github.js", "--help");
    expect(result.stderr).toContain("catalyst-github CLI not found");
    expect(result.stderr).not.toMatch(/SyntaxError|ERR_[A-Z_]+|ReferenceError/);
  });

  /** Node, unlike the test runner, throws on a module cycle read too early. */
  /** @req FR:devops-build/build.compile.esm */
  it("loads every playbook module first under plain Node", async () => {
    const files = ["actions", "engine", "registry", "types", "yaml"].flatMap((dir) =>
      fs
        .readdirSync(path.join(DIST, "playbooks", dir), { recursive: true, encoding: "utf8" })
        .filter((file) => file.endsWith(".js"))
        .map((file) => path.join(DIST, "playbooks", dir, file)),
    );
    const load = (file: string) =>
      new Promise<string>((done) => {
        const child = spawn(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(pathToFileURL(file).href)})`]);
        child.on("close", (code) => done(code === 0 ? "" : path.relative(DIST, file)));
      });
    const failed: string[] = [];
    for (let i = 0; i < files.length; i += 8) {
      failed.push(...(await Promise.all(files.slice(i, i + 8).map(load))).filter(Boolean));
    }
    expect(files.length).toBeGreaterThan(0);
    expect(failed).toEqual([]);
  }, 120000);
});
