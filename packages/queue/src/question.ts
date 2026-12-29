/**
 * The structured question of an AI session: the format the agent emits, the reader, the legacy reader, and the text of the answer comment.
 * Pure functions: no I/O. All text is untrusted agent text.
 * @req FR:reactor/decisions/format
 * @req FR:reactor/decisions/legacy
 */

// @req FR:reactor/decisions/$option
export interface QuestionOption { /** The place in the block of the agent, when the card moved the option. */ index?: number; label: string; description?: string; recommended?: boolean; consequence?: string; /** Why the AI recommends it; set on the recommended option only. */ why?: string }
// @req FR:reactor/decisions/$question
export interface Question { /** The PR the question is about, when known. @req FR:reactor/decisions/format.driver */ pr?: number; /** The reader was not sure of the text: the original shows, and no option is preselected. @req FR:reactor/decisions/legacy.confidence */ unsure?: boolean; id: string; header: string; question: string; context?: string; options: QuestionOption[]; multiSelect?: boolean; allowOther?: boolean; links?: { label: string; url: string }[] }
// @req FR:reactor/decisions/$answer
export interface Answer { question: string; options: string[]; other?: string; note?: string }
export type QuestionState = 'open' | 'answered' | 'stale' | 'dismissed' | 'replaced';
/** The question of one run, with what Host adds. @req FR:reactor/decisions/$question-set */
/** What the answer does when it is no comment of the AI: Assist, Settings, a comment of the owner, a follow-up, or a permission of the chat. @req FR:reactor/decisions/structured.actions */
export type SetAction = 'assist' | 'settings' | 'comment' | 'followup' | 'chat';
export interface QuestionSet { /** Where the question came from: a chat of the owner, whose tool call waits for the answer. @req FR:reactor/chat/ask.decision */ source?: 'chat' | 'tori'; /** The action Tori proposes, for a question with the source tori: it runs only when the owner confirms. @req FR:reactor/chat/tori.propose */ tori?: { kind: string; key: string; text: string; payload?: Record<string, unknown> }; /** The chat and the ask that wait, for a question with the source chat. */ chat?: { chatId: string; askId: string; /** The text of each question as the agent wrote it, which keys the answer. */ texts?: string[] }; /** The blockers, one short plain line each, apart from the question. @req FR:reactor/sweep-driver/auto.resolve.pass */ facts?: string[]; /** Deep context for the collapsed More context block: who said what, and what the AI tried. @req FR:reactor/decisions/context.more */ more?: string; /** The text as the agent wrote it, kept when the reader was not sure. @req FR:reactor/decisions/legacy.confidence */ original?: string; action?: SetAction; version: 1; id: string; summary: string; questions: Question[]; legacy?: boolean; state?: QuestionState; asked?: string; run?: string; head?: string; draft?: Answer[]; answeredAt?: string; commentUrl?: string }

export const LIMITS = { header: 24, question: 300, context: 6000, label: 60, text: 4000, optionsMin: 2, optionsMax: 6 } as const;

/** Cuts text at a word, with no ellipsis. */
// @req FR:reactor/decisions/format.parse.cut
export const cutWord = (s: string, n: number): string => {
  const t = s.trim();
  if (t.length <= n) return t;
  const c = t.slice(0, n);
  const i = c.lastIndexOf(' ');
  return (i > n * 0.5 ? c.slice(0, i) : c).trim();
};
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** A stable id from the PR, the run, and the summary. @req FR:reactor/decisions/format.id */
export function setId(key: string, run: string | undefined, summary: string): string {
  let h = 5381;
  const s = `${key.toLowerCase()}|${run ?? ''}|${summary.toLowerCase().replace(/\W+/g, ' ').trim()}`;
  for (let i = 0; i < s.length; i += 1) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return `q${h.toString(36)}`;
}

const FENCE = /```json reactor-question\s*\n([\s\S]*?)\n\s*```/;
const LINE = /^\s*REACTOR-QUESTION:[ \t]*(.*)$/m;

