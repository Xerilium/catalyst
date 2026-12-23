/**
 * The structured question of an AI session: the format the agent emits, the reader, the legacy reader, and the text of the answer comment.
 * Pure functions: no I/O. All text is untrusted agent text.
 * @req FR:reactor/decisions/format
 * @req FR:reactor/decisions/legacy
 */

export interface QuestionOption { label: string; description?: string; recommended?: boolean; consequence?: string }
export interface Question { id: string; header: string; question: string; context?: string; options: QuestionOption[]; multiSelect?: boolean; allowOther?: boolean; links?: { label: string; url: string }[] }
export interface Answer { question: string; options: string[]; other?: string; note?: string }
export type QuestionState = 'open' | 'answered' | 'stale' | 'dismissed' | 'replaced';
/** The question of one run, with what Host adds. @req FR:reactor/decisions/$question-set */
export interface QuestionSet { version: 1; id: string; summary: string; questions: Question[]; legacy?: boolean; state?: QuestionState; asked?: string; run?: string; head?: string; draft?: Answer[]; answeredAt?: string; commentUrl?: string }

export const LIMITS = { questions: 4, header: 24, question: 300, context: 6000, label: 60, text: 4000, optionsMin: 2, optionsMax: 6 } as const;

/** Cuts text at a word, with no ellipsis. */
const cutWord = (s: string, n: number): string => {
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
export function parseBlock(report: string | undefined): { questions: Question[] } | { bad: string } | undefined {
  const m = FENCE.exec(report ?? '');
  if (!m) return undefined;
  let raw: unknown;
  try { raw = JSON.parse(m[1]!); } catch { return { bad: 'The block is not valid JSON.' }; }
  const o = raw as { version?: unknown; questions?: unknown };
  if (o?.version !== 1) return { bad: 'The block has a version Reactor does not know.' };
  if (!Array.isArray(o.questions) || !o.questions.length) return { bad: 'The block holds no question.' };
  const seen = new Set<string>();
  const questions: Question[] = [];
  for (const q of (o.questions as Record<string, unknown>[]).slice(0, LIMITS.questions)) {
    const id = str(q?.id).trim();
    const question = cutWord(str(q?.question), LIMITS.question);
    const opts = Array.isArray(q?.options) ? (q.options as Record<string, unknown>[]) : [];
    if (!id || seen.has(id) || !question || opts.length < LIMITS.optionsMin) return { bad: 'A question lacks an id, a text, or two options.' };
    seen.add(id);
    const multi = q.multiSelect === true;
    let marked = false;
    const options = opts.slice(0, LIMITS.optionsMax).flatMap((x): QuestionOption[] => {
      const label = cutWord(str(x?.label), LIMITS.label);
      if (!label) return [];
      // One recommended option for a single choice. @req FR:reactor/decisions/format.parse.recommend
      const rec = x.recommended === true && (multi || !marked);
      if (rec) marked = true;
      const description = str(x.description).trim();
      const consequence = str(x.consequence).trim();
      return [{ label, ...(description ? { description } : {}), ...(rec ? { recommended: true } : {}), ...(consequence ? { consequence } : {}) }];
    });
    if (options.length < LIMITS.optionsMin) return { bad: 'A question lacks two options.' };
    const context = cutWord(str(q.context), LIMITS.context);
    const links = (Array.isArray(q.links) ? (q.links as Record<string, unknown>[]) : []).flatMap((l) => (/^https:\/\/[^\s]+$/.test(str(l?.url)) && str(l?.label).trim() ? [{ label: cutWord(str(l.label), LIMITS.label), url: str(l.url) }] : []));
    questions.push({ id, header: cutWord(str(q.header) || question, LIMITS.header), question, ...(context ? { context } : {}), options, multiSelect: multi, allowOther: q.allowOther !== false, ...(links.length ? { links } : {}) });
  }
  return questions.length ? { questions } : { bad: 'The block holds no usable question.' };
}

const OPT = /^\s*(?:\(?([A-Fa-f])[.):]|\(?(\d)[.)]|Option\s+([A-F])\s*[:.)-])\s+(.+)$/;
/** Best-effort options from a free-text question. @req FR:reactor/decisions/legacy.options */
export function legacyOptions(text: string): QuestionOption[] {
  const flat = text.replace(/\r\n?/g, '\n').replace(/\s+(?=(?:\([A-D]\)|[A-D]\))\s)/g, '\n');
  const list: QuestionOption[] = [];
  for (const line of flat.split('\n')) {
    const m = OPT.exec(line);
    if (m) list.push({ label: cutWord(`${(m[1] ?? m[2] ?? m[3])!.toUpperCase()}) ${m[4]!.replace(/[.;]\s*$/, '')}`, LIMITS.label) });
  }
  if (list.length < 2) return [];
  // "I recommend A" marks the option. @req FR:reactor/decisions/legacy.options.recommend
  const r = /\brecommend\s+(?:option\s+)?\(?([A-F1-6])\b/i.exec(text)?.[1]?.toUpperCase();
  return list.slice(0, LIMITS.optionsMax).map((o) => (r && o.label.startsWith(`${r})`) ? { ...o, recommended: true } : o));
}

/** The question set of a report: the block, else the legacy text; undefined when the report asks nothing. @req FR:reactor/decisions/format.parse.bad */
export function questionSetOf(key: string, report: string | undefined, run?: string): { set: QuestionSet; bad?: string } | undefined {
  const t = questionText(report);
  if (!t) return undefined;
  const id = setId(key, run, t.summary);
  const block = parseBlock(report);
  if (block && 'questions' in block) return { set: { version: 1, id, summary: t.summary, questions: block.questions, state: 'open', ...(run ? { run } : {}) } };
  const options = legacyOptions(t.rest);
  const q: Question = { id: 'q1', header: 'Question', question: cutWord(t.summary, LIMITS.question), context: t.rest, options, multiSelect: false, allowOther: true };
  return { set: { version: 1, id, summary: t.summary, questions: [q], legacy: true, state: 'open', ...(run ? { run } : {}) }, ...(block ? { bad: block.bad } : {}) };
}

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

/** The comment that answers a set, as plain Markdown. @req FR:reactor/decisions/submit.comment.text */
export function answerComment(prefix: string, set: QuestionSet, answers: Answer[], stale = false): string {
  const parts = set.questions.map((q) => {
    const a = answers.find((x) => x.question === q.id);
    const what = [...(a?.options ?? []), ...(a?.other?.trim() ? [a.other.trim()] : [])].map((x) => `- ${x}`).join('\n');
    return `**${q.header}:** ${q.question}\n${what}${a?.note?.trim() ? `\n\nNote: ${a.note.trim()}` : ''}`;
  });
  return [`${prefix} Answer to the question of the AI.`, ...(stale ? ['Answered against an older head of the PR.'] : []), '', parts.join('\n\n'), '', answerMarker(set.id)].join('\n');
}
