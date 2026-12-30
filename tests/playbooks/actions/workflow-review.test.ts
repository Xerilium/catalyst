/**
 * Validation tests for the shared workflow-review action.
 *
 * @req FR:workflow-context/review
 */

import * as fs from "fs";
import * as path from "path";

describe("workflow-review action", () => {
  const actionPath = path.join(
    __dirname,
    "../../../src/resources/playbooks/actions/workflow-review.md",
  );
  let content: string;

  beforeAll(() => {
    content = fs.readFileSync(actionPath, "utf-8");
  });

  // @req FR:workflow-context/review.action
  it("should exist at the expected location", () => {
    expect(fs.existsSync(actionPath)).toBe(true);
  });

  // @req FR:workflow-context/review.action
  it("should reference Plain Language before Instructions", () => {
    const refIdx = content.search(/Plain Language/);
    const instructionsIdx = content.search(/## Instructions/);
    expect(refIdx).toBeGreaterThan(-1);
    expect(instructionsIdx).toBeGreaterThan(-1);
    expect(refIdx).toBeLessThan(instructionsIdx);
  });

  // @req FR:workflow-context/review.input
  it("should declare rollout-id as optional, workflow-id as its substitute, and execution-mode", () => {
    expect(content).toMatch(/## Inputs/);
    expect(content).toMatch(/`rollout-id` \(optional\)/);
    expect(content).toMatch(/`workflow-id` \(required when `rollout-id` is omitted\)/);
    expect(content).toMatch(/execution-mode/);
  });

  // @req FR:workflow-context/review.rollout-less
  // @req FR:workflow-context/rollout-less.contract
  it("should define an explicit rollout-less fallback for the header, Cleanup, and the loop", () => {
    expect(content).toMatch(/never improvise|do not improvise/i);
    expect(content).toMatch(/\*\*Rollout-less\*\*:.*\{workflow-id\}/);
    expect(content).toMatch(/\*\*Rollout-less\*\*:.*Cleanup/i);
    expect(content).toMatch(/rollout-less:.*no task list to mark/i);
  });

  // @req FR:workflow-context/review.modes
  it("should present review under every execution mode (no skip)", () => {
    // Every mode listed
    expect(content).toMatch(/interactive/);
    expect(content).toMatch(/checkpoint-review/);
    expect(content).toMatch(/spec-review/);
    expect(content).toMatch(/final-review/);
    expect(content).toMatch(/autonomous/);
    // Explicit "every mode" statement
    expect(content).toMatch(/EVERY (execution )?mode|no skip|There is no skip/i);
    // Autonomous skips only the loop, not the presentation
    expect(content).toMatch(/autonomous.*(non-blocking|proceed|no loop|skip this step)/i);
  });

  // @req FR:workflow-context/review.present



  // @req FR:workflow-context/review.present.closing
  // @req FR:workflow-context/review.present.body.omit-empty
  // @req FR:workflow-context/review.present.request
  it("should require HR + H2 Review header followed by body sections", () => {
    expect(content).toMatch(/^---/m);
    expect(content).toMatch(/## Review:\s*\{rollout-id\}/);
    // Body sections
    expect(content).toMatch(/Completed/);
    expect(content).toMatch(/Remaining/);
    expect(content).toMatch(/Findings/);
    expect(content).toMatch(/Blockers/);
    expect(content).toMatch(/Files/);
    expect(content).toMatch(/Next/);
    expect(content).toMatch(/Cleanup/);
    expect(content).toMatch(/External issues/);
    // Omit-empty rule for body
    expect(content).toMatch(/omit/i);
  });

  // @req FR:workflow-context/review.recap
  it("should require an abbreviated recap with all sections (None when empty) and a done prompt", () => {
    expect(content).toMatch(/recap/i);
    expect(content).toMatch(/None/);
    expect(content).toMatch(/\*\*done\*\*/);
    expect(content).toMatch(/Anything else/i);
  });

  // @req FR:workflow-context/review.loop



  // @req FR:workflow-context/review.loop.spec-change
  // @req FR:workflow-context/review.loop.new-task
  // @req FR:workflow-context/review.loop.simple
  it("should loop until user types done with complexity-based handling", () => {
    expect(content).toMatch(/loop|until.*done/i);
    expect(content).toMatch(/simple tweaks?/i);
    expect(content).toMatch(/new tasks?/i);
  });

  // @req FR:workflow-context/review.loop
  it("should defer spec-change recovery to the calling playbook", () => {
    expect(content).toMatch(/spec.change.*calling playbook|calling playbook.*spec/i);
  });

  // @req FR:workflow-context/review.loop.finalize-intent
  it("should treat a finalize/commit request as the done signal, not only literal 'done'", () => {
    // Recognizes finalize-intent phrasing
    expect(content).toMatch(/commit|ship it|lgtm|looks good/i);
    expect(content).toMatch(/finalize.intent|finalize/i);
    // Must route to closure rather than a bare inline commit + re-prompt
    expect(content).toMatch(/closure/i);
    expect(content).toMatch(/bare\s+`?git commit`?/i);
  });

  // @req FR:workflow-context/review.loop
  it("should re-emit only the abbreviated recap after a change, not the full body", () => {
    expect(content).toMatch(/only the abbreviated recap|recap.*not the full body/i);
  });

  // @req FR:workflow-context/review.output
  it("should have STOP gate ensuring done before exit and Exit Criteria", () => {
    expect(content).toMatch(/\*\*STOP HERE\*\*/);
    expect(content).toMatch(/## Exit Criteria/);
  });
});
