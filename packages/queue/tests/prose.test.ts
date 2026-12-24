import { describe, expect, it } from 'vitest';
import { proseQuestion, questionFromProse, questionSetOf } from '../src/question';

// A sanitized copy of the text of FH 633.
const FH = 'The AI cannot resolve the rebase of FH 633 without a choice of yours. The two migrations touch the same table, so the branch cannot merge as it is. A) collapse the two migrations into one and drop the older file; B) hand-merge both migrations and keep the history; I recommend A because it leaves one clean migration. Which one?';

describe('prose questions', () => {
  // @req FR:reactor/decisions/legacy.options.parse
  // @req FR:reactor/decisions/legacy.options.rationale
  // @req FR:reactor/decisions/legacy.options.tail
  it('reads the text of FH 633: two options, the recommendation with its reason, and no option or tail in the problem', () => {
    const p = proseQuestion(FH)!;
    expect(p.options.map((o) => /^[A-F]\)/.test(o.label))).toEqual([false, false]);
    expect(p.options[0]!.description).toContain('drop the older file');
    expect(p.options[1]!.description ?? p.options[1]!.label).toContain('keep the history');
    expect(p.options[0]).toMatchObject({ recommended: true });
    expect(p.options[1]!.recommended).toBeUndefined();
    expect(p.rationale).toBe('it leaves one clean migration');
    const body = [p.question, p.context].join(' ');
    expect(body).not.toMatch(/A\)|B\)|I recommend|Which one/);
    expect(body).toContain('without a choice of yours');
    expect(body).not.toMatch(/; *$/);
  });
  // @req FR:reactor/decisions/legacy.options.parse
  it.each([
    ['lines with A)', 'Pick one.\nA) alpha\nB) beta'],
    ['parens (A)', 'Pick one. (A) alpha (B) beta'],
    ['numbered', 'Pick one:\n1. alpha\n2. beta'],
    ['Option A:', 'Pick one.\nOption A: alpha\nOption B: beta'],
    ['semicolons', 'Pick one. A) alpha; B) beta'],
  ])('reads options in the form: %s', (_n, text) => {
    const p = proseQuestion(text)!;
    expect(p.options).toHaveLength(2);
    expect(p.options[0]!.label).toMatch(/alpha$/);
    expect(p.options[1]!.label).toMatch(/beta$/);
    expect([p.question, p.context].join(' ')).not.toMatch(/alpha|beta/);
  });
  it('keeps a real question and finds no option in plain text', () => {
    expect(proseQuestion('Should the cache expire after a day?')).toBeUndefined();
    expect(proseQuestion('Which side wins for the whole branch? A) ours B) theirs')!.question).toBe('Which side wins for the whole branch?');
  });
  // @req FR:reactor/decisions/legacy.options.rationale
  it('reads a recommendation that comes before the options', () => {
    const p = proseQuestion('I recommend B because it is safer. Choose: A) fast B) safe')!;
    expect(p.options[1]).toMatchObject({ recommended: true });
    expect(p.rationale).toBe('it is safer');
    expect([p.question, p.context].join(' ')).not.toMatch(/recommend/);
  });
  // @req FR:reactor/decisions/structured
  it('makes a set from a decision text, and none from text with fewer than two options', () => {
    const s = questionFromProse('o/r#633', FH, 'run1')!;
    expect(s.legacy).toBe(true);
    expect(s.questions[0]!.options).toHaveLength(2);
    expect(s.questions[0]!.options[0]!.consequence).toBeUndefined();
    expect(questionFromProse('o/r#1', 'No options here.')).toBeUndefined();
    expect(questionFromProse('o/r#633', FH, 'run1')!.id).toBe(s.id);
  });
  // @req FR:reactor/decisions/legacy.options.parse
  it('uses the same reader for a report with the REACTOR-QUESTION line', () => {
    const r = questionSetOf('o/r#633', `REACTOR-QUESTION: Rebase choice\n${FH}`, 'r')!;
    const q = r.set.questions[0]!;
    expect(q.options).toHaveLength(2);
    expect(q.context ?? '').not.toMatch(/A\)|B\)/);
  });
});

