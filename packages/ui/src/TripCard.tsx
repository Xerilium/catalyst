/**
 * The stop card: why the driver stopped itself, how many runs failed, the last error, when, and Resume.
 */
import { Button } from './genesis';
import type { Driver } from './driver';
import { S, t } from './strings';

/** Shows only while the driver stopped itself. Resume is off, with the reason, while the check fails. */
export const stoppedByDriver = (driver: Driver): boolean => driver.view?.state === 'paused' && !!driver.view.reason;

/**
 * @req FR:reactor/sweep-driver/breaker.page
 * @req FR:reactor/sweep-driver/breaker.page.blocked
 */
export function TripCard({ driver }: { driver: Driver }) {
  const { view, resumeBlock } = driver;
  if (!view || !stoppedByDriver(driver)) return null;
  const trip = view.trip;
  const when = trip ? new Date(trip.at) : undefined;
  return (
    <div className="rx-trip" role="status">
      <span className="rx-trip-r">{t('capPausedGov', { reason: view.reason! })}</span>
      {trip && (
        <ul className="rx-trip-d rx-m">
          <li>{trip.failures === 1 ? S.tripOne : t('tripMany', { n: trip.failures })}</li>
          {trip.error && <li>{t('tripError', { error: trip.error })}</li>}
          {when && !Number.isNaN(when.getTime()) && <li>{t('tripAt', { time: when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })}</li>}
        </ul>
      )}
      {resumeBlock && <span className="rx-err" role="status">{t('tripBlocked', { reason: resumeBlock })}</span>}
      <span className="rx-trip-a">
        <Button size="small" disabled={!!resumeBlock} onClick={() => void driver.setPaused(false)}>{S.capResume}</Button>
        {resumeBlock && <Button size="small" appearance="subtle" onClick={() => void driver.recheck()}>{S.tripRecheck}</Button>}
      </span>
    </div>
  );
}
