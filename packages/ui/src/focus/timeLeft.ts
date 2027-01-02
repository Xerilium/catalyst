/**
 * The time left in a Focus walk: minutes up to 90, then hours.
 * @req FR:reactor/focus/view.header.time
 */
import { t } from '../strings';

export function timeLeft(minutes: number): string {
  if (minutes <= 90) return t('focusTimeLeft', { m: minutes });
  const h = (minutes / 60).toFixed(minutes < 600 ? 1 : 0).replace(/\.0$/, '');
  return t('focusTimeLeftH', { h });
}
