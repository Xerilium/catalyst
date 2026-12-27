/**
 * Where AI actions run: the default in the Sweep menu, the place of each collection and repo in its menu, the plain place text of a row, and whether cloud runs are ready.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { ArrowStepOver16Regular, Cloud16Regular, CloudCheckmark16Regular, CloudDismiss16Regular, CloudSync16Regular, Desktop16Regular, Menu, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, Tooltip } from './genesis';
import { openCloudSetup } from './CloudSetup';
import type { CloudView, QueueHost, RepoCloudCheck } from './host';
import type { Values } from './policy';
import { S, t } from './strings';
import { errorText } from './errorText';

type Where = 'local' | 'cloud';
/** Whether cloud runs are ready, from the `cloud` check of the host. */
export type CloudReady = { state: 'busy' } | { state: 'ok' } | { state: 'fail'; reason: string };

/** Where runs go by default: `queue.agent.runIn`. @req FR:reactor/sweep-driver/cloud.choose */
export const runInOf = (values: Values): Where => (values['queue.agent.runIn']?.trim().toLowerCase() === 'cloud' ? 'cloud' : 'local');

/** The settings of where runs go, per repo and per collection. @req FR:reactor/sweep-driver/cloud.choose */
export const RUN_IN_KEYS = { repo: 'queue.agent.runIn.repos', collection: 'queue.agent.runIn.collections' } as const;
type Scope = keyof typeof RUN_IN_KEYS;

const pairs = (s: string | undefined): [string, Where][] => (s ?? '').split(';').flatMap((x) => {
  const i = x.lastIndexOf('=');
  const name = x.slice(0, i).trim();
  const v = x.slice(i + 1).trim().toLowerCase();
  return i > 0 && name && (v === 'cloud' || v === 'local') ? [[name, v] as [string, Where]] : [];
});

/** The place set on one collection or repo, or undefined when it inherits. */
export const ownRunIn = (values: Values, scope: Scope, name: string): Where | undefined => pairs(values[RUN_IN_KEYS[scope]]).find(([n]) => n.toLowerCase() === name.toLowerCase())?.[1];

/** The patch that sets (or with `undefined`, clears) the place of one collection or repo. */
export function setOwnRunIn(values: Values, scope: Scope, name: string, where: Where | undefined): Values {
  const rest = pairs(values[RUN_IN_KEYS[scope]]).filter(([n]) => n.toLowerCase() !== name.toLowerCase());
  return { [RUN_IN_KEYS[scope]]: [...rest, ...(where ? [[name, where] as [string, Where]] : [])].map(([n, w]) => `${n}=${w}`).join(';') };
}

/** Whether any setting sends runs to the cloud. @req FR:reactor/sweep-driver/cloud.settings */
export const anyCloud = (values: Values): boolean => runInOf(values) === 'cloud' || Object.values(RUN_IN_KEYS).some((k) => pairs(values[k]).some(([, w]) => w === 'cloud'));

/**
 * Whether cloud runs are ready: the `cloud` check of the host, read while any setting sends runs to the cloud. `check` reads it again.
 * @req FR:reactor/sweep-driver/cloud.ready
 * @req FR:reactor/sweep-driver/settings.card.error
 */
export function useCloudReady(host: QueueHost, values: Values): { on: boolean; ready: CloudReady; check: () => Promise<void> } {
  const on = anyCloud(values);
  const [ready, setReady] = useState<CloudReady>({ state: 'busy' });
  const check = useCallback(async () => {
    if (!host.preflight) { setReady({ state: 'ok' }); return; }
    setReady({ state: 'busy' });
    try {
      const c = (await host.preflight()).checks.find((x) => x.id === 'cloud');
      setReady(!c || c.ok ? { state: 'ok' } : { state: 'fail', reason: c.reason });
    } catch (e) { setReady({ state: 'fail', reason: errorText(e) }); }
  }, [host]);
  useEffect(() => { if (on) void check(); }, [on, check]);
  return { on, ready, check };
}

