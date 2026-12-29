/**
 * The one source of the text of a decision card: its questions, each with a context paragraph and answer options.
 * A card exists only when the agent asked a specific question. A bare word, such as the verdict escalate, is never card text, and there is no generic question.
 * @req FR:reactor/decisions/quality.card
 */
import type { RowDetail } from './schema';
import { prRef } from './prRef';
import { CARD_OPTIONS } from './question';

/** A word or a state that says nothing: it never stands alone as a title, a question, a cause, or a button. */
// @req FR:reactor/decisions/quality.invariant
export const BARE_WORDS = /^(escalate|escalated|escalation|ok|okay|nothing changed|decision|decide|attention|yes|no|n\/a|none|blocked|waiting|unknown|skip|approve|wait|publish|changes)\.?$/i;

/** True for empty text and for a bare word. */
export const isBare = (s: string | undefined): boolean => !s || !s.trim() || BARE_WORDS.test(s.trim());

/** Stock lines and generic questions that name nothing specific. */
const STOCK = /^(the ai review (needs|escalated|gave)|your decision is due|needs your decision|open the pr and decide|what should happen\b)/i;
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
/** A question that is specific: a sentence that ends with a question mark, is no bare word, and is no stock line. */
export const isQuestion = (s: string | undefined): s is string => !!s && !isBare(s) && !STOCK.test(s.trim()) && /\?\s*$/.test(s.trim()) && words(s) >= 2;

/** What an option does: open the PR, run Assist, or send the answer to the agent as a reply. */
export type OptionAction = 'open' | 'assist' | 'settings' | 'reply';
export interface CardOption { label: string; action: OptionAction }
export interface CardQuestion { /** The id of the question in the escalation block, as `{pr}-{n}`. @req FR:reactor/decisions/format.driver */ id?: string; pr?: number; question: string; context: string; options: CardOption[]; /** The card offers a text box whose reply goes to the agent. */ allowText: boolean }
export interface DecisionCard { /** The first question: the title of the card. */ title: string; questions: CardQuestion[] }

/** The title of a row for a card: its subject, else its title, else its repo and number; never a bare word. */
export const cardTitle = (r: { repo: string; number: number; title: string; detail?: { subject?: string } }): string => [r.detail?.subject, r.title].find((x) => !isBare(x)) ?? prRef(r.repo, r.number);

const clean = (s: string | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
/** A context paragraph that explains the question: the stored reasoning, never a bare word or a stock line. */
const contextOf = (...parts: (string | undefined)[]): string => parts.map(clean).filter((p) => p && !isBare(p) && !STOCK.test(p)).join(' ');

/**
 * The card of a decision, or undefined when the agent asked no specific question: it is no decision.
 * @req FR:reactor/decisions/quality.card
 * @req FR:reactor/decisions/quality.card.shape
 */
export function cardOf(d: Pick<RowDetail, 'question' | 'ask' | 'proposal' | 'problem' | 'context'>): DecisionCard | undefined {
  const set = d.question;
  const own: CardQuestion[] = (set?.questions ?? []).filter((q) => isQuestion(q.question)).map((q) => ({
    id: q.id,
    ...(q.pr ? { pr: q.pr } : {}),
    question: clean(q.question),
    context: contextOf(q.context, set?.questions.length === 1 ? d.context : undefined, set?.questions.length === 1 ? d.problem : undefined),
    options: q.options.filter((o) => !isBare(o.label)).slice(0, 4).map((o, i) => ({ label: o.label, action: i === 0 && set?.action && set.action !== 'chat' && set.action !== 'followup' ? (set.action === 'comment' ? 'reply' : set.action) : 'reply' })),
    allowText: q.allowOther !== false,
  }));
  // A question with fewer than two options cannot be answered in one click: it is no card. @req FR:reactor/decisions/card.shape
  const ready = own.filter((q) => q.options.length >= CARD_OPTIONS.min);
  return ready.length ? { title: ready[0]!.question, questions: ready } : undefined;
}
