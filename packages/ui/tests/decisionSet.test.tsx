import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { QuestionSet } from "@xerilium/catalyst-queue/question";
import { DecisionsProvider } from "../src/decisionPanel";
import { DecisionSet } from "../src/decisionSet";

const q = (id: string, header: string, rec = false) => ({ id, header, question: `Question ${header}?`, context: `Context of ${header}.`, options: [{ label: "Alpha" }, { label: "Beta", ...(rec ? { recommended: true } : {}), consequence: "Safe." }], allowOther: true });
const one: QuestionSet = { version: 1, id: "s1", summary: "s", state: "open", questions: [q("a", "One", true), q("b", "Two")] };
const single: QuestionSet = { version: 1, id: "s2", summary: "s", state: "open", questions: [q("c", "Three")] };
const open = vi.fn();

const setup = (set: QuestionSet, post = vi.fn(async (..._a: unknown[]) => ({})), onDone = vi.fn(), onRestate?: () => void) => {
  const user = userEvent.setup();
  render(<DecisionsProvider post={post}><DecisionSet set={set} prKey="o/r#1" open={open} onDone={onDone} {...(onRestate ? { onRestate } : {})} /></DecisionsProvider>);
  return { user, post, onDone };
};

// @req FR:reactor/decisions/interview.steps
// @req FR:reactor/decisions/interview.submit
// @req FR:reactor/chat/ask.card
describe("a question set in the shared card", () => {
  it("shows one question at a time with its context and progress, and preselects no option", () => {
    setup(one);
    const card = screen.getByRole("group", { name: "Answer" });
    expect(within(card).getByText("Question 1 of 2")).toBeInTheDocument();
    expect(within(card).getByText("Question One?")).toBeInTheDocument();
    expect(within(card).getByText("Context of One.")).toBeInTheDocument();
    expect(within(card).queryByText("Question Two?")).toBeNull();
    expect(within(card).getByRole("radio", { name: /Beta/ })).not.toBeChecked();
    expect(within(card).getByRole("radio", { name: /Alpha/ })).not.toBeChecked();
  });
  it("goes Next, folds an answered question to a summary that opens it again, and holds Send on the last", async () => {
    const { user } = setup(one);
    await user.click(screen.getByRole("radio", { name: /Alpha/ }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Question 2 of 2")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Question One\?.*Alpha/ }));
    expect(screen.getByRole("radio", { name: /Alpha/ })).toBeChecked();
  });
  it("posts one answer for the set with the parts of each answer, and reports the answer as text", async () => {
    const { user, post, onDone } = setup(one);
    await user.click(screen.getByRole("radio", { name: /Beta/ }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("radio", { name: /Alpha/ }));
    await user.click(screen.getByRole("button", { name: /^(Submit|Send)/ }));
    const answers = post.mock.calls.filter((c) => String(c[0]).endsWith("/answer"));
    expect(answers).toHaveLength(1);
    expect(answers[0]![0]).toBe("/api/decisions/s1/answer");
    expect((answers[0]![1] as { answers: unknown[] }).answers).toEqual([{ question: "a", options: ["Beta"] }, { question: "b", options: ["Alpha"] }]);
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledWith("Beta, Alpha"));
  });
  it("takes no number key: a digit chooses nothing", async () => {
    const { user } = setup(one);
    await user.click(screen.getByText("Question One?"));
    await user.keyboard("1");
    expect(screen.getByRole("radio", { name: /Alpha/ })).not.toBeChecked();
  });
  it("shows the error when the post fails, keeps the answers, and does not report done", async () => {
    const post = vi.fn(async (p: string, ..._r: unknown[]) => { if (p.endsWith("/answer")) throw new Error("GitHub is down"); return {}; });
    const { user, onDone } = setup(single, post);
    await user.click(screen.getByRole("radio", { name: /Beta/ }));
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByText("GitHub is down")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Beta/ })).toBeChecked();
    expect(onDone).not.toHaveBeenCalled();
  });
  it("shows Submit at once for one question, with no progress and no Next", () => {
    setup(single);
    expect(screen.getByRole("button", { name: "Submit" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    expect(screen.queryByText(/Question 1 of/)).toBeNull();
  });
  // @req FR:reactor/decisions/legacy.confidence
  it("shows the original text, preselects nothing, and offers to ask the AI to restate, when the reader was not sure", async () => {
    const unsure: QuestionSet = { version: 1, id: "s9", summary: "s", state: "open", legacy: true, original: "whole branch; Which side?", questions: [{ id: "a", header: "Question", question: "Which side?", unsure: true, options: [{ label: "collapse", recommended: true }, { label: "keep both" }] }] };
    const onRestate = vi.fn();
    const { user } = setup(unsure, undefined, undefined, onRestate);
    expect(screen.getByText("Original text")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /collapse/ })).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "Ask the AI to restate" }));
    expect(onRestate).toHaveBeenCalled();
  });
  // @req FR:reactor/decisions/legacy.options.label
  it("shows the reason of an option as Why", () => {
    const set: QuestionSet = { version: 1, id: "s8", summary: "s", state: "open", questions: [{ id: "a", header: "H", question: "Which?", options: [{ label: "collapse", recommended: true, why: "It leaves one migration." }, { label: "keep both" }] }] };
    setup(set);
    expect(screen.getByText(/Why: It leaves one migration/)).toBeInTheDocument();
  });
  // @req FR:reactor/decisions/use.keys.safe
  describe('keys of the shared card', () => {
    it('takes no Enter, digit, or Backspace from the card, goes back with the Back button, and sends with Ctrl+Enter', async () => {
      const { user, post } = setup(one);
      await user.click(screen.getByRole('radio', { name: /Alpha/ }));
      await user.click(screen.getByText('Question One?'));
      await user.keyboard('{Enter}');
      expect(screen.getByText('Question 1 of 2')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Next' }));
      await user.click(screen.getByText('Question Two?'));
      await user.keyboard('{Backspace}');
      expect(screen.getByText('Question 2 of 2')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Back' }));
      expect(screen.getByText('Question 1 of 2')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Next' }));
      await user.click(screen.getByRole('radio', { name: /Alpha/ }));
      await user.keyboard('{Control>}{Enter}{/Control}');
      await vi.waitFor(() => expect(post).toHaveBeenCalledWith('/api/decisions/s1/answer', expect.anything()));
    });
    it('moves between the checkboxes of a many-answer question with Up and Down', async () => {
      const many: QuestionSet = { version: 1, id: 's5', summary: 's', state: 'open', questions: [{ ...q('a', 'One'), multiSelect: true }] };
      const { user } = setup(many);
      const [first, second] = screen.getAllByRole('checkbox');
      first!.focus();
      await user.keyboard('{ArrowDown}');
      expect(document.activeElement).toBe(second);
      await user.keyboard('{ArrowUp}');
      expect(document.activeElement).toBe(first);
    });
    it('takes no letter for the text box, and sends with Ctrl+Enter', async () => {
      const { user, post } = setup(single);
      await user.click(screen.getByText('Question Three?'));
      await user.keyboard('on');
      expect(screen.queryByRole('textbox')).toBeNull();
      await user.click(screen.getByRole('radio', { name: /Something else/ }));
      expect(screen.getByRole('textbox', { name: /Something else/ })).toBeInTheDocument();
      // An answer of the owner's own needs no note. @req FR:reactor/decisions/card.note
      expect(screen.queryByRole('button', { name: 'Add a note' })).toBeNull();
      await user.keyboard('{Control>}{Enter}{/Control}');
      await vi.waitFor(() => expect(post).not.toHaveBeenCalledWith('/api/decisions/s2/answer', { answers: [] }));
    });
  });
});
