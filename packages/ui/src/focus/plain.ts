/**
 * Text from the host, without emoji, variation marks, or shortcodes, for a card.
 * @req FR:reactor/focus/view.text.plain
 */
import type { InterviewItem } from '../interview';

const MARKS = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}]/gu;
const CODES = /:[a-z][a-z0-9_+-]+:/gi;

export const plain = (text: string): string => text.replace(CODES, '').replace(MARKS, '').replace(/[ \t]{2,}/g, ' ').replace(/^[ \t]+|[ \t]+$/gm, '').trim();

const opt = (s: string | undefined) => (s === undefined ? undefined : plain(s));

/** The item with every text cleaned, so the interview draws no emoji. */
export function plainItem(i: InterviewItem): InterviewItem {
  const set = i.set;
  return {
    ...i,
    label: plain(i.label),
    set: {
      ...set,
      questions: set.questions.map((q) => ({
        ...q,
        header: plain(q.header),
        question: plain(q.question),
        ...(q.context !== undefined ? { context: plain(q.context) } : {}),
        options: q.options.map((o) => ({ ...o, label: plain(o.label) || o.label, ...(o.description !== undefined ? { description: opt(o.description)! } : {}), ...(o.consequence !== undefined ? { consequence: opt(o.consequence)! } : {}), ...(o.why !== undefined ? { why: opt(o.why)! } : {}) })),
      })),
    },
  };
}
