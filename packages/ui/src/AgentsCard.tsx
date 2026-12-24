/**
 * The Agents list of Settings: each agent session with its role and scopes, and a mark when the session is gone.
 * @req FR:reactor/releases/agents.list
 * @req FR:reactor/releases/agents.list.row
 * @req FR:reactor/releases/agents.role.fix
 * @req FR:reactor/releases/agents.scope.many
 * @req FR:reactor/releases/agents.stale
 */
import { useEffect, useState } from 'react';
import { Add16Regular, Button, Dismiss16Regular, InfoLabel, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Select } from './genesis';
import type { AgentInfo, AgentRole, AgentScope, QueueHost } from './host';
import { StatusIcon } from './statusIcon';
import { S, ageText, t } from './strings';

const ROLES: readonly AgentRole[] = ['cos', 'cio', 'cto', 'architect', 'lead', 'manager', 'release-manager', 'release'];
const roleName = (r: AgentRole) => t(`agRole_${r.replace('-', '_')}` as 'agRole_cos');
/** The scopes the owner set: the automatic ones are never sent back. */
const own = (s: AgentScope[]) => s.filter((x) => !x.auto);
const same = (a: AgentScope, b: AgentScope) => a.kind === b.kind && a.name === b.name;
const scopeText = (s: AgentScope) => t(s.kind === 'repo' ? 'agScopeRepo' : s.kind === 'collection' ? 'agScopeCollection' : 'agScopeRelease', { name: s.name });

export function AgentsCard({ host, collections, repos, now = Date.now }: { host: QueueHost; collections: string[]; repos: string[]; now?: () => number }) {
  const [agents, setAgents] = useState<AgentInfo[] | null>(null);
  const [releases, setReleases] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void host.agents?.().then((a) => live && setAgents(a)).catch(() => live && setAgents([]));
    void host.queue().then((l) => live && setReleases([...new Set(l.rows.map((r) => r.detail?.milestone?.name).filter((x): x is string => !!x))])).catch(() => undefined);
    return () => { live = false; };
  }, [host]);
  if (!host.agents || !host.agentSet) return null;
  const set = (a: AgentInfo, change: { role?: AgentRole; scopes?: AgentScope[] }) => { void host.agentSet!(a.id, change).then((u) => setAgents((all) => all?.map((x) => (x.id === u.id ? u : x)) ?? null)); };
  const options: AgentScope[] = [...collections.map((name) => ({ kind: 'collection' as const, name })), ...repos.map((name) => ({ kind: 'repo' as const, name })), ...releases.map((name) => ({ kind: 'release' as const, name }))];
  return (
    <section className="rx-card rx-agents" role="region" aria-label={S.agTitle}>
      <div className="rx-srow"><span className="rx-grow"><InfoLabel info={S.agInfo}>{S.agTitle}</InfoLabel></span></div>
      {agents && agents.length === 0 && <p className="rx-sl rx-srow">{S.agEmpty}</p>}
      <ul className="rx-agl">
        {(agents ?? []).map((a) => (
          <li key={a.id} className="rx-srow rx-agr" data-gone={a.gone || undefined}>
            <span className="rx-grow rx-agt"><b>{a.title}</b><span className="rx-m">{a.folder}{a.lastAt && ` · ${t('agActive', { age: ageText(now() - Date.parse(a.lastAt)) })}`}</span></span>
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
                  {options.filter((o) => !a.scopes.some((x) => same(x, o))).map((o) => <MenuItem key={`${o.kind}:${o.name}`} onClick={() => set(a, { scopes: [...own(a.scopes), o] })}>{scopeText(o)}</MenuItem>)}
                </MenuList></MenuPopover>
              </Menu>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