/**
 * The `Run in` submenu of the Sweep menu: the default of where runs go, `This Mac` or `Cloud`, each with an icon.
 * @req FR:reactor/sweep-driver/cloud.settings
 * @req FR:reactor/sweep-driver/settings.card.menu
 * @req FR:reactor/sweep-driver/settings.card.runin
 */
export function RunInMenu({ values, save, onChange }: { values: Values; save: (patch: Values, text: string) => Promise<void>; /** Called after a save, so the board reads the new AI actions state. */ onChange?: () => void }) {
  const where = runInOf(values);
  const pick = async (v: Where) => { if (v === where) return; await save({ 'queue.agent.runIn': v }, S.sToastRunIn); onChange?.(); };
  return (
    <Menu checkedValues={{ runIn: [where] }} onCheckedValueChange={(_, d) => { const v = d.checkedItems[0]; if (v === 'local' || v === 'cloud') void pick(v); }}>
      <MenuTrigger disableButtonEnhancement>
        <Tooltip content={{ children: S.sRunInInfo, className: 'rx-infotip' }} relationship="description" withArrow positioning="before">
          <MenuItem icon={where === 'cloud' ? <Cloud16Regular /> : <Desktop16Regular />}>{S.sRunIn}</MenuItem>
        </Tooltip>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          <MenuItemRadio icon={<Desktop16Regular />} name="runIn" value="local">{S.sRunInLocal}</MenuItemRadio>
          <MenuItemRadio icon={<Cloud16Regular />} name="runIn" value="cloud">{S.sRunInCloud}</MenuItemRadio>
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

/** The cloud state of the host, read once and shared by every row. */
const cloudStore = (() => {
  let view: CloudView = { repos: {}, waiting: [] };
  let host: QueueHost | undefined;
  const subs = new Set<() => void>();
  const emit = () => { for (const fn of subs) fn(); };
  const load = async () => {
    if (!host?.cloud) return;
    try { view = await host.cloud(); } catch { return; }
    emit();
  };
  return {
    use(h: QueueHost) { if (host !== h) { host = h; void load(); } },
    load,
    get: () => view,
    set(repo: string, c: RepoCloudCheck) { view = { ...view, repos: { ...view.repos, [repo.toLowerCase()]: c } }; emit(); },
    subscribe: (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; },
  };
})();

/** The cloud check of one repo, read again every 30 seconds while a check runs. */
function useRepoCheck(host: QueueHost, repo: string): RepoCloudCheck | undefined {
  useEffect(() => { cloudStore.use(host); }, [host]);
  const c = useSyncExternalStore(cloudStore.subscribe, () => cloudStore.get().repos[repo.toLowerCase()]);
  useEffect(() => {
    if (c?.state !== 'checking') return undefined;
    const id = setInterval(() => void cloudStore.load(), 30_000);
    return () => clearInterval(id);
  }, [c?.state]);
  return c;
}

/**
 * The Run in item of the menu of a collection or a repo: Inherit, This Mac, or Cloud, each with an icon.
 * A pick of Cloud opens the setup of each repo with no Ready check.
 * @req FR:reactor/sweep-driver/cloud.settings.scope
 * @req FR:reactor/sweep-driver/cloud.setup
 */
export function RunInItem({ values, save, scope, name, repos = scope === 'repo' ? [name] : [] }: { values: Values; save: (patch: Values, text: string) => Promise<void>; scope: Scope; name: string; /** The repos that the pick sets up. */ repos?: string[] }) {
  const own = ownRunIn(values, scope, name) ?? 'inherit';
  const pick = async (v: string) => {
    if (v === own) return;
    await save(setOwnRunIn(values, scope, name, v === 'cloud' || v === 'local' ? v : undefined), t('sToastRunInFor', { name }));
    if (v === 'cloud') { const need = repos.filter((r) => cloudStore.get().repos[r.toLowerCase()]?.state !== 'pass'); if (need.length) openCloudSetup(need); }
  };
  return (
    <Menu checkedValues={{ runIn: [own] }} onCheckedValueChange={(_, d) => { const v = d.checkedItems[0]; if (v) void pick(v); }}>
      <MenuTrigger disableButtonEnhancement><MenuItem icon={own === 'cloud' ? <Cloud16Regular /> : <Desktop16Regular />}>{S.sRunIn}</MenuItem></MenuTrigger>
      <MenuPopover>
        <MenuList>
          <MenuItemRadio icon={<ArrowStepOver16Regular />} name="runIn" value="inherit">{S.sRunInInherit}</MenuItemRadio>
          <MenuItemRadio icon={<Desktop16Regular />} name="runIn" value="local">{S.sRunInLocal}</MenuItemRadio>
          <MenuItemRadio icon={<Cloud16Regular />} name="runIn" value="cloud">{S.sRunInCloud}</MenuItemRadio>
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

/**
 * The item that opens the cloud setup of a repo, only on request, with a balloon that says the check uses a little usage.
 * @req FR:reactor/sweep-driver/cloud.settings.check
 * @req FR:reactor/sweep-driver/cloud.setup
 */
export function CloudCheckItem({ host, repo }: { host: QueueHost; repo: string }) {
  const c = useRepoCheck(host, repo);
  if (!host.setupCloud) return null;
  return (
    <Tooltip content={{ children: S.sCloudCheckInfo, className: 'rx-infotip' }} relationship="description" withArrow positioning="before">
      <MenuItem icon={<CloudSync16Regular />} disabled={c?.state === 'checking'} onClick={() => openCloudSetup([repo])}>{S.sCloudCheckRepo}</MenuItem>
    </Tooltip>
  );
}

/**
 * The place of a collection or repo row as plain text, only when it differs from the place it inherits: `Local`, `Cloud ready`, or `Cloud needs setup` with the reason in its tooltip.
 * A cloud place is ready when the last check of each of its repos passed.
 * @req FR:reactor/sweep-driver/cloud.settings.scope
 * @req FR:reactor/sweep-driver/cloud.settings.check
 */
export function RunInState({ host, values, scope, name, collection = '', repos = scope === 'repo' ? [name] : [] }: { host: QueueHost; values: Values; scope: Scope; name: string; /** The collection of a repo, whose place the repo inherits. */ collection?: string; /** The repos the place covers. */ repos?: string[] }) {
  useEffect(() => { cloudStore.use(host); }, [host]);
  const view = useSyncExternalStore(cloudStore.subscribe, cloudStore.get);
  const own = ownRunIn(values, scope, name);
  const base = scope === 'repo' ? ownRunIn(values, 'collection', collection) ?? runInOf(values) : runInOf(values);
  if (!own || own === base) return null;
  const checks = repos.map((r) => view.repos[r.toLowerCase()]);
  const state = own === 'local' ? 'local' : checks.length > 0 && checks.every((x) => x?.state === 'pass') ? 'ready' : checks.some((x) => x?.state === 'checking') ? 'checking' : 'setup';
  const text = state === 'local' ? S.sRunLocal : state === 'ready' ? S.sRunCloudReady : state === 'checking' ? S.sRunCloudChecking : S.sRunCloudSetup;
  const reason = checks.find((x) => x?.state === 'fail')?.reason;
  const icon = state === 'local' ? <Desktop16Regular /> : state === 'ready' ? <CloudCheckmark16Regular /> : state === 'checking' ? <CloudSync16Regular className="rx-spin" /> : <CloudDismiss16Regular />;
  return <span className="rx-runst" data-state={state} title={reason ? `${text}. ${reason}` : text}>{icon}<span>{text}</span></span>;
}

/**
 * Where the runs of one repo go: the repo, then its collection, then the default.
 * @req FR:reactor/sweep-driver/cloud.choose
 */
export const runInFor = (values: Values, repo: string, collection: string): Where => ownRunIn(values, 'repo', repo) ?? ownRunIn(values, 'collection', collection) ?? runInOf(values);

/** Reads the cloud state again, after a setup ends. */
export const reloadCloud = (): void => { void cloudStore.load(); };
