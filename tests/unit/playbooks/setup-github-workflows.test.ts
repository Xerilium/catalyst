/**
 * The Catalyst GitHub workflow setup: opt in only, on the repository's own runner, with no secret to create.
 * Runs the real playbook with a prompter that records each question.
 */

import * as fs from "fs";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import * as path from "path";
import { Engine } from "../../../src/playbooks/engine/engine.js";
import { PlaybookProvider } from "../../../src/playbooks/registry/playbook-provider.js";
import { StatePersistence } from "../../../src/playbooks/persistence/state-persistence.js";
import type { CheckpointPrompter, CheckpointPromptConfig, CheckpointResponse } from "../../../src/playbooks/engine/checkpoint-prompter.js";
import { fileURLToPath as toFilePath } from 'url';
const TEST_DIR = toFilePath(new URL('.', import.meta.url)).replace(/[\\/]$/, '');

const ROOT = path.resolve(TEST_DIR, "../../..");
const SETUP = path.join(ROOT, "src/resources/playbooks/setup-github-workflows.yaml");
const WF = ".github/workflows/catalyst-pr.yml";
const RT = ".github/workflows/catalyst-pr-retarget.yml";

class Prompter implements CheckpointPrompter {
  asked: CheckpointPromptConfig[] = [];
  constructor(private answers: (string | string[])[] = []) {}
  async prompt(config: CheckpointPromptConfig): Promise<CheckpointResponse> {
    this.asked.push(config);
    const answer = this.answers[this.asked.length - 1];
    if (config.multiSelect) {
      const keys = answer ?? (config.defaultKey ?? "").split(",").filter(Boolean);
      return { selected: keys, value: keys, hasTextInput: false };
    }
    const key = (answer as string | undefined) ?? config.defaultKey ?? config.options[0].key;
    return { selected: key, value: key, hasTextInput: false };
  }
}

let dir: string;
let cwd: string;

const write = (file: string, content: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), content);
};
const read = (file: string) => fs.readFileSync(path.join(dir, file), "utf8");
const exists = (file: string) => fs.existsSync(path.join(dir, file));
const npmProject = () => {
  write("package.json", JSON.stringify({ devDependencies: { "@xerilium/catalyst": "^0.4.0" } }));
  write("package-lock.json", "{}");
};

beforeEach(() => {
  PlaybookProvider.resetInstance();
  dir = mkdtempSync(path.join(tmpdir(), "setup-github-workflows-"));
  fs.mkdirSync(path.join(dir, "node_modules/@xerilium/catalyst"), { recursive: true });
  for (const name of ["playbooks", "templates"]) {
    fs.symlinkSync(path.join(ROOT, "src/resources", name), path.join(dir, "node_modules/@xerilium/catalyst", name));
  }
  cwd = process.cwd();
  process.chdir(dir);
});

afterEach(() => {
  process.chdir(cwd);
  rmSync(dir, { recursive: true, force: true });
});

async function setup(inputs: Record<string, unknown> = {}, answers: (string | string[])[] = []) {
  const prompter = new Prompter(answers);
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    const playbook = await PlaybookProvider.getInstance().loadPlaybook(SETUP);
    const result = await new Engine(undefined, new StatePersistence(path.join(dir, ".xe/runs")), undefined, undefined, prompter).run(playbook, inputs);
    return { asked: prompter.asked, said: log.mock.calls.map((c) => String(c[0])).join("\n"), result };
  } finally {
    log.mockRestore();
  }
}

