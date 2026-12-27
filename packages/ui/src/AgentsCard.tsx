/**
 * The Agents list of Settings: each agent session with its role and scopes, and a mark when the session is gone.
 * @req FR:reactor/releases/agents.list
 * @req FR:reactor/releases/agents.list.row
 * @req FR:reactor/releases/agents.role.fix
 * @req FR:reactor/releases/agents.scope.many
 * @req FR:reactor/releases/agents.stale
 */
import { prName } from './board';
import { useEffect, useState } from 'react';
import { Target16Regular, Add16Regular, Button, Dismiss16Regular, InfoLabel, Link, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Select } from './genesis';
import type { AgentInfo, AgentList, AgentRole, AgentScope } from './agents';
import type { QueueHost } from './host';
import { Callout } from './callout';
import { linkOpen } from './links';
import { StatusIcon } from './statusIcon';
import { S, ageText, t } from './strings';

const ROLES: readonly AgentRole[] = ['cos', 'cio', 'cto', 'architect', 'lead', 'manager', 'release-manager', 'release'];
const roleName = (r: AgentRole) => t(`agRole_${r.replace('-', '_')}` as 'agRole_cos');
/** The scopes the owner set: the automatic ones are never sent back. */
const own = (s: AgentScope[]) => s.filter((x) => !x.auto);
/** The repo of the PR of an agent: its first repo scope. */
const prRepo = (a: AgentInfo) => a.scopes.find((s) => s.kind === 'repo')?.name;
const prUrl = (repo: string, n: number) => `https://github.com/${repo}/pull/${n}`;
const same = (a: AgentScope, b: AgentScope) => a.kind === b.kind && a.name === b.name;
const scopeText = (s: AgentScope) => t(s.kind === 'repo' ? 'agScopeRepo' : s.kind === 'collection' ? 'agScopeCollection' : 'agScopeRelease', { name: s.name });

export function AgentsCard({ host, collections, repos, now = Date.now }: { host: QueueHost; collections: string[]; repos: string[]; now?: () => number; }) {
  const [agents, setAgents] = useState<AgentInfo[] | null>(null);
  const [bridge, setBridge] = useState<AgentList['bridge']>();
  const [releases, setReleases] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void host.agents?.().then((a) => { if (live) { setAgents(a.agents); setBridge(a.bridge); } }).catch(() => live && setAgents([]));
    void host.queue().then((l) => live && setReleases([...new Set(l.rows.map((r) => r.detail?.milestone?.name).filter((x): x is string => !!x))])).catch(() => undefined);
    return () => { live = false; };
  }, [host]);
  if (!host.agents || !host.agentSet) return null;
  const set = (a: AgentInfo, change: { role?: AgentRole; scopes?: AgentScope[] }) => { void host.agentSet!(a.id, change).then((u) => setAgents((all) => all?.map((x) => (x.id === u.id ? u : x)) ?? null)); };
  const options: AgentScope[] = [...collections.map((name) => ({ kind: 'collection' as const, name })), ...repos.map((name) => ({ kind: 'repo' as const, name })), ...releases.map((name) => ({ kind: 'release' as const, name }))];
  return (
    <section className="rx-card rx-agents" role="region" aria-label={S.agTitle}>
      {bridge && !bridge.available && <Callout tone="info" className="rx-agb">{bridge.reason || S.agBridge}</Callout>}
      {agents && agents.length === 0 && !(bridge && !bridge.available) && <p className="rx-note rx-srow" role="status">{S.agEmpty}</p>}
      <ul className="rx-agl">
        {(agents ?? []).map((a) => (
          <li key={a.id} className="rx-srow rx-agr" data-gone={a.gone || undefined}>
            <span className="rx-grow rx-agt"><b>{a.title}{a.prNumber ? <> {prRepo(a) ? <Link href={prUrl(prRepo(a)!, a.prNumber)} {...linkOpen(prUrl(prRepo(a)!, a.prNumber), host.open)}>{t('agPr', { pr: prName(prRepo(a) ?? '', a.prNumber) })}</Link> : <span className="rx-m">{t('agPr', { pr: prName(prRepo(a) ?? '', a.prNumber) })}</span>}</> : null}</b>
              <span className="rx-m">{a.folder}{a.lastAt && ` · ${t('agActive', { age: ageText(now() - Date.parse(a.lastAt)) })}`}</span>
              <span className="rx-m"><InfoLabel info={S.agModeInfo}>{t('agMode', { mode: !a.mode || a.mode === 'unknown' ? S.agModeUnknown : a.mode })}</InfoLabel></span></span>
            {a.needsInput && <span className="rx-agn" data-testid="needs-you">{S.agNeedsInput}</span>}
            {a.gone && <span className="rx-agg"><StatusIcon tone="warning" />{S.agGone}</span>}
            <Select aria-label={t('agRole', { title: a.title })} value={a.role ?? ''} onChange={(_, d) => d.value && set(a, { role: d.value as AgentRole })}>
              {!a.role && <option value="">{S.agRoleNone}</option>}
              {ROLES.map((r) => <option key={r} value={r}>{roleName(r)}</option>)}
            </Select>
            <span className="rx-ags">
              {a.scopes.length === 0 && <span className="rx-m">{S.agScopeNone}</span>}
              {a.scopes.map((s) => (
                <span key={`${s.kind}:${s.name}`} className="rx-sco">{s.name}{!s.auto && <Button size="small" appearance="subtle" className="rx-tbb" icon={<Dismiss16Regular />} aria-label={t('agScopeRemove', { name: s.name })} title={t('agScopeRemove', { name: s.name })} onClick={() => set(a, { scopes: own(a.scopes).filter((x) => !same(x, s)) })} />}
                </span>
              ))}
              <Menu>
                <MenuTrigger disableButtonEnhancement><Button size="small" appearance="subtle" className="rx-tbb" icon={<Add16Regular />} aria-label={t('agScopeAdd', { title: a.title })} title={t('agScopeAdd', { title: a.title })} /></MenuTrigger>
                <MenuPopover><MenuList>
                  {options.filter((o) => !a.scopes.some((x) => same(x, o))).map((o) => <MenuItem key={`${o.kind}:${o.name}`} icon={<Target16Regular />} onClick={() => set(a, { scopes: [...own(a.scopes), o] })}>{scopeText(o)}</MenuItem>)}
                </MenuList></MenuPopover>
              </Menu>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
