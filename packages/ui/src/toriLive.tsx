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

/**
 * The activity as one group: a line for each PR and action, with a count when the same thing repeated.
 * @req FR:reactor/chat/tori.activity
 */
export function groupLog(log: ToriEntry[]): { lines: { id: string; key: string; what: string; count: number; why: string; evidence: string[]; result: string }[]; checked: number; fixed: number } {
  const lines: ReturnType<typeof groupLog>['lines'] = [];
  const checked = new Set<string>();
  const fixed = new Set<string>();
  for (const e of log) {
    const key = e.key ?? '';
    checked.add(key || e.id);
    if (e.kind === 'action' && !/not done|failed/i.test(e.result)) fixed.add(key || e.id);
    const have = lines.find((l) => l.key === key && l.what === e.what);
    if (have) { have.count += 1; have.why = e.why; have.evidence = e.evidence; have.result = e.result; } else lines.push({ id: e.id, key, what: e.what, count: 1, why: e.why, evidence: e.evidence, result: e.result });
  }
  return { lines, checked: checked.size, fixed: fixed.size };
}

export function ToriLive({ tori }: { tori: ToriHost }) {
  const { status, log, read } = useTori(tori);
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const group = groupLog(log);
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
      {group.lines.length > 0 && (
        <div className="rx-trl-group">
          <button type="button" className="rx-trl-what rx-trl-sum" aria-expanded={all} onClick={() => setAll(!all)}>
            <span className="rx-trl-chev" aria-hidden>{all ? '▾' : '▸'}</span>{t('chatToriSummary', { n: group.checked, m: group.fixed })}
          </button>
          {all && (
            <ul className="rx-trl-log" aria-label={S.chatToriLog}>
              {group.lines.map((e) => (
                <li key={e.id}>
                  <button type="button" className="rx-trl-what" aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? null : e.id)}>
                    <span className="rx-trl-chev" aria-hidden>{open === e.id ? '▾' : '▸'}</span>{e.key ? `${e.key} · ` : ''}{e.what}{e.count > 1 ? ` ×${e.count}` : ''}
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
