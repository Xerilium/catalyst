/**
 * The stop card: why Auto-sweep does not run, with one primary action beside the reason.
 * A pause offers Resume; a hold says it ends by itself and offers Check again. While Auto-sweep is off, no card shows: AI actions run without it.
 */
import { Button } from './genesis';
import { whyText } from './capacity';
import { GlyphIcon } from './CapacityGauge';
import { Callout, calloutTone } from './callout';
import { causesOf } from './sweepCause';
import type { Driver } from './driver';
import { S, t } from './strings';

/** True while the driver stopped itself, with a reason. */
export const stoppedByDriver = (driver: Driver): boolean => driver.view?.state === 'paused' && !!driver.view.reason;

/**
 * @req FR:reactor/sweep-driver/why.card
 * @req FR:reactor/sweep-driver/why.card.paused
 * @req FR:reactor/sweep-driver/why.card.held
 * @req FR:reactor/sweep-driver/why.card.off
 * @req FR:reactor/sweep-driver/breaker.notice
 * @req FR:reactor/sweep-driver/breaker.resume
 * @req FR:reactor/sweep-driver/switch.state.check
 */
export function StopCard({ driver, onSettings }: {
  driver: Driver;
  /** Opens Settings, for a hold by load. */
  onSettings?: () => void;
}) {
  const { view, resumeBlock } = driver;
  if (!view) return null;
  const off = !view.enabled || view.state === 'off';
  if (off || view.state === 'running') return null;
  const trip = view.state === 'paused' ? view.trip : undefined;
  const when = trip ? new Date(trip.at) : undefined;
  // The reason takes the colored look of the banner, and the real cause when one holds runs. @req FR:reactor/sweep-driver/status.banner.monitoring
  const top = causesOf(view)[0];
  return (
    <Callout as="section" tone={calloutTone(top?.tone ?? 'warn')} className="rx-trip" aria-label={S.whyTitle} data-state={view.state}>
      <span className="rx-trip-h"><GlyphIcon icon={top?.tone ?? 'warn'} /><span className="rx-trip-r" role="status">{top && top.id !== 'paused' && top.id !== 'wait' ? top.text : whyText(view)}</span></span>
      {trip && (
        <ul className="rx-trip-d rx-m">
          <li>{trip.failures === 1 ? S.tripOne : t('tripMany', { n: trip.failures })}</li>
          {trip.error && <li>{t('tripError', { error: trip.error })}</li>}
          {when && !Number.isNaN(when.getTime()) && <li>{t('tripAt', { time: when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })}</li>}
        </ul>
      )}
      {view.state === 'paused' && resumeBlock && <span className="rx-err" role="status">{t('tripBlocked', { reason: resumeBlock })}</span>}
      <span className="rx-trip-a">
        {view.state === 'paused'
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
      </span>
    </Callout>
  );
}