/** The summary line and the raw text after it, or undefined when the report asks nothing. */
export function questionText(report: string | undefined): { summary: string; rest: string } | undefined {
  const m = LINE.exec(report ?? '');
  if (!m) return undefined;
  const after = (report ?? '').slice(m.index + m[0].length);
  const lines = [m[1]!.trim(), after.replace(FENCE, '').trim()].filter(Boolean).join('\n');
  return { summary: m[1]!.trim() || lines.split('\n')[0]!, rest: lines };
}

/** Reads the block into questions; a bad block gives a reason. @req FR:reactor/decisions/format.parse */
// @req FR:reactor/decisions/format.input
// @req FR:reactor/decisions/format.input.question
// @req FR:reactor/decisions/format.input.options
// @req FR:reactor/decisions/format.input.flags
// @req FR:reactor/decisions/format.input.links
export function parseBlock(report: string | undefined): { questions: Question[] } | { bad: string } | undefined {
  const m = FENCE.exec(report ?? '');
  if (!m) return undefined;
  let raw: unknown;
  try { raw = JSON.parse(m[1]!); } catch { return { bad: 'The block is not valid JSON.' }; }
  const o = raw as { version?: unknown; questions?: unknown };
  if (o?.version !== undefined && o.version !== 1) return { bad: 'The block has a version Reactor does not know.' };
  if (!Array.isArray(o.questions) || !o.questions.length) return { bad: 'The block holds no question.' };
  const seen = new Set<string>();
  const questions: Question[] = [];
  // The driver protocol has no version; its first option is the recommended one. @req FR:reactor/decisions/format.driver
  const driver = o.version === undefined;
  let n = 0;
  for (const q of (o.questions as Record<string, unknown>[])) {
    n++;
    const pr = Number.isInteger(q?.pr) && (q.pr as number) > 0 ? (q.pr as number) : undefined;
    const id = str(q?.id).trim() || `${pr ?? 'q'}-${n}`;
    // A question is never cut. @req FR:reactor/decisions/format.input.question
    const question = str(q?.question).trim();
    const opts = Array.isArray(q?.options) ? (q.options as Record<string, unknown>[]) : [];
    if (!id || seen.has(id) || !question || opts.length < LIMITS.optionsMin) return { bad: 'A question lacks an id, a text, or two options.' };
    seen.add(id);
    const multi = q.multiSelect === true;
    let marked = false;
    const options = opts.slice(0, LIMITS.optionsMax).flatMap((x): QuestionOption[] => {
      const label = cutWord(stripMarker(str(x?.label)), LIMITS.label);
      if (!label) return [];
      // One recommended option for a single choice. @req FR:reactor/decisions/format.parse.recommend
      const rec = x.recommended === true && (multi || !marked);
      if (rec) marked = true;
      const description = str(x.description).trim();
      const consequence = (str(x.consequence) || str(x.action)).trim();
      return [{ label, ...(description ? { description } : {}), ...(rec ? { recommended: true } : {}), ...(consequence ? { consequence } : {}) }];
    });
    if (options.length < LIMITS.optionsMin) return { bad: 'A question lacks two options.' };
    if (driver && !multi && !marked) options[0]!.recommended = true;
    const context = cutWord(str(q.context), LIMITS.context);
    const links = (Array.isArray(q.links) ? (q.links as Record<string, unknown>[]) : []).flatMap((l) => (/^https:\/\/[^\s]+$/.test(str(l?.url)) && str(l?.label).trim() ? [{ label: cutWord(str(l.label), LIMITS.label), url: str(l.url) }] : []));
    questions.push({ id, header: cutWord(str(q.header) || question, LIMITS.header), question, ...(context ? { context } : {}), options, multiSelect: multi, allowOther: q.allowText !== undefined ? q.allowText === true : q.allowOther !== false, ...(pr ? { pr } : {}), ...(links.length ? { links } : {}) });
  }
  return questions.length ? { questions } : { bad: 'The block holds no usable question.' };
}

