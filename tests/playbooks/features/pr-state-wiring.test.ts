import { describe, it, expect } from "@jest/globals";
import { readFileSync } from "fs";
import { join } from "path";

/**
 * The review, update, loop, and sweep playbooks read and write PR state through `catalyst pr state`
 */
const ROOT = join(__dirname, "../../../src/resources");
const read = (p: string) => readFileSync(join(ROOT, p), "utf-8");
const ACTION = "@node_modules/@xerilium/catalyst/playbooks/actions/pr-state.md";
const PLAYBOOKS = [
  "review-pull-request.md",
  "update-pull-request.md",
  "loop-pull-request.md",
  "sweep-pull-requests.md",
];

describe("PR state wiring", () => {
  const action = read("playbooks/actions/pr-state.md");

  /** @req FR:pull-request-workflow/state.read */
  it.each(PLAYBOOKS)("%s reads state before it works on the PR", (file) => {
    expect(read(`playbooks/${file}`)).toMatch(
      new RegExp(
        `${ACTION.replace(/[/.@]/g, "\\$&")} with \`mode\` = \`read\``,
      ),
    );
  });

  /** @req FR:pull-request-workflow/state.write */
  /** @req FR:pull-request-workflow/state.write.session */
  it("the shared action reads and writes through catalyst pr state and sets the session", () => {
    expect(action).toContain("npx catalyst pr state {pr-number}");
    expect(action).toContain("npx catalyst pr state {pr-number} --patch");
    expect(action).toMatch(/Add `session` to the patch/);
  });

  /** @req FR:pull-request-workflow/state.write */
  it.each(PLAYBOOKS)("%s writes state through the shared action", (file) => {
    expect(read(`playbooks/${file}`)).toMatch(
      new RegExp(
        `${ACTION.replace(/[/.@]/g, "\\$&")} with \`mode\` = \`write\``,
      ),
    );
  });

  /** @req FR:pull-request-workflow/state.write.review */
  it("review writes phase, owner, and findings as blockers", () => {
    const c = read("playbooks/review-pull-request.md");
    expect(c).toMatch(/`phase`[^\n]*\n[^\n]*`owner`[^\n]*\n[^\n]*`blockers`/);
  });

  /** @req FR:pull-request-workflow/state.write.update */
  it("update writes phase, owner, decisions, and thread status", () => {
    const c = read("playbooks/update-pull-request.md");
    expect(c).toMatch(
      /`threads`[^\n]*\n[^\n]*`decisions`[^\n]*\n[^\n]*`blockers`[^\n]*\n[^\n]*`phase`[^\n]*\n[^\n]*`owner`/,
    );
  });

  /** @req FR:pull-request-workflow/state.write.loop */
  it("loop writes phase, owner, blockers, and the stop reason", () => {
    const c = read("playbooks/loop-pull-request.md");
    expect(c).toMatch(
      /`phase`[\s\S]*`owner`[\s\S]*`blockers`[\s\S]*`report`[^\n]*stop reason/,
    );
  });

  /** @req FR:pull-request-workflow/state.write.sweep */
  it("sweep writes lastSweep after each pass", () => {
    expect(read("playbooks/sweep-pull-requests.md")).toMatch(
      /patch that sets only `lastSweep`/,
    );
  });

  /** @req FR:pull-request-workflow/state.degrade */
  it("state failures never stop a pass", () => {
    expect(action).toMatch(/State is a record, not a gate/);
  });

  it.each(["review", "update", "loop", "sweep"])(
    "pr-%s skill allows the pr state command",
    (name) => {
      expect(read(`ai-plugin/skills/pr-${name}.md`)).toContain(
        "Bash(npx catalyst pr:*)",
      );
    },
  );
});
