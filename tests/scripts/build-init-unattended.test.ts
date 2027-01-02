/**
 * @req FR:devops-build/build.local-install.unattended
 *
 * Runs the exact `catalyst init` flags from scripts/build.ts through the real
 * engine with a prompter that records every question, so a new init prompt or
 * a changed guard shows up as a question asked.
 */

import * as fs from "fs";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import * as path from "path";
import { Engine } from "../../src/playbooks/engine/engine.js";
import { PlaybookProvider } from "../../src/playbooks/registry/playbook-provider.js";
import { StatePersistence } from "../../src/playbooks/persistence/state-persistence.js";
import type {
  CheckpointPrompter,
  CheckpointPromptConfig,
  CheckpointResponse,
} from "../../src/playbooks/engine/checkpoint-prompter.js";
import { fileURLToPath as toFilePath } from 'url';
const TEST_DIR = toFilePath(new URL('.', import.meta.url)).replace(/[\\/]$/, '');

const ROOT = path.resolve(TEST_DIR, "../..");
const INIT = path.join(ROOT, "src/resources/cli-commands/init.yaml");
const source = fs.readFileSync(path.join(ROOT, "scripts/build.ts"), "utf8");
const initCall = source.slice(
  source.indexOf("Running catalyst init"),
  source.indexOf("Self-hosting AI plugin"),
);

/** The `--name value` flags build.ts passes to `catalyst init`. */
function buildInitInputs(): Record<string, string> {
  const command = initCall.match(/launchers\/catalyst\.js init ([^'"`]*)/);
  if (!command) throw new Error("build.ts no longer runs catalyst init");
  const inputs: Record<string, string> = {};
  const flags = command[1].trim().split(/\s+/);
  for (let i = 0; i < flags.length; i += 2) {
    inputs[flags[i].replace(/^--/, "")] = flags[i + 1];
  }
  return inputs;
}

class RecordingPrompter implements CheckpointPrompter {
  asked: string[] = [];
  async prompt(config: CheckpointPromptConfig): Promise<CheckpointResponse> {
    this.asked.push(config.message);
    const key =
      config.options.find((o) => o.key === "manual")?.key ??
      config.defaultKey ??
      config.options[0].key;
    return { selected: key, value: key, hasTextInput: false };
  }
}

let dir: string;
let cwd: string;
let savedPath: string | undefined;

beforeEach(() => {
  PlaybookProvider.resetInstance();
  dir = mkdtempSync(path.join(tmpdir(), "build-init-"));
  fs.mkdirSync(path.join(dir, "node_modules/@xerilium/catalyst"), {
    recursive: true,
  });
  fs.symlinkSync(
    path.join(ROOT, "src/resources/playbooks"),
    path.join(dir, "node_modules/@xerilium/catalyst/playbooks"),
  );
  cwd = process.cwd();
  savedPath = process.env.PATH;
  // No claude or gh on PATH, so nothing real runs
  process.env.PATH = [path.dirname(process.execPath), "/usr/bin", "/bin"].join(
    path.delimiter,
  );
  process.chdir(dir);
});

afterEach(() => {
  process.chdir(cwd);
  process.env.PATH = savedPath;
  rmSync(dir, { recursive: true, force: true });
});

describe("build runs catalyst init unattended", () => {
  it("asks no question with the flags the build passes", async () => {
    const inputs = buildInitInputs();
    expect(Object.keys(inputs).length).toBeGreaterThan(0);

    const prompter = new RecordingPrompter();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const playbook = await PlaybookProvider.getInstance().loadPlaybook(INIT);
      await new Engine(
        undefined,
        new StatePersistence(path.join(dir, ".xe/runs")),
        undefined,
        undefined,
        prompter,
      ).run(playbook, inputs);
    } finally {
      log.mockRestore();
    }
    expect(prompter.asked).toEqual([]);
  });

  it("closes stdin for init", () => {
    expect(initCall).toMatch(/stdio:\s*\['ignore'/);
    expect(initCall).not.toContain("stdio: 'inherit'");
  });
});
