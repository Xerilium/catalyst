import { describe, it, expect } from "@jest/globals";
import { readFile } from "fs/promises";
import { join } from "path";

/**
 * Tests for the shared escalation criteria
 */
describe("AI Autonomy", () => {
  const actionPath = join(
    __dirname,
    "../../../src/resources/playbooks/actions/escalation.md",
  );

  const matches = (re: RegExp) => async () => {
    expect(await readFile(actionPath, "utf-8")).toMatch(re);
  };

  /** @req FR:ai-autonomy/escalate */
  /** @req FR:ai-autonomy/escalate.decision */
  /** @req FR:ai-autonomy/escalate.decision.design */
  it(
    "should escalate scope and design changes",
    matches(/Changes scope or design, or forces a design fork/),
  );

  /** @req FR:ai-autonomy/escalate.decision.scope-creep */
  it(
    "should escalate widening scope once",
    matches(/escalate once, do not absorb each batch/),
  );

  /** @req FR:ai-autonomy/escalate.decision.customer */
  it(
    "should escalate customer and reliability impact",
    matches(/Affects customers or system reliability/),
  );

  /** @req FR:ai-autonomy/escalate.decision.interface */
  it(
    "should escalate UI, UX, and external interface changes",
    matches(
      /user interface, user experience, or external interface \(API, CLI, or MCP\)/,
    ),
  );

  /** @req FR:ai-autonomy/escalate.decision.risk */
  it(
    "should escalate security and legal changes",
    matches(/security or legal posture/),
  );

  /** @req FR:ai-autonomy/escalate.decision.intent */
  it(
    "should escalate changes against the PR or repo intent",
    matches(/against the intent or scope of the PR or the repo/),
  );

  /** @req FR:ai-autonomy/escalate.decision.quality */
  it(
    "should escalate performance, usability, and quality changes",
    matches(/Affects performance, usability, or overall quality/),
  );
});
