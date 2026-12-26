import { describe, it, expect } from "@jest/globals";
import { readFile } from "fs/promises";
import { join } from "path";

/**
 * Tests for the unattended `autonomous` mode of pr-sweep, pr-update, and pr-review
 */
describe("Pull Request Workflow: unattended autonomous mode", () => {
  const SRC = join(__dirname, "../../../src/resources");
  const read = (...p: string[]) => readFile(join(SRC, ...p), "utf-8");
  const ACTION = "playbooks/actions/pr-autonomous.md";
  const PLAYBOOKS = [
    "sweep-pull-requests.md",
    "update-pull-request.md",
    "review-pull-request.md",
  ];
  const SKILLS = ["pr-sweep.md", "pr-update.md", "pr-review.md"];

  const actionHas = (re: RegExp) => async () => {
    expect(await read(ACTION)).toMatch(re);
  };

  /** Pulls the escalation block out of the action's example, exactly as a driver would parse a report. */
  async function exampleBlock(): Promise<{ line: string; json: any }> {
    const text = await read(ACTION);
    const m = text.match(
      /^(CATALYST-ESCALATION: [^\n]+)\n```json catalyst-escalation\n([\s\S]+?)\n```\s*$/m,
    );
    expect(m).not.toBeNull();
    return { line: m![1], json: JSON.parse(m![2]) };
  }

  describe("inputs and wiring", () => {
    /** @req FR:pull-request-workflow/autonomous.input */
    it.each(PLAYBOOKS)(
      "%s takes execution-mode and delegates to the action",
      async (file) => {
        const text = await read("playbooks", file);
        expect(text).toMatch(/\*\*execution-mode\*\*/);
        expect(text).toMatch(
          /Execute @node_modules\/@xerilium\/catalyst\/playbooks\/actions\/pr-autonomous\.md/,
        );
      },
    );

    /** @req FR:pull-request-workflow/autonomous.input */
    it.each(SKILLS)("%s skill accepts autonomous and answers", async (file) => {
      const text = await read("ai-plugin/skills", file);
      expect(text).toMatch(/^argument-hint: .*autonomous/m);
      expect(text).toMatch(/`execution-mode`/);
      expect(text).toMatch(/`answers`/);
    });
  });

  describe("mode rules", () => {
    /** @req FR:pull-request-workflow/autonomous.mode */
    /** @req FR:pull-request-workflow/autonomous.mode.no-ask */
    it(
      "never asks or waits for a reply",
      actionHas(/Never ask[^\n]*no AskUserQuestion[^\n]*no wait for a reply/i),
    );

    /** @req FR:pull-request-workflow/autonomous.mode.default */
    it(
      "takes the safe default and continues",
      actionHas(/safe default[^\n]*continue/i),
    );

    /** @req FR:pull-request-workflow/autonomous.mode.consult-modes */
    it(
      "keeps interactive consultation under interactive",
      actionHas(/`interactive` keeps the command's own consultation/),
    );

    /** @req FR:pull-request-workflow/autonomous.permission */
    /** @req FR:pull-request-workflow/autonomous.permission.no-retry */
    it(
      "reports a denied command once, never retries",
      actionHas(
        /command is denied[^\n]*exact command once[^\n]*continue[\s\S]*never retry[^\n]*never work around/i,
      ),
    );

    /** @req FR:pull-request-workflow/autonomous.wait */
    /** @req FR:pull-request-workflow/autonomous.wait.not-unchanged */
    /** @req FR:pull-request-workflow/autonomous.wait.bound */
    it(
      "waits on queued or pending checks",
      actionHas(
        /queued[^\n]*pending[^\n]*wait[\s\S]*never[^\n]*unchanged[^\n]*still being worked on[\s\S]*two waits[^\n]*testing/i,
      ),
    );

    /** @req FR:pull-request-workflow/autonomous.escalate */
    /** @req FR:pull-request-workflow/autonomous.escalate.not-work */
    /** @req FR:pull-request-workflow/autonomous.escalate.questions */
    /** @req FR:pull-request-workflow/autonomous.escalate.shape */
    /** @req FR:pull-request-workflow/autonomous.escalate.hold */
    it("escalates only without a safe default, never for plain work", async () => {
      const text = await read(ACTION);
      expect(text).toMatch(/only when no safe default exists/);
      expect(text).toMatch(
        /Never escalate[^\n]*open review thread[^\n]*failing check[^\n]*queued[^\n]*pending/,
      );
      expect(text).toMatch(/Any number of questions/);
      expect(text).toMatch(/summary[^\n]*context[^\n]*options/);
      expect(text).toMatch(/Leave the covered item untouched/);
    });

    /** @req FR:pull-request-workflow/sweep.autonomy.ask.attended */
    it("sweep asks through AUQ unless autonomous", async () => {
      expect(await read("playbooks/sweep-pull-requests.md")).toMatch(
        /ask the user about every escalation in one AUQ pass[^\n]*unless `execution-mode` is `autonomous`/,
      );
    });

    /** @req FR:pull-request-workflow/review.mode.unattended */
    /** @req FR:pull-request-workflow/review.mode.unattended.escalate */
    it("review posts clear-cut findings and escalates judgment findings", async () => {
      expect(await read("playbooks/review-pull-request.md")).toMatch(
        /`autonomous`[^\n]*post only clear-cut findings[^\n]*escalate each judgment finding/i,
      );
    });

    /** @req FR:pull-request-workflow/update.mode.unattended */
    /** @req FR:pull-request-workflow/update.mode.unattended.commit */
    /** @req FR:pull-request-workflow/update.mode.unattended.escalate */
    it("update applies safe changes, commits, and escalates the rest", async () => {
      expect(await read("playbooks/update-pull-request.md")).toMatch(
        /`autonomous`[^\n]*non-controversial[^\n]*commit and push without the approval gate[^\n]*escalate each controversial/,
      );
    });
  });

  describe("escalation block", () => {
    /** @req FR:pull-request-workflow/autonomous.report */
    /** @req FR:pull-request-workflow/autonomous.report.line */
    /** @req FR:pull-request-workflow/autonomous.report.fence */
    it("example is one summary line plus a fenced json catalyst-escalation block", async () => {
      const { line, json } = await exampleBlock();
      expect(line).toMatch(/^CATALYST-ESCALATION: .+/);
      expect(json.version).toBe(1);
    });

    /** @req FR:pull-request-workflow/autonomous.schema */
    it("example matches the schema", async () => {
      const { json } = await exampleBlock();
      expect(json.questions.length).toBeGreaterThanOrEqual(2);
      const ids = new Set<string>();
      for (const q of json.questions) {
        expect(q.id).toMatch(/^\d+-\d+$/);
        expect(q.id.startsWith(`${q.pr}-`)).toBe(true);
        expect(ids.has(q.id)).toBe(false);
        ids.add(q.id);
        expect(Number.isInteger(q.pr)).toBe(true);
        expect(q.url).toMatch(/^https:\/\//);
        for (const k of ["summary", "context"]) {
          expect(typeof q[k]).toBe("string");
          expect(q[k]).not.toMatch(/\n/);
        }
        expect(q.options.length).toBeGreaterThanOrEqual(2);
        let recommended = 0;
        for (const o of q.options) {
          expect(o.id).toMatch(/^[a-z]$/);
          expect(typeof o.label).toBe("string");
          expect(typeof o.effect).toBe("string");
          expect(typeof o.recommended).toBe("boolean");
          if (o.recommended) recommended++;
        }
        expect(recommended).toBe(1);
      }
    });

    /** @req FR:pull-request-workflow/autonomous.report.last */
    /** @req FR:pull-request-workflow/autonomous.report.once */
    /** @req FR:pull-request-workflow/autonomous.report.absent */
    /** @req FR:pull-request-workflow/autonomous.output */
    it(
      "states placement: last, once, omitted when no question is open",
      actionHas(
        /last thing in the report[^\n]*nothing after[\s\S]*at most one block[\s\S]*no question is open[^\n]*omit/i,
      ),
    );
  });

  describe("answers", () => {
    /** @req FR:pull-request-workflow/autonomous.answers */
    it(
      "applies each answer and treats the question as resolved",
      actionHas(/json catalyst-answers[\s\S]*apply[^\n]*resolved/i),
    );

    /** @req FR:pull-request-workflow/autonomous.answers.stale */
    /** @req FR:pull-request-workflow/autonomous.answers.stale.report */
    it(
      "ignores a stale answer and names it in the report",
      actionHas(/stale answer[^\n]*ignore[^\n]*name it in the report/i),
    );
  });
});
