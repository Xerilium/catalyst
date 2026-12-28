import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dateText, dayLabelText, dayTimeText, fullTimeText, numText, secondsText, timeText, utcDateText } from '../src/format';
import { dueChip } from '../src/focus/ship';

const SRC = join(__dirname, '..', 'src');
const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : []));

/**
 * One formatter writes every time, date, and count, so the app never mixes `4:05 PM` and `16:05`.
 * @req FR:reactor/board-page/look.time
 */
describe('the text of a time, a date, and a count', () => {
  const d = new Date(2026, 11, 28, 16, 5, 9);
  it('writes the 24-hour clock, the short month, and the year only for another year', () => {
    expect(timeText(d)).toBe('16:05');
    expect(timeText(new Date(2026, 0, 2, 4, 7))).toBe('04:07');
    expect(secondsText(d)).toBe('16:05:09');
    expect(dateText(d, new Date(2026, 5, 1))).toBe('Dec 28');
    expect(dateText(d, new Date(2027, 0, 1))).toBe('Dec 28, 2026');
    expect(dayTimeText(d, new Date(2026, 5, 1))).toBe('Dec 28 16:05');
    expect(fullTimeText(d)).toBe('Dec 28, 2026 16:05');
    expect(dayLabelText(d)).toBe('Mon, Dec 28');
    expect(timeText(d.getTime())).toBe('16:05');
    expect(timeText(d.toISOString())).toBe('16:05');
    expect(numText(12345)).toBe('12,345');
  });
  it('writes a due date in UTC, so the day does not move with the zone', () => {
    expect(utcDateText('2026-12-28')).toBe('Dec 28');
    const now = Date.parse('2026-12-25T12:00:00Z');
    expect(dueChip('2026-12-28', now)?.text).toBe('Due Dec 28 – 3 days left');
    expect(dueChip('2026-12-28', now)?.text).toContain('Dec 28');
  });
  it('is the only place that formats a time: no `toLocale*`, `toDateString`, or `getHours` anywhere else', () => {
    const bad: string[] = [];
    for (const f of files(SRC).filter((x) => !x.endsWith('/format.ts'))) readFileSync(f, 'utf8').split('\n').forEach((l, i) => { if (/\.toLocale\w*\(|\.getHours\(|Intl\.DateTimeFormat|\.toDateString\(/.test(l) && !/numText|^\s*\/\//.test(l)) bad.push(`${f.slice(SRC.length + 1)}:${i + 1}`); });
    expect(bad).toEqual([]);
  });
});
