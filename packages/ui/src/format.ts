/**
 * Text of a details field: lines, the Recommend line, and inline code. Pure.
 */

/** One line of a field text. */
export interface TextLine { text: string; rec: boolean }
/** One piece of a line: plain text or inline code. */
export interface TextPart { text: string; code: boolean }

/**
 * Splits a field text onto lines: each `(a) (b) (c)` option, each `A:`, `B:`, `C:`, the text after `Options:`,
 * and a sentence that starts with `Recommend`.
 * @req FR:reactor/board-page/details.format
 * @req FR:reactor/board-page/details.recommend
 */
export function fieldLines(raw: string): TextLine[] {
  const text = String(raw ?? '');
  const parts = text.split(/(?<=[.?!])\s+(?=Recommend|Options?:)|(?<=Options?:)\s+|\s+(?=\([a-d]\)\s)|\s+(?=[A-C]:\s)/).map((x) => x.trim()).filter(Boolean);
  return (parts.length ? parts : [text]).map((x) => ({ text: x, rec: /^Recommend/.test(x) }));
}

/**
 * Splits a line at backticks, so the page shows the quoted text as inline code.
 * @req FR:reactor/board-page/details.code
 */
export function codeParts(line: string): TextPart[] {
  return line.split(/(`[^`]+`)/).filter(Boolean).map((p) => (p.length > 2 && p.startsWith('`') && p.endsWith('`') ? { text: p.slice(1, -1), code: true } : { text: p, code: false }));
}