// @req FR:reactor/decisions/legacy.options.recommend
const RECO = /(?:[;,]\s*|\s+)?\b(?:I\s+recommend|I\s+suggest|my\s+recommendation\s+is|recommend)\s+(?:option\s+)?\(?([A-F]|\d)\)?(?:\s+(?:because|since)\s+([^.?!]*))?[.?!]?/i;
const GENERIC = /\s*\b(?:Which\s+(?:one|option|do\s+you[^?]*|should\s+[^?]*)|What\s+should\s+(?:I|we)\s+do|Your\s+call|Please\s+(?:choose|pick|decide))\s*[?.]?\s*$/i;
const LETTER = /(?<![A-Za-z0-9])(?:\(([A-F])\)|([A-F])\)|Option\s+([A-F])\s*[:.)-])\s*(?=\S)/g;
const NUMBER = /(?:^|\n)[ \t]*(\d)[.)][ \t]+/g;

interface Mark { key: string; at: number; end: number }
/** The markers of one run A, B, C... (or 1, 2, 3...) in order, starting at the first. */
function marks(text: string, re: RegExp, first: string, next: (k: string) => string): Mark[] {
  const all = [...text.matchAll(re)].map((m) => ({ key: (m[1] ?? m[2] ?? m[3])!.toUpperCase(), at: m.index!, end: m.index! + m[0].length }));
  const out: Mark[] = [];
  let want = first;
  for (const m of all) if (m.key === want && m.at >= (out.at(-1)?.end ?? 0)) { out.push(m); want = next(want); }
  return out;
}

export interface Prose { question: string; context?: string; options: QuestionOption[]; rationale?: string; /** False when the reader dropped a fragment, or the text has no clean question or option list. */ confident: boolean }

const WORDS = 8;
const STOP = new Set(['the', 'a', 'an', 'of', 'to', 'and', 'or', 'which', 'that', 'with', 'in', 'on', 'for', 'is', 'are', 'by', 'then', 'but']);
/** The short label of an option: its first clause, at most 8 words, cut at a clause boundary and never at a function word. @req FR:reactor/decisions/legacy.options.label */
export function clauseLabel(text: string): string {
  const t = text.trim().replace(/\s+/g, ' ');
  const m = /^(.*?)(?:\s+[-–—]\s+|[;:,.(]\s*|\s+(?:which|so that|because|since|but)\s+)/.exec(t + '.');
  let head = (m?.[1] ?? t).trim();
  let w = head.split(' ');
  if (w.length > WORDS) { w = w.slice(0, WORDS); while (w.length > 2 && STOP.has(w.at(-1)!.toLowerCase())) w.pop(); head = w.join(' '); }
  return head.replace(/[\s;,.:]+$/, '');
}
/** Drops a leading A) or (A) or 1. marker from a label. @req FR:reactor/decisions/legacy.options.strip */
export const stripMarker = (l: string): string => l.replace(/^\s*(?:\(([A-F]|\d)\)|([A-F]|\d)[).:])\s+/, '');

/**
 * Reads a free-text question: the stem, the options, the recommendation with its reason, and no generic closing question.
 * Undefined when the text holds fewer than two options.
 * @req FR:reactor/decisions/legacy.options.parse
 */
