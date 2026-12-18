/**
 * The Run in row of the Sweep card: where AI actions run, This Mac or Cloud, and whether cloud runs are ready.
 */
import { useCallback, useEffect, useState } from 'react';
import { ArrowSync16Regular, Button, CheckmarkCircle16Regular, Circle16Regular, Cloud16Regular, Desktop16Regular, DismissCircle16Regular, InfoLabel, Menu, MenuItemRadio, MenuList, MenuPopover, MenuTrigger } from './genesis';
import type { QueueHost } from './host';
import type { Values } from './policy';
import { S, t } from './strings';

type Where = 'local' | 'cloud';
type Ready = { state: 'busy' } | { state: 'ok' } | { state: 'fail'; reason: string };

/** Where runs go: `queue.agent.runIn`. @req FR:reactor/sweep-driver/cloud.choose */
export const runInOf = (values: Values): Where => (values['queue.agent.runIn']?.trim().toLowerCase() === 'cloud' ? 'cloud' : 'local');

/**
 * A row like the Account row: the label with an info balloon, and a menu of This Mac and Cloud with an icon on each item.
 * While Cloud is chosen, one line says whether cloud runs are ready, from the `cloud` check of the host, and offers Check again when not.
 * @req FR:reactor/sweep-driver/cloud.settings
 * @req FR:reactor/sweep-driver/cloud.ready
 */
export function RunInRow({ host, values, save, onChange }: { host: QueueHost; values: Values; save: (patch: Values, text: string) => Promise<void>; /** Called after a save, so the board reads the new AI actions state. */ onChange?: () => void }) {
  const where = runInOf(values);
  const [ready, setReady] = useState<Ready>({ state: 'busy' });
  const check = useCallback(async () => {
    if (!host.preflight) { setReady({ state: 'ok' }); return; }
    setReady({ state: 'busy' });
    try {
      const c = (await host.preflight()).checks.find((x) => x.id === 'cloud');
      setReady(!c || c.ok ? { state: 'ok' } : { state: 'fail', reason: c.reason });
    } catch (e) { setReady({ state: 'fail', reason: e instanceof Error ? e.message : String(e) }); }
  }, [host]);
  useEffect(() => { if (where === 'cloud') void check(); }, [where, check]);
  const pick = async (v: Where) => { if (v === where) return; await save({ 'queue.agent.runIn': v }, S.sToastRunIn); onChange?.(); };
  const label = where === 'cloud' ? S.sRunInCloud : S.sRunInLocal;
  const text = ready.state === 'busy' ? S.sCloudChecking : ready.state === 'ok' ? S.sCloudReady : t('sCloudNotReady', { reason: ready.reason });
  return (
    <div className="rx-runin">
      <div className="rx-srow">
        <span className="rx-grow"><InfoLabel info={S.sRunInInfo}>{S.sRunIn}</InfoLabel></span>
        <Menu checkedValues={{ runIn: [where] }} onCheckedValueChange={(_, d) => { const v = d.checkedItems[0]; if (v === 'local' || v === 'cloud') void pick(v); }}>
          <MenuTrigger disableButtonEnhancement>
            <Button size="small" appearance="subtle" icon={where === 'cloud' ? <Cloud16Regular /> : <Desktop16Regular />} aria-label={t('sRunInPick', { where: label })}>{label}</Button>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              <MenuItemRadio icon={<Desktop16Regular />} name="runIn" value="local">{S.sRunInLocal}</MenuItemRadio>
              <MenuItemRadio icon={<Cloud16Regular />} name="runIn" value="cloud">{S.sRunInCloud}</MenuItemRadio>
            </MenuList>
          </MenuPopover>
        </Menu>
      </div>
      {where === 'cloud' && (
        <div className="rx-srow rx-vline" data-health={ready.state}>
          <span className="rx-vic" aria-hidden>{ready.state === 'ok' ? <CheckmarkCircle16Regular /> : ready.state === 'fail' ? <DismissCircle16Regular /> : <Circle16Regular className="rx-spin" />}</span>
          <span className="rx-grow rx-vtext" role="status">{text}</span>
          {ready.state === 'fail' && <Button size="small" appearance="subtle" icon={<ArrowSync16Regular />} onClick={() => void check()}>{S.sCloudRecheck}</Button>}
        </div>
      )}
    </div>
  );
}