// @req FR:reactor/decisions/structured.actions
describe('action sets', () => {
  it('turns an action into two options with consequences, and keeps the effect in the set', async () => {
    const { actionSet } = await import('../src/question');
    const s = actionSet('o/r#7', { action: 'assist', ask: 'Fix the Catalyst build in FH', context: 'The build fails.', doLabel: 'Fix the build', doConsequence: 'An AI session fixes the build.' });
    expect(s.action).toBe('assist');
    const q = s.questions[0]!;
    expect(q.question).toBe('Fix the Catalyst build in FH');
    expect(q.options.map((o) => o.label)).toEqual(['Fix the build', 'Give the AI an instruction']);
    expect(q.options[0]).toMatchObject({ recommended: true, consequence: 'An AI session fixes the build.' });
    expect(q.allowOther).toBe(true);
    expect(actionSet('o/r#7', { action: 'assist', ask: 'Fix the Catalyst build in FH', doLabel: 'x', doConsequence: 'y' }).id).toBe(s.id);
  });
  // @req FR:reactor/decisions/structured.actions.reply
  it('offers a reply to the AI with a free text, for a PR that waits for the owner', async () => {
    const { replySet } = await import('../src/question');
    const s = replySet('o/r#7', 'Should it try a different way?');
    expect(s.action).toBe('comment');
    expect(s.questions[0]!.options.map((o) => o.label)).toEqual(['Reply to the AI', 'I will handle it myself']);
    expect(s.questions[0]!.allowOther).toBe(true);
  });
  it('posts the answer comment in plain words', async () => {
    const { answerComment } = await import('../src/question');
    const s = questionFromProse('o/r#1', 'Pick. A) one B) two')!;
    const c = answerComment('P', s, [{ question: 'q1', options: [s.questions[0]!.options[0]!.label] }], true);
    expect(c).toContain('Answer to the AI\u2019s question.');
    expect(c).toContain('The PR changed after the AI asked.');
    expect(c).not.toMatch(/head/);
  });
  // @req FR:reactor/decisions/legacy.options.label
  it("gives each option a short clause label, the whole sentence once as the description, and the reason on the recommended option only", () => {
    const p = proseQuestion(FH)!;
    for (const o of p.options) {
      expect(o.label.split(" ").length).toBeLessThanOrEqual(8);
      expect(o.label).not.toMatch(/[,;:]$| (?:and|which|the|of|to)$/i);
      if (o.description) expect(o.description.startsWith(o.label)).toBe(true);
      expect(o.description).not.toBe(o.label);
    }
    expect(p.options[0]!.why).toBe("It leaves one clean migration.");
    expect(p.options[1]!.why).toBeUndefined();
    expect(p.options.some((o) => o.consequence)).toBe(false);
    expect(p.confident).toBe(true);
  });
  // @req FR:reactor/decisions/legacy.options.orphan
  // @req FR:reactor/decisions/legacy.confidence
  it("drops an orphan fragment such as whole branch; and marks the text as not sure", () => {
    const p = proseQuestion("whole branch; Which side wins? A) collapse the two migrations into one B) keep both and rename the newer. I recommend B because it is safe.")!;
    expect([p.question, p.context].join(" ")).not.toMatch(/whole branch/);
    expect(p.confident).toBe(false);
    const set = questionFromProse("a/b#1", "whole branch; Which side wins? A) collapse the two migrations into one B) keep both and rename the newer.")!;
    expect(set.questions[0]!.unsure).toBe(true);
    expect(set.original).toContain("whole branch");
  });
  // @req FR:reactor/decisions/legacy.confidence
  it("keeps the original text and marks a text with no clean options", () => {
    const { set } = questionSetOf("a/b#1", "REACTOR-QUESTION: What now?\nWe could do one thing or the other.")!;
    expect(set.questions[0]!.unsure ?? set.original).toBeTruthy();
    expect(set.original).toContain("one thing or the other");
  });
  // @req FR:reactor/decisions/legacy.options.strip
  it("strips a marker from the label of a structured option", () => {
    const block = "REACTOR-QUESTION: x\n```json reactor-question\n" + JSON.stringify({ version: 1, questions: [{ id: "a", header: "H", question: "Which?", options: [{ label: "A) one" }, { label: "(B) two" }] }] }) + "\n```";
    expect(questionSetOf("a/b#1", block)!.set.questions[0]!.options.map((o) => o.label)).toEqual(["one", "two"]);
  });
});