export function proseQuestion(input: string): Prose | undefined {
  let text = input.replace(/\r\n?/g, '\n');
  // The recommendation leaves the text and becomes the recommended option and its reason. @req FR:reactor/decisions/legacy.options.rationale
  const rec = RECO.exec(text);
  let recKey: string | undefined;
  let rationale: string | undefined;
  if (rec) { recKey = rec[1]!.toUpperCase(); rationale = rec[2]?.trim(); text = text.slice(0, rec.index) + text.slice(rec.index + rec[0].length); }
  const found = marks(text, LETTER, 'A', (k) => String.fromCharCode(k.charCodeAt(0) + 1));
  const list = found.length >= 2 ? found : marks(text, NUMBER, '1', (k) => String(Number(k) + 1));
  if (list.length < 2) return undefined;
  const clip = (t: string) => t.trim().replace(/[\s;,.:]+$/, '').replace(/\s+/g, ' ');
  const chosen = list.slice(0, LIMITS.optionsMax);
  let confident = chosen.every((m, i) => m.key === (found.length >= 2 ? String.fromCharCode(65 + i) : String(i + 1)));
  const options = chosen.map((m, i): QuestionOption => {
    let body = text.slice(m.end, chosen[i + 1]?.at ?? (list[chosen.length]?.at ?? text.length));
    // A closing generic question belongs to no option. @req FR:reactor/decisions/legacy.options.tail
    if (i === chosen.length - 1) body = body.replace(GENERIC, '');
    const t = clip(body);
    if (t.split(' ').length < 2) confident = false;
    const label = clauseLabel(t) || cutWord(t, LIMITS.label);
    const isRec = recKey === m.key;
    const why = isRec && rationale ? `${rationale[0]!.toUpperCase()}${rationale.slice(1)}.` : undefined;
    // The whole sentence is the description, once; a label that is the whole sentence needs none.
    const description = t.length > label.length ? t : undefined;
    return { label: cutWord(label, LIMITS.label), ...(description ? { description } : {}), ...(isRec ? { recommended: true } : {}), ...(why ? { why } : {}) };
  });
  const stem = text.slice(0, list[0]!.at).replace(GENERIC, '').trim().replace(/[\s;,:]+$/, '').trim();
  const sentences = stem.split(/(?<=[.?!;])\s+/).filter(Boolean);
  // A short orphan with no end mark, such as "whole branch;", is a fragment: it is dropped. @req FR:reactor/decisions/legacy.options.orphan
  const solid = sentences.filter((x) => /[.?!]$/.test(x) || x.split(/\s+/).length > 4).map((x) => x.replace(/;$/, ''));
  if (solid.length !== sentences.length) confident = false;
  const last = solid.at(-1) ?? '';
  const q = !solid.length ? 'Choose one option.' : last.endsWith('?') ? last : solid[0]!;
  const rest = solid.filter((x) => x !== q).join(' ');
  return { question: cutWord(q.replace(/[;,:]+$/, ''), LIMITS.question), ...(rest ? { context: rest } : {}), options, ...(rationale ? { rationale } : {}), confident };
}

/** Best-effort options from a free-text question. @req FR:reactor/decisions/legacy.options */
export const legacyOptions = (text: string): QuestionOption[] => proseQuestion(text)?.options ?? [];

/** A set from the prose of a decision, or undefined when the prose holds fewer than two options. @req FR:reactor/decisions/structured */
export function questionFromProse(key: string, text: string, run?: string): QuestionSet | undefined {
  const p = proseQuestion(text);
  if (!p) return undefined;
  const summary = cutWord(p.question, LIMITS.question);
  const q: Question = { id: 'q1', header: 'Question', question: p.question, ...(p.context ? { context: p.context } : {}), options: p.options, multiSelect: false, allowOther: true, ...(p.confident ? {} : { unsure: true }) };
  return { version: 1, id: setId(key, run, summary), summary, questions: [q], legacy: true, state: 'open', ...(p.confident ? {} : { original: text }), ...(run ? { run } : {}) };
}

/** The set of a decision with its own action: the action and the option to leave it. @req FR:reactor/decisions/structured.actions */
export function actionSet(key: string, a: { action: SetAction; ask: string; context?: string; doLabel: string; doConsequence: string; run?: string }): QuestionSet {
  const question = cutWord(a.ask, LIMITS.question);
  const q: Question = { id: 'q1', header: 'Decision', question, ...(a.context ? { context: a.context } : {}), options: [{ label: cutWord(a.doLabel, LIMITS.label), recommended: true, consequence: a.doConsequence }, { label: 'Give the AI an instruction', consequence: 'Only the AI sees it. It is not posted to the PR.' }], multiSelect: false, allowOther: true };
  return { version: 1, id: setId(key, a.run, question), summary: question, questions: [q], state: 'open', action: a.action, ...(a.run ? { run: a.run } : {}) };
}

