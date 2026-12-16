/**
 * The Account card: who the board reads as, where that sign-in comes from, and how to change or end it.
 */
import { useCallback, useEffect, useState } from 'react';
import { ArrowSync16Regular, Button, PersonSwap16Regular, Select } from './genesis';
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
 * @req FR:reactor/board-page/settings.account
 * @req FR:reactor/board-page/settings.account.signout
 */
export function AccountCard({ host, user, onDone }: { host: QueueHost; user: string; onDone: () => void }) {
  const [acct, setAcct] = useState<AccountView | null>(null);
  const [error, setError] = useState('');
  const load = useCallback((pick?: AccountView['picked']) => {
    if (!host.account) return;
    host.account(pick).then((v) => { setAcct(v); setError(''); }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [host]);
  useEffect(() => { load(); }, [load]);
  const source = acct?.sources.find((s) => s.id === acct.source);
  const pane = host.pane;
  return (
    <>
      <div className="rx-lab"><h3>{S.sAccount}</h3></div>
      <section className="rx-card rx-acct" aria-label={S.sAccount}>
        <div className="rx-srow rx-who">
          {user ? <Avatar user={user} /> : null}
          <div className="rx-grow"><div className="rx-wn">{user || S.sAcctNone}</div>{user && <div className="rx-m">{t('sAcctName', { user })}</div>}</div>
        </div>
        {acct && (
          <>
            <div className="rx-srow"><span className="rx-grow">{S.sAcctVia}</span><span className="rx-via" data-none={!source || undefined}>{source?.label ?? '—'}</span></div>
            <div className="rx-srow rx-srcrow">
              <label className="rx-grow" htmlFor="rx-src">{S.sAcctSource}<span className="rx-m rx-ord">{t('sAcctOrder', { order: acct.order.map((id) => acct.sources.find((s) => s.id === id)?.label ?? id).join(', ') })}</span></label>
              <Select id="rx-src" value={acct.picked} onChange={(_, d) => load(d.value as AccountView['picked'])}>
                <option value="auto">{S.sAcctAuto}</option>
                {acct.sources.map((s) => <option key={s.id} value={s.id} disabled={!s.has}>{s.label}</option>)}
              </Select>
            </div>
          </>
        )}
        {error && <p className="rx-err rx-srow" role="alert">{error}</p>}
        <div className="rx-srow rx-acts2">
          <Button size="small" icon={<ArrowSync16Regular />} onClick={() => void host.act({ type: 'refresh' })}>{S.sAcctRefresh}</Button>
          <Button size="small" icon={<PersonSwap16Regular />} disabled={!pane} title={pane ? undefined : S.sAcctNoPane} onClick={() => { pane?.command({ type: 'signin' }); onDone(); }}>{S.sAcctSwitch}</Button>
          <Button size="small" appearance="outline" disabled={!pane} title={pane ? undefined : S.sAcctNoPane} onClick={() => pane?.command({ type: 'clear' })}>{S.sAcctOut}</Button>
        </div>
        {source && <p className="rx-hint rx-fine">{t('sAcctOutNote', { source: source.label })}</p>}
      </section>
    </>
  );
}
