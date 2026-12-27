/** Pure parts of the walkthrough report. */
export const IDLE_MS = 120_000;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** The time to add for one tick: the view shows and the owner acted in the last 2 minutes. @req FR:reactor/focus/progress.summary.time */
export const activeDelta = (tickMs: number, now: number, lastActive: number, visible: boolean): number => (visible && now - lastActive <= IDLE_MS ? tickMs : 0);

/** The next Monday, 9:00 local time. */
export function nextMonday(now: number): number {
  const d = new Date(now);
  d.setHours(9, 0, 0, 0);
  do d.setDate(d.getDate() + 1); while (d.getDay() !== 1);
  return d.getTime();
}

/** The return time of a snoozed PR in plain words. @req FR:reactor/focus/progress.summary.later */
export function backText(until: number, now: number): string {
  const ms = until - now;
  if (ms < 3_600_000 * 24) return ms < 3_600_000 * 2 ? 'Back soon' : ms < 3_600_000 * 12 ? `Back in ${Math.round(ms / 3_600_000)} h` : 'Back tomorrow';
  const d = new Date(until);
  const h = d.getHours();
  return `Back ${DAYS[d.getDay()]} ${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** The active time in the status line. */
export const spentText = (ms: number): string => (ms < 60_000 ? 'under a minute in Focus' : `${Math.round(ms / 60_000)} min in Focus`);

export type SummaryCase = 'clear' | 'nothing' | 'some';
/** Which heading and main button apply. @req FR:reactor/focus/progress.summary.title */
export const summaryCase = (moved: number, waiting: number): SummaryCase => (moved === 0 ? 'nothing' : waiting === 0 ? 'clear' : 'some');
