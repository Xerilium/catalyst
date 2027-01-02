/**
 * The pr-loop review question `catalyst init` asks, run through the real engine
 * against a fake GitHub and a prompter that records every question
 */

import * as fs from "fs";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import * as path from "path";
import { execSync } from "child_process";
import { Engine } from "../../../src/playbooks/engine/engine.js";
import { PlaybookProvider } from "../../../src/playbooks/registry/playbook-provider.js";
import { StatePersistence } from "../../../src/playbooks/persistence/state-persistence.js";
import type { CheckpointPrompter, CheckpointPromptConfig, CheckpointResponse } from "../../../src/playbooks/engine/checkpoint-prompter.js";
import type { MockedFunction } from 'vitest';
import { fileURLToPath as toFilePath } from 'url';
const TEST_DIR = toFilePath(new URL('.', import.meta.url)).replace(/[\\/]$/, '');

vi.mock("child_process", async () => ({ ...await vi.importActual<any>("child_process"), execSync: vi.fn(), execFileSync: vi.fn() }));
const shell = execSync as MockedFunction<typeof execSync>;

const ROOT = path.resolve(TEST_DIR, "../../..");
const INIT = path.join(ROOT, "src/resources/cli-commands/init.yaml");
const SETUP = path.join(ROOT, "src/resources/playbooks/setup-pr-loop.yaml");
const QUESTION = "Let a clean pr-loop stand in for human review?";
const CONFIG = ".xe/config/catalyst.json";

/** Answers the loop question with `answer`, or its default when none; declines every other setup */
class Prompter implements CheckpointPrompter {
  asked: string[] = [];
  constructor(private answer?: string) {}
  async prompt(config: CheckpointPromptConfig): Promise<CheckpointResponse> {
    this.asked.push(config.message);
    const key = (config.message === QUESTION ? this.answer : config.options.find((o) => o.key === "manual")?.key) ?? config.defaultKey ?? config.options[0].key;
    return { selected: key, value: key, hasTextInput: false };
  }
}

let dir: string;
let cwd: string;

/** Fake gh: the default branch's rulesets, and whether classic protection is on */
const github = (rules: object[] | Error, branch: object = { protected: false }) => {
  shell.mockReset().mockImplementation(((command: string) => {
    if (command.includes("--json nameWithOwner")) { return JSON.stringify({ nameWithOwner: "o/r" }); }
    if (command.includes("gh repo view")) { return JSON.stringify({ name: "r", owner: { login: "o" }, defaultBranchRef: { name: "main" }, visibility: "PUBLIC", url: "u" }); }
    if (command.includes("/rules/branches/")) { if (rules instanceof Error) { throw rules; } return JSON.stringify(rules); }
    if (command.includes("/branches/")) { return JSON.stringify(branch); }
    throw new Error("not faked");
  }) as any);
};

const run = async (file: string, answer?: string, inputs: Record<string, unknown> = {}) => {
  const prompter = new Prompter(answer);
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    const playbook = await PlaybookProvider.getInstance().loadPlaybook(file);
    await new Engine(undefined, new StatePersistence(path.join(dir, ".xe/runs")), undefined, undefined, prompter).run(playbook, inputs);
    return prompter.asked;
  } finally {
    log.mockRestore();
  }
};
const config = () => JSON.parse(fs.readFileSync(path.join(dir, CONFIG), "utf8"));
const writeConfig = (value: object) => {
  fs.mkdirSync(path.join(dir, ".xe/config"), { recursive: true });
  fs.writeFileSync(path.join(dir, CONFIG), JSON.stringify(value));
};

beforeEach(() => {
  PlaybookProvider.resetInstance();
  dir = mkdtempSync(path.join(tmpdir(), "setup-pr-loop-"));
  fs.mkdirSync(path.join(dir, "node_modules/@xerilium/catalyst"), { recursive: true });
  fs.symlinkSync(path.join(ROOT, "src/resources/playbooks"), path.join(dir, "node_modules/@xerilium/catalyst/playbooks"));
  cwd = process.cwd();
  process.chdir(dir);
  github([]);
});

afterEach(() => {
  process.chdir(cwd);
  rmSync(dir, { recursive: true, force: true });
});

describe("setup-pr-loop", () => {
  // @req FR:cli-init/init.loop
  // @req FR:cli-init/init.loop.save
  // @req FR:playbook-actions-git/repository.info.review-rules
  it("asks when there are no CODEOWNERS and no required approvals, and saves the answer with the other settings", async () => {
    github([{ type: "deletion" }]);
    writeConfig({ labels: { style: "simple" } });
    expect(await run(SETUP, "yes")).toEqual([QUESTION]);
    expect(config()).toEqual({ labels: { style: "simple" }, pullRequests: { merge: { requireLoop: "missing-codeowners" } } });
  });

  // @req FR:cli-init/init.loop.default
  it("defaults the answer to no", async () => {
    expect(await run(SETUP)).toEqual([QUESTION]);
    expect(config().pullRequests.merge.requireLoop).toBe("never");
  });

  // @req FR:cli-init/init.loop
  it("doesn't ask when the project has CODEOWNERS", async () => {
    fs.mkdirSync(path.join(dir, ".github"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".github/CODEOWNERS"), "* @owner\n");
    expect(await run(SETUP, "yes")).toEqual([]);
    expect(fs.existsSync(path.join(dir, CONFIG))).toBe(false);
  });

  // @req FR:cli-init/init.loop
  it("doesn't ask when the default branch requires approvals", async () => {
    github([{ type: "pull_request", parameters: { required_approving_review_count: 1 } }]);
    expect(await run(SETUP, "yes")).toEqual([]);
  });

  // @req FR:cli-init/init.loop.skip
  it("doesn't ask when the setting is already set", async () => {
    writeConfig({ pullRequests: { merge: { requireLoop: "always" } } });
    expect(await run(SETUP, "yes")).toEqual([]);
    expect(config().pullRequests.merge.requireLoop).toBe("always");
  });

  // @req FR:cli-init/init.loop.skip
  it("doesn't ask when it can't read the required approvals", async () => {
    github(new Error("HTTP 403"));
    expect(await run(SETUP, "yes")).toEqual([]);
  });
});

describe("init", () => {
  // @req FR:cli-init/init.loop
  // @req FR:cli-init/init.loop.skip
  it("asks the pr-loop question only when the platform parameter is missing", async () => {
    expect(await run(INIT, "no")).toContain(QUESTION);
    expect(await run(INIT, "no", { platform: "other" })).not.toContain(QUESTION);
  });
});
