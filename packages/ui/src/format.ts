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
  const parts = text.split(/(?<=[.?!])\s+(?=Recommend|Options?:)|(?<=Options?:)\s+|\s+(?=\([a-d]\)\s)|\s+(?=[A-C]:\s)|\s+(?=[A-D]\)\s)/).map((x) => x.trim()).filter(Boolean);
  return (parts.length ? parts : [text]).map((x) => ({ text: x, rec: /^Recommend/.test(x) }));
}

/**
 * Splits a line at backticks, so the page shows the quoted text as inline code.
 * @req FR:reactor/board-page/details.code
 */
export function codeParts(line: string): TextPart[] {
  return line.split(/(`[^`]+`)/).filter(Boolean).map((p) => (p.length > 2 && p.startsWith('`') && p.endsWith('`') ? { text: p.slice(1, -1), code: true } : { text: p, code: false }));
}

/**
 * Shortens a line count: as is under 1000, `#.#K` to 9,999, whole `K` to 999,499, then the same in `M`.
 * A zero decimal drops, and rounding carries to the next unit. Empty when the count is unknown.
 * @req FR:reactor/board-page/open.rows.lines.format
 */
export function compactCount(n: number | undefined): string {
  if (n === undefined || !Number.isFinite(n)) return '';
  const v = Math.round(n);
  if (v < 1000) return String(v);
  if (v < 1e6) {
    const k = v < 1e4 ? Math.round(v / 100) / 10 : Math.round(v / 1000);
    if (k < 1000) return `${k}K`;
  }
  const m = v / 1e6;
  return `${m < 10 ? Math.round(m * 10) / 10 : Math.round(m)}M`;
}

/**
 * The one way to write a time of day, a date, or both: the 24-hour clock, the short month, the local zone.
 * A component never calls `toLocale*` itself, so the app never mixes `4:05 PM` and `16:05`.
 * @req FR:reactor/board-page/look.time
 */
type At = number | string | Date;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const two = (n: number) => String(n).padStart(2, '0');
const at = (x: At) => (x instanceof Date ? x : new Date(x));
/** `14:05` */
export const timeText = (x: At): string => { const d = at(x); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
/** `14:05:09` */
export const secondsText = (x: At): string => { const d = at(x); return `${timeText(d)}:${two(d.getSeconds())}`; };
/** `Dec 28`, and `Dec 28, 2025` for another year than this one. */
export const dateText = (x: At, now: At = Date.now()): string => { const d = at(x); return `${MONTHS[d.getMonth()]} ${d.getDate()}${d.getFullYear() === at(now).getFullYear() ? '' : `, ${d.getFullYear()}`}`; };
/** `Dec 28 14:05` */
export const dayTimeText = (x: At, now: At = Date.now()): string => `${dateText(x, now)} ${timeText(x)}`;
/** `Dec 28, 2026 14:05`, for a tooltip or a detail view that needs the whole date. */
export const fullTimeText = (x: At): string => { const d = at(x); return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()} ${timeText(d)}`; };
/** `Mon, Dec 28` */
export const dayLabelText = (x: At): string => { const d = at(x); return `${WEEKDAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`; };
/** `Dec 28` for a due date that carries no time: read in UTC, so the day never moves with the zone. */
export const utcDateText = (x: At): string => { const d = at(x); return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`; };
/** `12,345` */
export const numText = (n: number): string => n.toLocaleString('en-US');
/** The same calendar day in the local zone. */
export const sameDay = (a: At, b: At): boolean => { const x = at(a), y = at(b); return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate(); };
/** `Dec 28, 2026 16:05 PST`, for a detail that needs the zone too. */
export const zonedTimeText = (x: At): string => `${fullTimeText(x)} ${new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' }).formatToParts(at(x)).find((p) => p.type === 'timeZoneName')?.value ?? ''}`.trim();