/** The set of a PR that waits for a reply of the owner. @req FR:reactor/decisions/structured.actions.reply */
export function replySet(key: string, ask: string, context?: string): QuestionSet {
  const question = cutWord(ask, LIMITS.question);
  const q: Question = { id: 'q1', header: 'Reply', question, ...(context ? { context } : {}), options: [{ label: 'Reply to the AI', recommended: true, consequence: 'Your reply becomes a comment on the PR. The AI then continues.' }, { label: 'I will handle it myself', consequence: 'Reactor stops asking until the PR changes.' }], multiSelect: false, allowOther: true };
  return { version: 1, id: setId(key, undefined, question), summary: question, questions: [q], state: 'open', action: 'comment' };
}

/** True when a text asks for nothing but a rerun of CI, which Reactor does itself. @req FR:reactor/sweep-driver/checks.rerun.ask */
export const isRerunAsk = (text: string): boolean => /\b(?:re-?run|re-?trigger|restart)\w*\b[^.?]{0,60}\b(?:ci|checks?|workflows?|jobs?|builds?)\b|\b(?:ci|checks?|workflows?|jobs?)\s+re-?run\b/i.test(text) && !/\b(?:or|then)\b/i.test(text);

/** The question set of a report: the block, else the legacy text; undefined when the report asks nothing. @req FR:reactor/decisions/format.parse.bad */
export function questionSetOf(key: string, report: string | undefined, run?: string): { set: QuestionSet; bad?: string } | undefined {
  const t = questionText(report);
  if (!t) return undefined;
  const id = setId(key, run, t.summary);
  const block = parseBlock(report);
  if (block && 'questions' in block ? block.questions.every((x) => isRerunAsk(x.question)) : isRerunAsk(t.summary)) return undefined;
  // A question always belongs to the PR of its report: a PR number inside the block never moves it, so no report can ask or take an answer for another PR. @req FR:reactor/decisions/format.driver
  const keyPr = Number(/#(\d+)$/.exec(key)?.[1]) || undefined;
  if (block && 'questions' in block) return { set: { version: 1, id, summary: t.summary, questions: block.questions.map((x) => (keyPr && x.pr !== keyPr ? { ...x, pr: keyPr } : x)), state: 'open', ...(run ? { run } : {}) } };
  // The options and the closing question leave the problem text. @req FR:reactor/decisions/legacy.options.parse
  const p = proseQuestion(t.rest);
  const q: Question = p
    ? { id: 'q1', header: 'Question', question: p.question, ...(p.context ? { context: p.context } : {}), options: p.options, multiSelect: false, allowOther: true, ...(p.confident ? {} : { unsure: true }) }
    : { id: 'q1', header: 'Question', question: cutWord(t.summary, LIMITS.question), context: t.rest, options: [], multiSelect: false, allowOther: true };
  return { set: { version: 1, id, summary: t.summary, questions: [q], legacy: true, state: 'open', ...(!p || !p.confident ? { original: t.rest } : {}), ...(run ? { run } : {}) }, ...(block ? { bad: block.bad } : {}) };
}

/** How many options a card holds. @req FR:reactor/decisions/card.shape */
export const CARD_OPTIONS = { min: 2, max: 4 } as const;

/**
 * The set as a card shows it: the recommended option first with its reason, free text, and one context. Undefined when the set has another shape, so it never shows.
 * @req FR:reactor/decisions/card.shape
 */
export function askCard(set: QuestionSet | undefined): QuestionSet | undefined {
  if (!set?.questions.length) return undefined;
  const questions: Question[] = [];
  for (const q of set.questions) {
    const rec = q.options.findIndex((o) => o.recommended);
    const first = q.options[rec];
    if (!q.question.trim() || q.unsure || q.options.length < CARD_OPTIONS.min || q.options.length > CARD_OPTIONS.max || !first || !(first.why ?? first.description ?? first.consequence)?.trim()) return undefined;
    const options = q.options.map((o, i) => ({ ...o, index: o.index ?? i }));
    const context = q.context?.trim() || (set.summary.trim() !== q.question.trim() ? set.summary.trim() : '');
    questions.push({ ...q, ...(context ? { context } : {}), options: [options[rec]!, ...options.filter((_, i) => i !== rec)], allowOther: true });
  }
  return { ...set, questions };
}

/** What a run is told, so a question for the owner comes back as a card. @req FR:reactor/decisions/card.shape */
export const QUESTION_FORMAT = 'Ask only when the owner must choose or approve something you cannot settle yourself. Then end your report with one line `REACTOR-QUESTION: {one-line summary}` and a fenced block that starts ```json reactor-question and holds {"version":1,"questions":[{"id":"q1","header":"Two words","question":"The whole question?","context":"One short line.","options":[{"label":"At most 8 words","description":"Why you recommend it","recommended":true,"consequence":"What happens"},{"label":"...","consequence":"..."}]}]}. Give 2 to 4 options, the recommended one first with its reason.';

/** Why the answers do not fit the set, or undefined. @req FR:reactor/decisions/submit.validate */
export function answerProblem(set: QuestionSet, answers: Answer[]): string | undefined {
  for (const q of set.questions) {
    const a = answers.find((x) => x.question === q.id);
    const chosen = a?.options ?? [];
    const other = a?.other?.trim() ?? '';
    if (chosen.some((c) => !q.options.some((o) => o.label === c))) return `An option of "${q.header}" does not exist.`;
    if ([other, a?.note ?? ''].some((t) => t.length > LIMITS.text)) return `A text of "${q.header}" is too long.`;
    if (!q.multiSelect && chosen.length > 1) return `"${q.header}" takes one option.`;
    if (!chosen.length && !(q.allowOther !== false && other)) return `"${q.header}" has no answer.`;
  }
  return undefined;
}

/** The marker that makes a second submit find the first comment. @req FR:reactor/decisions/submit.comment */
export const answerMarker = (id: string): string => `<!-- reactor-answer:${id} -->`;

/** The block the agent reads: zero-based option index, or text. @req FR:reactor/decisions/answer.block */
export function answerBlock(set: QuestionSet, answers: Answer[]): string {
  const out: { pr?: number; id: string; option?: number; text?: string }[] = [];
  for (const q of set.questions) {
    const a = answers.find((x) => x.question === q.id);
    if (!a) continue;
    const pr = q.pr;
    for (const label of a.options) {
      const at = q.options.findIndex((o) => o.label === label);
      const i = at >= 0 ? q.options[at]!.index ?? at : at;
      out.push(i >= 0 ? { ...(pr ? { pr } : {}), id: q.id, option: i } : { ...(pr ? { pr } : {}), id: q.id, text: label });
    }
    if (a.other?.trim()) out.push({ ...(pr ? { pr } : {}), id: q.id, text: a.other.trim() });
  }
  return '```json reactor-answers\n' + JSON.stringify({ answers: out }) + '\n```';
}

/** The comment that answers a set, as plain Markdown. @req FR:reactor/decisions/submit.comment.text */
export function answerComment(prefix: string, set: QuestionSet, answers: Answer[], stale = false): string {
  const parts = set.questions.map((q) => {
    const a = answers.find((x) => x.question === q.id);
    const what = [...(a?.options ?? []), ...(a?.other?.trim() ? [a.other.trim()] : [])].map((x) => `- ${x}`).join('\n');
    return `**${q.header}:** ${q.question}\n${what}${a?.note?.trim() ? `\n\nNote: ${a.note.trim()}` : ''}`;
  });
  return [`${prefix} Answer to the AI’s question.`, ...(stale ? ['The PR changed after the AI asked.'] : []), '', parts.join('\n\n'), '', answerBlock(set, answers), '', answerMarker(set.id)].join('\n');
}
