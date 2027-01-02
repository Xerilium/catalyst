/**
 * Validation tests for the shared workflow-closure action.
 *
 * @req FR:workflow-context/closure
 */

import * as fs from "fs";
import * as path from "path";
import { fileURLToPath as toFilePath } from 'url';
const TEST_DIR = toFilePath(new URL('.', import.meta.url)).replace(/[\\/]$/, '');

describe("workflow-closure action", () => {
  const actionPath = path.join(
    TEST_DIR,
    "../../../src/resources/playbooks/actions/workflow-closure.md",
  );
  let content: string;

  beforeAll(() => {
    content = fs.readFileSync(actionPath, "utf-8");
  });

  // @req FR:workflow-context/closure.action
  it("should exist at the expected location", () => {
    expect(fs.existsSync(actionPath)).toBe(true);
  });

  // @req FR:workflow-context/closure.action
  it("should reference Plain Language before Instructions", () => {
    const refIdx = content.search(/Plain Language/);
    const instructionsIdx = content.search(/## Instructions/);
    expect(refIdx).toBeGreaterThan(-1);
    expect(instructionsIdx).toBeGreaterThan(-1);
    expect(refIdx).toBeLessThan(instructionsIdx);
  });

  // @req FR:workflow-context/closure.input
  it("should declare rollout-id, execution-mode, and pr-type inputs", () => {
    expect(content).toMatch(/## Inputs/);
    expect(content).toMatch(/rollout-id/);
    expect(content).toMatch(/execution-mode/);
    expect(content).toMatch(/pr-type/);
  });

  // @req FR:workflow-context/closure.save
  it("should offer commit, pull request, or skip via AUQ", () => {
    expect(content).toMatch(/Execute @[^\s]*auq\.md/);
    expect(content).toMatch(/Commit/i);
    expect(content).toMatch(/pull request/i);
    expect(content).toMatch(/Skip/i);
  });

  // @req FR:workflow-context/closure.sequence
  // @req FR:workflow-context/closure.sequence.review-first
  it("should skip the review-done gate when autonomous (closure runs before review)", () => {
    expect(content).toMatch(/autonomous/);
    // The done gate must be conditional on non-autonomous; under autonomous, closure runs first
    expect(content).toMatch(/STOP HERE.*non-`?autonomous`?/i);
    expect(content).toMatch(/[Ss]kip.*`?autonomous`?|`?autonomous`?.*proceed/);
  });

  // @req FR:workflow-context/closure.sequence
  it("should gate the done-required STOP on non-autonomous modes only", () => {
    expect(content).toMatch(/STOP HERE.*non-`?autonomous`?/i);
  });

  // @req FR:workflow-context/closure.external-issues

  // @req FR:workflow-context/closure.external-issues.route
  it("should route external issues to GitHub, feedback, rollout, or skip", () => {
    expect(content).toMatch(/external issues?/i);
    expect(content).toMatch(/GitHub issue/i);
    expect(content).toMatch(/feedback/i);
  });

  // @req FR:workflow-context/closure.follow-on

  // @req FR:workflow-context/closure.follow-on.route
  it("should identify follow-on work with start/now/defer/stop options", () => {
    expect(content).toMatch(/follow.on|next run/i);
    expect(content).toMatch(/Defer|GitHub issue/i);
    expect(content).toMatch(/Stop here/i);
  });

  // @req FR:workflow-context/closure.cleanup
  // @req FR:workflow-context/closure.cleanup.scope
  it("should clean up temporary files only and not delete outside the repository", () => {
    expect(content).toMatch(/temporary files?|temp files?/i);
    expect(content).toMatch(/rollout plan/i);
    expect(content).toMatch(
      /(?:not delete|never delete|MUST NOT delete).*(?:outside|repo)/i,
    );
  });

  // @req FR:workflow-context/closure.commit
  it("should commit to current branch when requested", () => {
    expect(content).toMatch(/commit.*current branch|current branch.*commit/i);
  });

  // @req FR:workflow-context/commit.action

  // @req FR:workflow-context/commit.action.sole
  it("should delegate commit to workflow-commit action", () => {
    expect(content).toMatch(
      /(?:Execute|MUST EXECUTE\*\*) @[^\s]*playbooks\/actions\/workflow-commit\.md/,
    );
  });

  // @req FR:workflow-context/closure.pr
  it("should specify PR title format following Conventional Commits", () => {
    expect(content).toMatch(/Conventional Commits/);
    expect(content).toMatch(
      /\{type\}\(\{feature-id\}\): \{change-description\}/,
    );
  });

  // @req FR:workflow-context/closure.pr
  it("should generate PR body from review summary structure", () => {
    expect(content).toMatch(
      /Completed.*Remaining.*Findings|Completed\/Remaining\/Findings/s,
    );
  });

  // @req FR:workflow-context/closure.cleanup
  // @req FR:workflow-context/closure.cleanup.rollout
  it("should remove a tracked rollout plan with a committed removal before merge, unless keep_until covers it", () => {
    expect(content).toMatch(/may live on the PR branch, but it must be removed before the PR merges/);
    expect(content).toMatch(/keep_until/);
    expect(content).toMatch(/git rm/);
    expect(content).toMatch(/commit the removal when git tracks it/);
  });

  // @req FR:workflow-context/closure.commit.rollout
  it("should allow committing a retained rollout plan and never call it untracked scratch", () => {
    expect(content).toMatch(/plus the rollout plan when it is retained for queued runs or git tracks it/);
    expect(content).not.toMatch(/untracked scratch|never commit it|NOT the rollout plan/i);
  });

  // @req FR:workflow-context/closure.output
  it("should declare exit criteria for closure", () => {
    expect(content).toMatch(/## Exit Criteria/);
  });

  // @req FR:workflow-context/scope.setup.fresh-base.open-pr
  it("should count commits kept by scope setup as rollout commits", () => {
    expect(content).toMatch(
      /kept because an open PR has this branch as its head/,
    );
  });

  // @req FR:workflow-context/closure.pr.existing
  // @req FR:workflow-context/closure.pr.existing.single
  it("should push to an existing open PR instead of opening a second one", () => {
    expect(content).toMatch(
      /unless an open PR already has this branch as its head: then push to it, skip steps 5-8/,
    );
  });

  // @req FR:workflow-context/closure.pr.foreign-commits
  it("should check for foreign commits against fresh origin before opening a PR", () => {
    const check = content.indexOf("Remove foreign commits");
    const create = content.indexOf("Create pull request into default branch");
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(create);
    expect(content).toMatch(/git fetch origin/);
    expect(content).toMatch(
      /git log --oneline origin\/\{default-branch\}\.\.HEAD/,
    );
    expect(content).toMatch(/cherry-pick only the rollout commits/);
    expect(content).toMatch(/Do not use the commit position/);
    expect(content).toMatch(/when the rollout resumed/);
    expect(content).toMatch(/Never open a PR while foreign commits remain/);
  });
});