describe("setup-github-workflows", () => {
  // @req FR:cli-init/workflows.prompt
  it("asks, and adds nothing when the answer is the default", async () => {
    npmProject();
    const { asked, said } = await setup();
    expect(asked).toHaveLength(1);
    expect(asked[0].defaultKey).toBe("none");
    expect(asked[0].options.map((o) => o.key)).toEqual(["all", "choose", "none"]);
    expect(exists(WF)).toBe(false);
    expect(exists(RT)).toBe(false);
    expect(said).toContain("catalyst init --workflows all");
  });

  // @req FR:cli-init/workflows.prompt
  // @req FR:cli-init/workflows.catalog
  it("adds every workflow when the user picks all", async () => {
    npmProject();
    const { asked } = await setup({}, ["all"]);
    expect(asked).toHaveLength(1);
    expect(read(WF)).toContain("name: Catalyst PR");
    expect(read(RT)).toContain("name: Catalyst PR Retarget");
  });

  // @req FR:cli-init/workflows.prompt.choose
  it("lists each workflow, all selected, and adds only the ones the user keeps", async () => {
    npmProject();
    const { asked } = await setup({}, ["choose", ["pr-retarget"]]);
    expect(asked).toHaveLength(2);
    expect(asked[1].multiSelect).toBe(true);
    expect(asked[1].options.map((o) => o.key)).toEqual(["pr", "pr-retarget"]);
    expect(asked[1].defaultKey).toBe("pr,pr-retarget");
    expect(exists(WF)).toBe(false);
    expect(exists(RT)).toBe(true);
  });

  // @req FR:cli-init/workflows.parameter
  it.each([
    ["none", false, false],
    ["all", true, true],
    ["pr", true, false],
    ["pr-retarget", false, true],
    ["pr, pr-retarget", true, true],
  ])("adds the workflows for workflows=%s without asking", async (workflows, pr, retarget) => {
    npmProject();
    expect((await setup({ workflows })).asked).toHaveLength(0);
    expect(exists(WF)).toBe(pr);
    expect(exists(RT)).toBe(retarget);
  });

  // @req FR:cli-init/workflows.parameter.unknown
  it("fails on an unknown workflow key and names the valid keys", async () => {
    npmProject();
    const { result } = await setup({ workflows: "pr,deploy" });
    expect(result.status).toBe("failed");
    expect(JSON.stringify(result.error)).toContain("Unknown workflow: deploy");
    expect(JSON.stringify(result.error)).toContain("pr-retarget");
    expect(exists(WF)).toBe(false);
  });

  // @req FR:cli-init/workflows.prompt.existing
  it("names an existing PR-managing workflow in the question", async () => {
    npmProject();
    write(".github/workflows/pr-lifecycle.yml", "name: PR Lifecycle\non:\n  pull_request_target:\n");
    write(".github/workflows/ci.yml", "name: CI\non:\n  pull_request:\njobs:\n  b:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n");
    const { asked } = await setup();
    expect(asked[0].context).toContain("pr-lifecycle.yml");
    expect(asked[0].context).not.toContain("ci.yml");
  });

  // @req FR:cli-init/workflows.prompt.existing
  it("names no workflow when none manages PRs", async () => {
    npmProject();
    write(".github/workflows/ci.yml", "name: CI\non:\n  pull_request:\njobs:\n  b:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n");
    expect((await setup()).asked[0].context).not.toContain("already has");
  });

  // @req FR:cli-init/workflows.node
  // @req FR:cli-init/workflows.node.silent
  it.each([
    ["has no package.json", () => undefined],
    ["has no lockfile", () => write("package.json", JSON.stringify({ dependencies: { "@xerilium/catalyst": "^0.4.0" } }))],
    ["does not depend on @xerilium/catalyst", () => { write("package.json", "{}"); write("package-lock.json", "{}"); }],
  ])("says nothing and asks nothing in a project that %s", async (_name, seed) => {
    seed();
    const { asked, said } = await setup();
    expect(asked).toHaveLength(0);
    expect(said).not.toMatch(/Workflow/);
    expect(exists(WF)).toBe(false);
  });

  // @req FR:cli-init/workflows.node.reason
  it("says why it skipped when the user asked for workflows in a project that can't use them", async () => {
    expect((await setup({ workflows: "all" })).said).toContain("Workflows: Skipped");
    expect(exists(WF)).toBe(false);
  });

  // @req FR:cli-init/workflows.keep
  // @req FR:cli-init/workflows.prompt.missing
  it("keeps workflow files that exist, offers only the missing ones, and asks nothing when all exist", async () => {
    npmProject();
    write(WF, "name: Mine\n");
    const { asked } = await setup({}, ["choose"]);
    expect(asked[1].options.map((o) => o.key)).toEqual(["pr-retarget"]);
    write(RT, "name: Mine too\n");
    expect((await setup()).asked).toHaveLength(0);
    expect((await setup({ workflows: "all" })).said).not.toContain("Commit the workflows");
    expect(read(WF)).toBe("name: Mine\n");
    expect(read(RT)).toBe("name: Mine too\n");
  });

  describe("runner", () => {
    const runsOn = (file: string) => /runs-on: \$\{\{ fromJSON\(vars\.CATALYST_RUNS_ON \|\| '(.*)'\) \}\}/.exec(read(file))![1];
    const ci = (runner: string, name = "ci") => write(`.github/workflows/${name}.yml`, `name: CI\non: push\njobs:\n  b:\n    ${runner}\n    steps:\n      - run: x\n`);

    // @req FR:cli-init/workflows.runner
    it("defaults to ubuntu-latest when no workflow names a runner", async () => {
      npmProject();
      await setup({ workflows: "all" });
      expect(runsOn(WF)).toBe('"ubuntu-latest"');
      expect(runsOn(RT)).toBe('"ubuntu-latest"');
    });

    // @req FR:cli-init/workflows.runner
    it.each([
      ["a flow list", "runs-on: [self-hosted, linux]", '["self-hosted","linux"]'],
      ["a block list", "runs-on:\n      - self-hosted\n      - x64", '["self-hosted","x64"]'],
      ["a custom label", "runs-on: 'my-runners'  # ours", '"my-runners"'],
      ["a GitHub-hosted label", "runs-on: windows-latest", '"windows-latest"'],
    ])("uses the runner every workflow uses, from %s", async (_name, line, expected) => {
      npmProject();
      ci(line);
      await setup({ workflows: "all" });
      expect(runsOn(WF)).toBe(expected);
      expect(runsOn(RT)).toBe(expected);
    });

    // @req FR:cli-init/workflows.runner
    it("uses the runner the workflows use most", async () => {
      npmProject();
      ci("runs-on: [self-hosted]", "a");
      ci("runs-on: windows-latest", "b");
      ci("runs-on: windows-latest", "c");
      await setup({ workflows: "all" });
      expect(runsOn(WF)).toBe('"windows-latest"');
    });

    // @req FR:cli-init/workflows.runner
    it("uses ubuntu-latest when no runner is used most", async () => {
      npmProject();
      ci("runs-on: [self-hosted]", "a");
      ci("runs-on: windows-latest", "b");
      await setup({ workflows: "all" });
      expect(runsOn(WF)).toBe('"ubuntu-latest"');
    });

    // @req FR:cli-init/workflows.runner.literal
    it("ignores a runner given by an expression", async () => {
      npmProject();
      ci("runs-on: ${{ matrix.os }}");
      await setup({ workflows: "all" });
      expect(runsOn(WF)).toBe('"ubuntu-latest"');
    });

    // @req FR:cli-init/workflows.runner.own
    it("ignores the Catalyst workflows' own runner", async () => {
      npmProject();
      write(WF, "on: push\njobs:\n  b:\n    runs-on: [self-hosted]\n");
      await setup({ workflows: "all" });
      expect(runsOn(RT)).toBe('"ubuntu-latest"');
    });
  });

  // @req FR:cli-init/workflows.no-secret
  it("tells the user no secret is necessary", async () => {
    npmProject();
    const { said } = await setup({ workflows: "all" });
    expect(said).toContain("No secret is necessary");
    expect(said).not.toMatch(/Add it under/);
  });
});
