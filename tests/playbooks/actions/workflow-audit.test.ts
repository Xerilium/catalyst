/**
 * Validation tests for the shared workflow-audit action.
 *
 * @req FR:workflow-context/audit
 */

import * as fs from "fs";
import * as path from "path";

describe("workflow-audit action", () => {
  const actionPath = path.join(
    __dirname,
    "../../../src/resources/playbooks/actions/workflow-audit.md",
  );
  let content: string;

  beforeAll(() => {
    content = fs.readFileSync(actionPath, "utf-8");
  });

  // @req FR:workflow-context/audit.action
  it("should exist at the expected location", () => {
    expect(fs.existsSync(actionPath)).toBe(true);
  });

  // @req FR:workflow-context/audit.action
  it("should reference Plain Language before Instructions", () => {
    const refIdx = content.search(/Plain Language/);
    const instructionsIdx = content.search(/## Instructions/);
    expect(refIdx).toBeGreaterThan(-1);
    expect(instructionsIdx).toBeGreaterThan(-1);
    expect(refIdx).toBeLessThan(instructionsIdx);
  });

  // @req FR:workflow-context/audit.input
  it("should declare rollout-id as optional and source-context as its substitute", () => {
    expect(content).toMatch(/## Inputs/);
    expect(content).toMatch(/`rollout-id` \(optional\)/);
    expect(content).toMatch(/`source-context` \(required when `rollout-id` is omitted\)/);
  });

  // @req FR:workflow-context/audit.rollout-less
  // @req FR:workflow-context/rollout-less.contract
  it("should define an explicit rollout-less fallback for every rollout-derived step", () => {
    // Improvisation is banned outright
    expect(content).toMatch(/never improvise|do not improvise/i);
    // Each rollout-derived step carries its own fallback
    const fallbacks = content.match(/\*\*Rollout-less\*\*:/g) || [];
    expect(fallbacks.length).toBeGreaterThanOrEqual(3);
    // Source context, task list, and Boy Scout Notes each covered
    expect(content).toMatch(/\*\*Rollout-less\*\*:.*source-context/i);
    expect(content).toMatch(/\*\*Rollout-less\*\*:.*no task list/i);
    expect(content).toMatch(/\*\*Rollout-less\*\*:.*(## Notes|return each entry)/i);
  });

  // @req FR:workflow-context/audit.identify



  // @req FR:workflow-context/audit.identify.classify
  // @req FR:workflow-context/audit.identify.unchecked
  // @req FR:workflow-context/audit.identify.requirements
  it("should describe completeness gap identification against source context", () => {
    expect(content).toMatch(/source context|stated requirements/i);
    expect(content).toMatch(/unchecked tasks?/i);
  });

  // @req FR:workflow-context/audit.resolve

  // @req FR:workflow-context/audit.resolve.surface
  it("should route critical gaps back to the previous phase rather than fixing in-place", () => {
    expect(content).toMatch(/critical/i);
    expect(content).toMatch(/previous phase|prior phase|return to/i);
  });

  // @req FR:workflow-context/audit.boy-scout


  // @req FR:workflow-context/audit.boy-scout.owner
  // @req FR:workflow-context/audit.boy-scout.timing
  it("should require Boy Scout log entry before fixing pre-existing issues", () => {
    expect(content).toMatch(/Boy Scout/);
    expect(content).toMatch(/`- Boy Scout: \{what\} — \{why\}`/);
    expect(content).toMatch(/## Notes/);
  });

  // @req FR:workflow-context/audit.identify.verify
  it("should confirm unchecked tasks against disk before flagging, in an exit criterion", () => {
    // Scoped to unchecked tasks (false [x] is rare; the real case is [ ]-but-done)
    expect(content).toMatch(/unchecked task/i);
    expect(content).toMatch(/against disk/i);
    // Terse imperative in exit criteria — "Verify, don't assume"
    expect(content).toMatch(/Verify, don't assume/i);
  });

  // @req FR:workflow-context/audit.output
  it("should declare exit criteria covering identified gaps and Boy Scout entries", () => {
    expect(content).toMatch(/## Exit Criteria/);
  });
});
