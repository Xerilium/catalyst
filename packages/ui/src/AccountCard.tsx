/**
 * The Account card: who the board reads as, where that sign-in comes from, and how to change or end it.
 */
import { useCallback, useEffect, useState } from 'react';
import { Button, ChevronRight16Regular, Person16Regular, PersonSwap16Regular, Select } from './genesis';
import type { AccountView, QueueHost } from './host';
import { S, t } from './strings';

/** The avatar of the login; a monogram stands in while it loads, and when it cannot. */
function Avatar({ user }: { user: string }) {
  const [bad, setBad] = useState(false);
  return (
    <span className="rx-av" aria-hidden>
      <span>{(user[0] ?? '?').toUpperCase()}</span>
      {!bad && <img src={`https://avatars.githubusercontent.com/${encodeURIComponent(user)}?s=80`} alt="" onError={() => setBad(true)} draggable={false} />}
    </span>
  );
}

/**
 * The Account: one container, one row of avatar, login over a one-line source, and the actions. The token source sits behind a quiet disclosure.
 * @req FR:reactor/board-page/settings.account
 * @req FR:reactor/board-page/settings.account.source
 * @req FR:reactor/board-page/settings.account.signout
 */
export function AccountCard({ host, user, onDone }: { host: QueueHost; user: string; onDone: () => void }) {
  const [acct, setAcct] = useState<AccountView | null>(null);
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);
  const load = useCallback((pick?: AccountView['picked']) => {
    if (!host.account) return;
    host.account(pick).then((v) => { setAcct(v); setError(''); }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [host]);
  useEffect(() => { load(); }, [load]);
  const source = acct?.sources.find((s) => s.id === acct.source);
  const pane = host.pane;
  const none = pane ? undefined : S.sAcctNoPane;
  return (
    <>
      <div className="rx-lab"><h3>{S.sAccount}</h3></div>
      <section className="rx-card rx-acct" aria-label={S.sAccount}>
        <div className="rx-acrow">
          {user ? <Avatar user={user} /> : <span className="rx-av" aria-hidden><Person16Regular /></span>}
          <div className="rx-aid">
            <div className="rx-wn">{user || S.sAcctNone}</div>
            {user && <div className="rx-m" data-none={!source || undefined}>{source ? t('sAcctViaLine', { source: source.label }) : t('sAcctName', { user })}</div>}
          </div>
          <div className="rx-aact">
            <Button size="small" icon={<PersonSwap16Regular />} disabled={!pane} title={none} onClick={() => { pane?.command({ type: 'signin' }); onDone(); }}>{S.sAcctSwitch}</Button>
            <Button size="small" appearance="subtle" disabled={!pane} title={source ? t('sAcctOutNote', { source: source.label }) : none} onClick={() => pane?.command({ type: 'clear' })}>{S.sAcctOut}</Button>
          </div>
        </div>
        {error && <p className="rx-err" role="alert">{error}</p>}
        {acct && (
          <div className="rx-acmore">
            <button type="button" className="rx-adisc" aria-expanded={more} onClick={() => setMore(!more)}><ChevronRight16Regular aria-hidden />{S.sAcctSource}</button>
            {more && (
              <div className="rx-asrc">
                <Select id="rx-src" aria-label={S.sAcctSource} value={acct.picked} onChange={(_, d) => load(d.value as AccountView['picked'])}>
                  <option value="auto">{S.sAcctAuto}</option>
                  {acct.sources.map((s) => <option key={s.id} value={s.id} disabled={!s.has}>{s.label}</option>)}
                </Select>
                <p className="rx-m">{t('sAcctOrder', { order: acct.order.map((id) => acct.sources.find((s) => s.id === id)?.label ?? id).join(', ') })}</p>
              </div>
            )}
          </div>
        )}
      </section>
    </>
  );
}
