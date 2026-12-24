/**
 * What Tori's chat shows of her own watch: the one-time offer, the log of what she did, the Start Auto-sweep action, the cap notice, and the Settings switch.
 * @req FR:reactor/chat/tori.offer
 * @req FR:reactor/chat/tori.activity
 * @req FR:reactor/chat/tori.autosweep
 * @req FR:reactor/chat/tori.cap
 * @req FR:reactor/chat/tori.setting
 */
import { useCallback, useEffect, useState } from 'react';
import { Button, Switch } from './genesis';
import type { ToriEntry, ToriHost, ToriStatus } from './chat';
import { S, t } from './strings';

const EVERY = 30000;

/** Reads her status and log now and every half minute while the chat shows. */
function useTori(tori: ToriHost) {
  const [status, setStatus] = useState<ToriStatus | null>(null);
  const [log, setLog] = useState<ToriEntry[]>([]);
  const read = useCallback(async () => {
    try { const [s, a] = await Promise.all([tori.status(), tori.activity()]); setStatus(s); setLog([...a].reverse()); } catch { /* the chat works without her watch */ }
  }, [tori]);
  useEffect(() => {
    void read();
    const id = setInterval(() => void read(), EVERY);
    return () => clearInterval(id);
  }, [read]);
  return { status, log, read };
}

/** The cause of a pause, in one plain sentence. */
export const capLine = (c: 'hour' | 'day'): string => (c === 'day' ? S.chatToriCapDay : S.chatToriCapHour);

export function ToriLive({ tori }: { tori: ToriHost }) {
  const { status, log, read } = useTori(tori);
  const [open, setOpen] = useState<string | null>(null);
  const act = (fn: () => Promise<void>) => () => { void fn().then(read, read); };
  if (!status) return null;
  return (
    <div className="rx-trl" data-testid="tori-live">
      {status.offer && (
        <div className="rx-trl-card" role="group" aria-label={S.chatToriOfferLabel}>
          <p>{status.offer.text}</p>
          <div className="rx-trl-row">
            <Button size="small" appearance="primary" onClick={act(() => tori.offer('on'))}>{S.chatToriOn}</Button>
            <Button size="small" appearance="secondary" onClick={act(() => tori.offer('not-now'))}>{S.chatToriNotNow}</Button>
          </div>
        </div>
      )}
      {status.offers.filter((o) => o.id === 'start-auto').map((o) => (
        <div className="rx-trl-card" key={o.id} role="group" aria-label={S.chatToriAuto}>
          <p>{o.text}</p>
          <div className="rx-trl-row"><Button size="small" appearance="primary" onClick={act(() => tori.startAuto())}>{S.chatToriAuto}</Button></div>
        </div>
      ))}
      {status.capped && <p className="rx-trl-cap" role="status">{capLine(status.capped)}</p>}
      {log.length > 0 && (
        <ul className="rx-trl-log" aria-label={S.chatToriLog}>
          {log.map((e) => (
            <li key={e.id}>
              <button type="button" className="rx-trl-what" aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? null : e.id)}>
                <span className="rx-trl-chev" aria-hidden>{open === e.id ? '▾' : '▸'}</span>{e.what}
              </button>
              {open === e.id && (
                <dl className="rx-trl-more">
                  <dt>{S.chatToriWhy}</dt><dd>{e.why}</dd>
                  {e.evidence.length > 0 && <><dt>{S.chatToriEvidence}</dt><dd>{e.evidence.join(' · ')}</dd></>}
                  <dt>{S.chatToriResult}</dt><dd>{e.result}</dd>
                </dl>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The Settings switch Let Tori fix problems, with the cost line the host sends. */
export function ToriFix({ tori }: { tori: ToriHost }) {
  const [status, setStatus] = useState<ToriStatus | null>(null);
  const [fail, setFail] = useState('');
  useEffect(() => { void tori.status().then(setStatus, () => undefined); }, [tori]);
  if (!status) return null;
  const flip = (on: boolean) => { setFail(''); // The answer of the save can lag the saved value, so the status is read again.
    tori.fix(on).then(() => tori.status()).then(setStatus, (e: unknown) => setFail(e instanceof Error ? e.message : t('chatToriFixFail'))); };
  return (
    <div className="rx-tfix" data-testid="tori-fix">
      <div className="rx-srow">
        <span className="rx-grow">{S.chatToriFix}</span>
        <Switch checked={status.fixing} aria-label={S.chatToriFix} onChange={(_, d) => flip(d.checked)} />
      </div>
      <p className="rx-m rx-tfix-copy">{status.copy}</p>
      {fail && <p role="alert" className="rx-m rx-tfix-copy">{fail}</p>}
    </div>
  );
}
