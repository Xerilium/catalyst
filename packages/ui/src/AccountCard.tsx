/**
 * The Account card: who the board reads as, where that sign-in comes from, and how to change or end it.
 */
import { Fail } from './notify';
import { useCallback, useEffect, useState } from 'react';
import { ArrowExit16Regular, ArrowSync16Regular, Button, Desktop16Regular, Info16Regular, Key16Regular, Menu, MenuDivider, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, MoreHorizontal16Regular, Person16Regular, PersonSwap16Regular } from './genesis';
import type { AccountView, QueueHost } from './host';
import { S, t } from './strings';
import { errorText } from './errorText';

/** The avatar of the login; a monogram stands in while it loads, and when it cannot. */
function Avatar({ user }: { user: string }) {
  const [bad, setBad] = useState(false);
  return (
    <span className="rx-acav" aria-hidden>
      <span>{(user[0] ?? '?').toUpperCase()}</span>
      {!bad && <img src={`https://avatars.githubusercontent.com/${encodeURIComponent(user)}?s=80`} alt="" onError={() => setBad(true)} draggable={false} />}
    </span>
  );
}

/**
 * The Account: one container, one row of avatar, login over a one-line source, and a `⋯` menu at the right edge: Switch account, Sign out, and a Token source submenu.
 * @req FR:reactor/board-page/settings.account
 * @req FR:reactor/board-page/settings.account.menu
 * @req FR:reactor/board-page/settings.account.source
 * @req FR:reactor/board-page/settings.account.signout
 * @req FR:reactor/board-page/settings.menus
 */
export function AccountCard({ host, user, onDone }: { host: QueueHost; user: string; onDone: () => void }) {
  const [acct, setAcct] = useState<AccountView | null>(null);
  const [error, setError] = useState('');
  const load = useCallback((pick?: AccountView['picked']) => {
    if (!host.account) return;
    host.account(pick).then((v) => { setAcct(v); setError(''); }).catch((e: unknown) => setError(errorText(e)));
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
          {user ? <Avatar user={user} /> : <span className="rx-acav" aria-hidden><Person16Regular /></span>}
          <div className="rx-aid">
            <div className="rx-wn">{user || S.sAcctNone}</div>
            {user && <div className="rx-m" data-none={!source || undefined}>{source ? t('sAcctViaLine', { source: source.label }) : t('sAcctName', { user })}</div>}
          </div>
          <div className="rx-aact">
            <Menu>
              <MenuTrigger disableButtonEnhancement><Button size="small" appearance="subtle" className="rx-mb" icon={<MoreHorizontal16Regular />} aria-label={S.sAcctMore} /></MenuTrigger>
              <MenuPopover>
                <MenuList>
                  <MenuItem icon={<PersonSwap16Regular />} disabled={!pane} title={none} onClick={() => { pane?.command({ type: 'signin' }); onDone(); }}>{S.sAcctSwitch}</MenuItem>
                  <MenuItem icon={<ArrowExit16Regular />} disabled={!pane || !source} title={source ? t('sAcctOutNote', { source: source.label }) : pane ? S.sAcctOutNone : none} onClick={() => pane?.command({ type: 'clear' })}>{S.sAcctOut}</MenuItem>
                  {acct && (
                    <>
                      <MenuDivider />
                      <Menu checkedValues={{ source: [acct.picked] }} onCheckedValueChange={(_, d) => { const v = d.checkedItems[0]; if (v) load(v as AccountView['picked']); }}>
                        <MenuTrigger disableButtonEnhancement><MenuItem icon={<Key16Regular />}>{S.sAcctSource}</MenuItem></MenuTrigger>
                        <MenuPopover>
                          <MenuList>
                            <MenuItemRadio icon={<ArrowSync16Regular />} name="source" value="auto">{S.sAcctAuto}</MenuItemRadio>
                            {acct.sources.map((x) => <MenuItemRadio key={x.id} icon={x.id === 'env' ? <Key16Regular /> : <Desktop16Regular />} name="source" value={x.id} disabled={!x.has}>{x.label}</MenuItemRadio>)}
                            <MenuDivider />
                            <MenuItem icon={<Info16Regular />} disabled>{t('sAcctOrder', { order: acct.order.map((id) => acct.sources.find((x) => x.id === id)?.label ?? id).join(', ') })}</MenuItem>
                          </MenuList>
                        </MenuPopover>
                      </Menu>
                    </>
                  )}
                </MenuList>
              </MenuPopover>
            </Menu>
          </div>
        </div>
        <Fail id="account" text={error} />
      </section>
    </>
  );
}
