/**
 * The one source of the text of a decision card: the question, the cause, and at least two actions that start with a verb.
 * A bare word such as the verdict `escalate` is never card text; it is expanded from the facts of the PR or the reasoning of the review, and a PR with neither is no decision.
 * @req FR:reactor/decisions/quality.card
 */
import type { RowDetail } from './schema';

/** A word or a state that says nothing: it never stands alone as a title, a question, a cause, or a button. */
export const BARE_WORDS = /^(escalate|escalated|escalation|ok|okay|nothing changed|decision|decide|attention|yes|no|n\/a|none|blocked|waiting|unknown|skip|approve|wait|publish|changes)\.?$/i;

/** True for empty text and for a bare word. */
export const isBare = (s: string | undefined): boolean => !s || !s.trim() || BARE_WORDS.test(s.trim());

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
/** A reasoning text that has substance: not a bare word, and at least six words. */
/** Stock lines that name no fact. */
const STOCK = /^(the ai review (needs|escalated|gave)|your decision is due|needs your decision|open the pr and decide)/i;
const substantial = (s: string | undefined): s is string => !!s && !isBare(s) && !STOCK.test(s.trim()) && words(s) >= 6;

/** The title of a row for a card: its subject, else its title, else its repo and number; never a bare word. */
export const cardTitle = (r: { repo: string; number: number; title: string; detail?: { subject?: string; card?: { title: string } } }): string => [r.detail?.subject, r.detail?.card?.title, r.title].find((x) => !isBare(x)) ?? `${r.repo} #${r.number}`;

export interface DecisionCard { title: string; question: string; cause: string; actions: string[] }

/** The facts of a PR that hold it, in plain words, from the blockers of its row. */
export function factsOf(d: Pick<RowDetail, 'blockers'>): { cause: string[]; short: string[]; actions: string[] } {
  const b = d.blockers;
  const cause: string[] = [];
  const actions: string[] = [];
  const short: string[] = [];
  if (b?.threads) { const n = b.threads.count; cause.push(`${n} open thread${n === 1 ? '' : 's'}${b.threads.snippet ? `, the last says "${b.threads.snippet.slice(0, 80)}"` : ''}`); actions.push(`Read the open thread${n === 1 ? '' : 's'}`); short.push(`${n} open thread${n === 1 ? '' : 's'}`); }
  const failing = b?.checks?.filter((c) => c.state === 'fail') ?? [];
  if (failing.length) { cause.push(`failing check${failing.length === 1 ? '' : 's'}: ${failing.slice(0, 2).map((c) => c.name).join(', ')}`); actions.push('Open the failing checks'); short.push(`${failing.length} failing check${failing.length === 1 ? '' : 's'}`); }
  if (b?.conflict) { cause.push('a merge conflict'); actions.push('Resolve the merge conflict'); short.push('a merge conflict'); }
  if (b?.changes?.length) { cause.push(`changes requested by ${b.changes.join(', ')}`); actions.push('Open the change request'); short.push('changes requested'); }
  return { cause, short, actions };
}

/**
 * The card of a decision, or undefined when the PR has neither facts nor reasoning to ask about: it is no decision.
 * @req FR:reactor/decisions/quality.card
 */
export function cardOf(title: string, d: RowDetail, ref: string): DecisionCard | undefined {
  const f = factsOf(d);
  const reasoning = [d.problem, d.context, d.proposal, d.why].find(substantial);
  if (!f.cause.length && !reasoning) return undefined;
  const subject = !isBare(d.subject) ? d.subject! : !isBare(title) ? title : ref;
  const cause = [...f.cause, ...(reasoning ? [reasoning.replace(/\s+/g, ' ').trim()] : [])].join('; ');
  const sum = d.question?.summary;
  const asked = [sum, d.proposal].find((x) => x && !isBare(x) && /\?\s*$/.test(x.trim()))?.trim();
  const question = asked ?? `What should happen with ${subject}${f.short.length ? `, with ${f.short.join(', ')}` : ''}?`;
  const actions = [...new Set([...f.actions, 'Open the PR', 'Run Assist on it'])].slice(0, 3);
  return { title: subject, question, cause, actions };
}
