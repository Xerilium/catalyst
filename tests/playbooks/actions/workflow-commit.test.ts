/**
 * Validation tests for the shared workflow-commit action.
 *
 * @req FR:workflow-context/commit
 */

import * as fs from "fs";
import * as path from "path";
import { fileURLToPath as toFilePath } from 'url';
const TEST_DIR = toFilePath(new URL('.', import.meta.url)).replace(/[\\/]$/, '');

describe("workflow-commit action", () => {
  const actionPath = path.join(
    TEST_DIR,
    "../../../src/resources/playbooks/actions/workflow-commit.md",
  );
  let content: string;

  beforeAll(() => {
    content = fs.readFileSync(actionPath, "utf-8");
  });

  // @req FR:workflow-context/commit.action
  it("should exist at the expected location", () => {
    expect(fs.existsSync(actionPath)).toBe(true);
  });

  // @req FR:workflow-context/commit.input
  it("should declare the four documented inputs including extra-trailers", () => {
    expect(content).toMatch(/`feature-id`/);
    expect(content).toMatch(/`files`/);
    expect(content).toMatch(/`description`/);
    expect(content).toMatch(/`extra-trailers`/);
  });

  // @req FR:workflow-context/commit.derive






  // @req FR:workflow-context/commit.derive.chore
  // @req FR:workflow-context/commit.derive.test
  // @req FR:workflow-context/commit.derive.refactor
  // @req FR:workflow-context/commit.derive.docs
  // @req FR:workflow-context/commit.derive.fix
  // @req FR:workflow-context/commit.derive.feat
  // @req FR:workflow-context/commit.derive.subject
  it("should derive type and subject inside the action, not from caller", () => {
    expect(content).toMatch(/feat|fix|chore|docs|refactor|test/);
    expect(content).toMatch(/(?:Sentence case|imperative)/i);
    expect(content).toMatch(/72/);
  });

  // @req FR:workflow-context/commit.format
  // @req FR:workflow-context/commit.format.body
  // @req FR:workflow-context/commit.format.body.omit
  // @req FR:workflow-context/commit.format.body.plain
  it("should specify Conventional Commits subject format with feature-id as scope and a no-scope fallback, plus body rules", () => {
    expect(content).toMatch(/\{type\}\(\{feature-id\}\):\s*\{subject\}/);
    expect(content).toMatch(/\{type\}:\s*\{subject\}/);
    expect(content).toMatch(/(?:omit|drop).*paren/i);
    // Body sub-FR: blank-line separation and omit-when-self-explanatory
    expect(content).toMatch(/body/i);
    expect(content).toMatch(/blank line/i);
    expect(content).toMatch(/self-explanatory|omit/i);
  });

  // @req FR:workflow-context/commit.trailer
  // @req FR:workflow-context/commit.trailer.extra
  it("should require Catalyst AI co-author trailer on every commit and place extra-trailers after it", () => {
    expect(content).toMatch(
      /Co-authored-by:\s*Catalyst AI\s*<catalyst-noreply@xerilium\.com>/,
    );
    expect(content).toMatch(/extra-trailers/);
    expect(content).toMatch(/after the Catalyst trailer|under the Catalyst trailer/i);
  });

  // @req FR:workflow-context/commit.staging



  // @req FR:workflow-context/commit.staging.prefer
  // @req FR:workflow-context/commit.staging.missing
  // @req FR:workflow-context/commit.staging.others
  // @req FR:workflow-context/commit.staging.confirm
  it("should restrict staging to caller-supplied files and AUQ on overlap", () => {
    expect(content).toMatch(/overlap/i);
    expect(content).toMatch(/AUQ|AskUserQuestion/);
    expect(content).toMatch(/never\s*(?:run\s*)?`?git add -A`?|never\s*`?git add \.`?/i);
    expect(content).toMatch(/outside.only|outside the workflow/i);
  });

  // @req FR:workflow-context/commit.output
  it("should declare exit criteria for commit", () => {
    expect(content).toMatch(/## Exit Criteria/);
    expect(content).toMatch(/Co-authored-by/);
    expect(content).toMatch(/staged/i);
  });
});
