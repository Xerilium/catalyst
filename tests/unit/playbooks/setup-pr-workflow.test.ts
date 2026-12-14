/**
 * The PR workflow install: opt in only, on the repository's own runner, with no secret to create.
 * Runs the real playbook with a prompter that records each question.
 */

import * as fs from "fs";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import * as path from "path";
import { Engine } from "../../../src/playbooks/engine/engine";
import { PlaybookProvider } from "../../../src/playbooks/registry/playbook-provider";
import { StatePersistence } from "../../../src/playbooks/persistence/state-persistence";
import type { CheckpointPrompter, CheckpointPromptConfig, CheckpointResponse } from "../../../src/playbooks/engine/checkpoint-prompter";

const ROOT = path.resolve(__dirname, "../../..");
const SETUP = path.join(ROOT, "src/resources/playbooks/setup-pr-workflow.yaml");
const WF = ".github/workflows/catalyst-pr.yml";
const RT = ".github/workflows/catalyst-pr-retarget.yml";

class Prompter implements CheckpointPrompter {
  asked: CheckpointPromptConfig[] = [];
  constructor(private answer?: string) {}
  async prompt(config: CheckpointPromptConfig): Promise<CheckpointResponse> {
    this.asked.push(config);
    const key = this.answer ?? config.defaultKey ?? config.options[0].key;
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
  dir = mkdtempSync(path.join(tmpdir(), "setup-pr-workflow-"));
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

async function setup(inputs: Record<string, unknown> = {}, answer?: string) {
  const prompter = new Prompter(answer);
  const log = jest.spyOn(console, "log").mockImplementation(() => {});
  try {
    const playbook = await PlaybookProvider.getInstance().loadPlaybook(SETUP);
    const result = await new Engine(undefined, new StatePersistence(path.join(dir, ".xe/runs")), undefined, undefined, prompter).run(playbook, inputs);
    if (result.status !== "completed") { throw new Error(JSON.stringify(result.error ?? result)); }
    return { asked: prompter.asked, said: log.mock.calls.map((c) => String(c[0])).join("\n") };
  } finally {
    log.mockRestore();
  }
}

describe("setup-pr-workflow", () => {
  // @req FR:pull-request-workflow/reconcile.setup.optin
  // @req FR:pull-request-workflow/reconcile.setup.optin.unattended
  it("asks, and adds nothing when the answer is the default", async () => {
    npmProject();
    const { asked, said } = await setup();
    expect(asked).toHaveLength(1);
    expect(asked[0].defaultKey).toBe("no");
    expect(exists(WF)).toBe(false);
    expect(exists(RT)).toBe(false);
    expect(said).toContain("catalyst init --workflow yes");
  });

  // @req FR:pull-request-workflow/reconcile.setup
  // @req FR:pull-request-workflow/retarget.setup
  it("adds both workflows when the user says yes", async () => {
    npmProject();
    const { asked } = await setup({}, "yes");
    expect(asked).toHaveLength(1);
    expect(read(WF)).toContain("name: Catalyst PR");
    expect(read(RT)).toContain("name: Catalyst PR Retarget");
  });

  // @req FR:pull-request-workflow/reconcile.setup.optin
  it("adds the workflows without asking for workflow=yes, and nothing at all for workflow=no", async () => {
    npmProject();
    expect((await setup({ install: "no" })).asked).toHaveLength(0);
    expect(exists(WF)).toBe(false);
    expect((await setup({ install: "yes" })).asked).toHaveLength(0);
    expect(exists(WF)).toBe(true);
    expect(exists(RT)).toBe(true);
  });

  // @req FR:pull-request-workflow/reconcile.setup.optin.existing
  it("names an existing PR-reconciling workflow in the question", async () => {
    npmProject();
    write(".github/workflows/pr-lifecycle.yml", "name: PR Lifecycle\non:\n  pull_request_target:\n");
    write(".github/workflows/ci.yml", "name: CI\non:\n  pull_request:\njobs:\n  b:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n");
    const { asked } = await setup();
    expect(asked[0].context).toContain("pr-lifecycle.yml");
    expect(asked[0].context).not.toContain("ci.yml");
  });

  // @req FR:pull-request-workflow/reconcile.setup.optin.existing
  it("names no workflow when none reconciles PRs", async () => {
    npmProject();
    write(".github/workflows/ci.yml", "name: CI\non:\n  pull_request:\njobs:\n  b:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n");
    expect((await setup()).asked[0].context).not.toContain("already has");
  });

  // @req FR:pull-request-workflow/reconcile.setup.optin.silent
  // @req FR:pull-request-workflow/reconcile.setup.node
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

  // @req FR:pull-request-workflow/reconcile.setup.node
  it("says why it skipped when the user asked for the workflows in a project that can't use them", async () => {
    expect((await setup({ install: "yes" })).said).toContain("Workflow: skipped");
    expect(exists(WF)).toBe(false);
  });

  // @req FR:pull-request-workflow/reconcile.setup.keep
  // @req FR:pull-request-workflow/retarget.setup.keep
  it("keeps workflow files that exist, and asks nothing when both do", async () => {
    npmProject();
    write(WF, "name: Mine\n");
    write(RT, "name: Mine too\n");
    expect((await setup()).asked).toHaveLength(0);
    await setup({ install: "yes" });
    expect(read(WF)).toBe("name: Mine\n");
    expect(read(RT)).toBe("name: Mine too\n");
  });

  describe("runner", () => {
    const runsOn = (file: string) => /runs-on: \$\{\{ fromJSON\(vars\.CATALYST_RUNS_ON \|\| '(.*)'\) \}\}/.exec(read(file))![1];
    const ci = (runner: string) => write(".github/workflows/ci.yml", `name: CI\non: push\njobs:\n  b:\n    ${runner}\n    steps:\n      - run: x\n`);

    // @req FR:pull-request-workflow/reconcile.setup.runner
    it("defaults to ubuntu-latest when no workflow names a runner", async () => {
      npmProject();
      await setup({ install: "yes" });
      expect(runsOn(WF)).toBe('"ubuntu-latest"');
      expect(runsOn(RT)).toBe('"ubuntu-latest"');
    });

    // @req FR:pull-request-workflow/reconcile.setup.runner.self-hosted
    it.each([
      ["a flow list", "runs-on: [self-hosted, linux]", '["self-hosted","linux"]'],
      ["a block list", "runs-on:\n      - self-hosted\n      - x64", '["self-hosted","x64"]'],
      ["a custom label", "runs-on: 'my-runners'  # ours", '"my-runners"'],
    ])("uses a self-hosted runner from %s", async (_name, line, expected) => {
      npmProject();
      ci(line);
      await setup({ install: "yes" });
      expect(runsOn(WF)).toBe(expected);
      expect(runsOn(RT)).toBe(expected);
    });

    // @req FR:pull-request-workflow/reconcile.setup.runner
    it("uses another GitHub-hosted runner an existing workflow uses", async () => {
      npmProject();
      ci("runs-on: windows-latest");
      await setup({ install: "yes" });
      expect(runsOn(WF)).toBe('"windows-latest"');
    });

    // @req FR:pull-request-workflow/reconcile.setup.runner.self-hosted
    it("prefers a self-hosted runner over a GitHub-hosted one", async () => {
      npmProject();
      write(".github/workflows/a.yml", "on: push\njobs:\n  b:\n    runs-on: ubuntu-latest\n");
      write(".github/workflows/b.yml", "on: push\njobs:\n  b:\n    runs-on: [self-hosted]\n");
      await setup({ install: "yes" });
      expect(runsOn(WF)).toBe('"self-hosted"');
    });

    // @req FR:pull-request-workflow/reconcile.setup.runner.literal
    it("ignores a runner given by an expression", async () => {
      npmProject();
      ci("runs-on: ${{ matrix.os }}");
      await setup({ install: "yes" });
      expect(runsOn(WF)).toBe('"ubuntu-latest"');
    });

    // @req FR:pull-request-workflow/reconcile.setup.runner
    it("ignores the Catalyst workflows' own runner", async () => {
      npmProject();
      write(WF, "on: push\njobs:\n  b:\n    runs-on: [self-hosted]\n");
      await setup({ install: "yes" });
      expect(runsOn(RT)).toBe('"ubuntu-latest"');
    });
  });

  // @req FR:pull-request-workflow/reconcile.setup.no-secret
  it("tells the user no secret is needed", async () => {
    npmProject();
    const { said } = await setup({ install: "yes" });
    expect(said).toContain("no secret is needed");
    expect(said).not.toMatch(/Add it under/);
  });
});
