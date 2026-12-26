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
    "loop-pull-request.md",
  ];
  const SKILLS = ["pr-sweep.md", "pr-update.md", "pr-review.md", "pr-loop.md"];

  const actionHas = (re: RegExp) => async () => {
    expect(await read(ACTION)).toMatch(re);
  };

  /** Pulls the escalation block out of the action's example, exactly as a driver would parse a report. */
  async function exampleBlock(): Promise<{ line: string; json: any }> {
    const text = await read(ACTION);
    const m = text.match(
      /^(REACTOR-QUESTION: [^\n]+)\n```json reactor-question\n([\s\S]+?)\n```\s*$/m,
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
    it("example is one summary line plus a fenced json reactor-question block", async () => {
      const { line, json } = await exampleBlock();
      expect(line).toMatch(/^REACTOR-QUESTION: .+/);
      expect(Object.keys(json)).toEqual(["questions"]);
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
        for (const k of ["question", "context"]) {
          expect(typeof q[k]).toBe("string");
          expect(q[k]).not.toMatch(/\n/);
        }
        expect(typeof q.allowText).toBe("boolean");
        expect(q.options.length).toBeGreaterThanOrEqual(2);
        for (const o of q.options) {
          expect(typeof o.label).toBe("string");
          expect(typeof o.action).toBe("string");
        }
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
      actionHas(/json reactor-answers[\s\S]*apply[^\n]*resolved/i),
    );

    /** @req FR:pull-request-workflow/autonomous.answers.stale */
    /** @req FR:pull-request-workflow/autonomous.answers.stale.report */
    it(
      "ignores a stale answer and names it in the report",
      actionHas(/stale answer[^\n]*ignore[^\n]*name it in the report/i),
    );
  });

  describe("loop", () => {
    /** @req FR:pull-request-workflow/loop.consult.attended */
    /** @req FR:pull-request-workflow/loop.consult.escalate */
    it("loop escalates instead of the end-of-loop AUQ under autonomous", async () => {
      expect(await read("playbooks/loop-pull-request.md")).toMatch(
        /Under `autonomous`[^\n]*escalate each flagged item through the escalation block instead of the end-of-loop AUQ/,
      );
    });
  });

  describe("driver", () => {
    const driverHas = (re: RegExp) => async () => {
      expect(await read("playbooks/actions/pr-driver.md")).toMatch(re);
    };

    /** @req FR:pull-request-workflow/driver.input */
    it.each(PLAYBOOKS)(
      "%s runs the driver action when CATALYST_DRIVER is set",
      async (file) => {
        expect(await read("playbooks", file)).toMatch(
          /CATALYST_DRIVER` env var is set, Execute @node_modules\/@xerilium\/catalyst\/playbooks\/actions\/pr-driver\.md/,
        );
      },
    );

    /** @req FR:pull-request-workflow/driver.input */
    it(
      "reads the driver name and trailer from the environment",
      driverHas(
        /printenv CATALYST_DRIVER[\s\S]*printenv CATALYST_DRIVER_TRAILER/,
      ),
    );

    /** @req FR:pull-request-workflow/driver.generic */
    it("is generic: never branches on a driver name", async () => {
      const text = await read("playbooks/actions/pr-driver.md");
      expect(text).toMatch(/Never branch on a specific driver name/);
      expect(text).not.toMatch(/reactor/i);
    });

    /** @req FR:pull-request-workflow/driver.wip */
    it("skips the sweep WIP step", driverHas(/Skip the sweep's Phase 2/));

    /** @req FR:pull-request-workflow/driver.merge */
    /** @req FR:pull-request-workflow/driver.merge.no-flag */
    it(
      "skips reconcile and merge without --skip-merge",
      driverHas(
        /Skip the reconcile and merge step[^\n]*npx catalyst pr[\s\S]*Never use `--skip-merge`/,
      ),
    );

    /** @req FR:pull-request-workflow/driver.trailer */
    it(
      "adds the driver trailer to every commit",
      driverHas(
        /CATALYST_DRIVER_TRAILER`, when set, to the `extra-trailers` of every/,
      ),
    );

    /** @req FR:pull-request-workflow/driver.headings */
    it(
      "writes the three headings",
      driverHas(/`Decisions`, `Open threads`, and `Suggested tasks`/),
    );

    /** @req FR:pull-request-workflow/driver.followup */
    /** @req FR:pull-request-workflow/driver.blocked-by */
    it(
      "writes FOLLOWUP and BLOCKED-BY lines",
      driverHas(
        /\{DRIVER\}-FOLLOWUP: \{task\}[\s\S]*\{DRIVER\}-BLOCKED-BY: \{pr-number or url\}/,
      ),
    );

    /** @req FR:pull-request-workflow/driver.order */
    /** @req FR:pull-request-workflow/driver.output */
    it(
      "keeps the escalation block last",
      driverHas(
        /before any escalation block[\s\S]*escalation block stays the last thing/,
      ),
    );
  });
});
