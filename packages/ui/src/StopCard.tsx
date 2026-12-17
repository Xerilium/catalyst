/**
 * The stop card: why Auto-run does not run, with one primary action beside the reason.
 * A pause offers Resume; a hold says it ends by itself and offers Check again; off offers Turn on where no switch is near.
 */
import { Button } from './genesis';
import { whyText } from './capacity';
import type { Driver } from './driver';
import { S, t } from './strings';

/** True while the driver stopped itself, with a reason. */
export const stoppedByDriver = (driver: Driver): boolean => driver.view?.state === 'paused' && !!driver.view.reason;

/**
 * @req FR:reactor/sweep-driver/why.card
 * @req FR:reactor/sweep-driver/why.card.paused
 * @req FR:reactor/sweep-driver/why.card.held
 * @req FR:reactor/sweep-driver/why.card.off
 * @req FR:reactor/sweep-driver/breaker.page
 * @req FR:reactor/sweep-driver/breaker.page.blocked
 * @req FR:reactor/sweep-driver/switch.state.check
 */
export function StopCard({ driver, offToo = false, onSettings }: {
  driver: Driver;
  /** Shows the card while off too, where no switch is near. */
  offToo?: boolean;
  /** Opens Settings, for a hold by load. */
  onSettings?: () => void;
}) {
  const { view, resumeBlock } = driver;
  if (!view) return null;
  const off = !view.enabled || view.state === 'off';
  if (view.state === 'running' && !off) return null;
  if (off && !offToo) return null;
  const trip = view.state === 'paused' ? view.trip : undefined;
  const when = trip ? new Date(trip.at) : undefined;
  const offBlock = off ? driver.autoRun.blocked : '';
  return (
    <section className="rx-trip" aria-label={S.whyTitle} data-state={off ? 'off' : view.state}>
      <span className="rx-trip-r" role="status">{whyText(view)}</span>
      {trip && (
        <ul className="rx-trip-d rx-m">
          <li>{trip.failures === 1 ? S.tripOne : t('tripMany', { n: trip.failures })}</li>
          {trip.error && <li>{t('tripError', { error: trip.error })}</li>}
          {when && !Number.isNaN(when.getTime()) && <li>{t('tripAt', { time: when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })}</li>}
        </ul>
      )}
      {view.state === 'paused' && !off && resumeBlock && <span className="rx-err" role="status">{t('tripBlocked', { reason: resumeBlock })}</span>}
      {offBlock && <span className="rx-err" role="status">{offBlock}</span>}
      <span className="rx-trip-a">
        {off
          ? <Button size="small" appearance="primary" disabled={!!offBlock} onClick={() => void driver.autoRun.request(true)}>{S.whyTurnOn}</Button>
          : view.state === 'paused'
            ? <>
                <Button size="small" appearance="primary" disabled={!!resumeBlock} onClick={() => void driver.setPaused(false)}>{S.capResume}</Button>
                {resumeBlock && <Button size="small" appearance="subtle" onClick={() => void driver.recheck()}>{S.tripRecheck}</Button>}
              </>
            : view.hold === 'check'
              // A failed check ends only when it is fixed, so the card offers the setup. @req FR:reactor/sweep-driver/switch.state.check
              ? <Button size="small" appearance="primary" onClick={() => void driver.autoRun.setup()}>{S.aiSetup}</Button>
              : <>
                <Button size="small" onClick={() => driver.refresh()}>{S.whyCheck}</Button>
                {view.hold !== 'lock' && view.hold !== 'stop' && onSettings && <Button size="small" appearance="subtle" onClick={onSettings}>{S.whyLimits}</Button>}
              </>}
        {offBlock && <Button size="small" appearance="subtle" onClick={() => driver.autoRun.view()}>{S.pfView}</Button>}
      </span>
    </section>
  );
}
