/**
 * Validation tests for the shared workflow-state action (Active State update).
 *
 * @req FR:workflow-context/state
 */

import * as fs from "fs";
import * as path from "path";
import { fileURLToPath as toFilePath } from 'url';
const TEST_DIR = toFilePath(new URL('.', import.meta.url)).replace(/[\\/]$/, '');

describe("workflow-state action", () => {
  const actionPath = path.join(
    TEST_DIR,
    "../../../src/resources/playbooks/actions/workflow-state.md",
  );
  let content: string;

  beforeAll(() => {
    content = fs.readFileSync(actionPath, "utf-8");
  });

  // @req FR:workflow-context/state.action
  it("should exist at the expected location", () => {
    expect(fs.existsSync(actionPath)).toBe(true);
  });

  // @req FR:workflow-context/state.action
  it("should reference Plain Language before Instructions", () => {
    const refIdx = content.search(/Plain Language/);
    const instructionsIdx = content.search(/## Instructions/);
    expect(refIdx).toBeGreaterThan(-1);
    expect(instructionsIdx).toBeGreaterThan(-1);
    expect(refIdx).toBeLessThan(instructionsIdx);
  });

  // @req FR:workflow-context/state.action
  it("should signal non-skippability with DO NOT SKIP", () => {
    expect(content).toMatch(/DO NOT SKIP/);
  });

  // @req FR:workflow-context/state.input
  it("should declare rollout-id input", () => {
    expect(content).toMatch(/## Inputs/);
    expect(content).toMatch(/rollout-id/);
  });

  // @req FR:workflow-context/state.invocation


  // @req FR:workflow-context/state.invocation.long-running
  // @req FR:workflow-context/state.invocation.auq
  it("should describe invocation at STOP gates, after AUQ changes, and before long-running operations", () => {
    expect(content).toMatch(/STOP gate/i);
    expect(content).toMatch(/AUQ/);
    expect(content).toMatch(/long.running|compaction/i);
  });

  // @req FR:workflow-context/state.overwrite
  // @req FR:workflow-context/state.overwrite.stale
  // @req FR:workflow-context/state.overwrite.stale.empty
  it("should describe overwrite semantics with - None placeholder", () => {
    expect(content).toMatch(/OVERWRITE/);
    expect(content).toMatch(/`- None`/);
    // Stale sub-FR: remove stale fields, keep headings as - None rather than dropping them
    expect(content).toMatch(/stale/i);
  });

  // @req FR:workflow-context/state.fields

  // @req FR:workflow-context/state.fields.terse
  it("should enumerate all six Active State fields", () => {
    expect(content).toMatch(/\*\*Model\*\*/);
    expect(content).toMatch(/\*\*Decisions\*\*/);
    expect(content).toMatch(/\*\*Open\*\*/);
    expect(content).toMatch(/\*\*Next\*\*/);
    expect(content).toMatch(/\*\*Pins\*\*/);
    expect(content).toMatch(/\*\*Assumptions\*\*/);
  });

  // @req FR:workflow-context/state.output
  it("should update last_updated frontmatter and have Exit Criteria", () => {
    expect(content).toMatch(/last_updated/);
    expect(content).toMatch(/## Exit Criteria/);
  });
});
