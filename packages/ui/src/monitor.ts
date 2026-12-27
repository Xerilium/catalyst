/**
 * The view model of the Monitoring lists: the top users of the details flyout, and the filters of Sessions and Servers. Pure.
 */
import { isActive, type Consumer, type Run } from './capacity';
import { t } from './strings';
import type { PollView } from '@xerilium/catalyst-queue/schema';
import type { Server, Session } from './driver';

/** The rows of a top list: the top groups, or the first ones, a `⋯` row, and the Reactor row. */
export type TopRow = { kind: 'item'; c: Consumer; reactor: boolean; /** Reactor is in no list: its row stays and shows no value. */ empty?: boolean } | { kind: 'more'; /** How many groups it stands for. */ n?: number };
export const TOP_N = 5;

const isReactor = (c: Pick<Consumer, 'label'>): boolean => c.label.toLowerCase() === 'reactor';
/** The friendlier of two names: a name with capitals wins over one without. */
const friendlier = (a: string, b: string): string => (a === a.toLowerCase() && b !== b.toLowerCase() ? b : a);

/**
 * One group for names that differ only in case, with the figures added up, ranked by the kind.
 * @req FR:reactor/sweep-driver/monitor.usage.case
 */
export function mergeCase(list: Consumer[], kind: 'cpu' | 'mem'): Consumer[] {
  const by = new Map<string, Consumer>();
  for (const c of list) {
    const id = c.label.toLowerCase();
    const g = by.get(id);
    if (!g) { by.set(id, { ...c }); continue; }
    const cpu = g.cpu === undefined && c.cpu === undefined ? undefined : (g.cpu ?? 0) + (c.cpu ?? 0);
    const stem = g.stem === c.stem ? g.stem : undefined;
    const next: Consumer = { label: friendlier(g.label, c.label), procs: g.procs + c.procs, reactor: g.reactor + c.reactor, memMB: g.memMB + c.memMB, memPct: g.memPct + c.memPct };
    by.set(id, { ...next, ...(stem ? { stem } : {}), ...(cpu !== undefined ? { cpu } : {}) });
  }
  const fig = (c: Consumer) => (kind === 'mem' ? c.memMB : (c.cpu ?? 0));
  return [...by.values()].sort((a, b) => fig(b) - fig(a));
}

/**
 * The rows of one top list: the top 5; when Reactor is not among them, the first 3, a `⋯` row, and the Reactor row, so the row count stays.
 * @req FR:reactor/sweep-driver/monitor.usage.top
 */
export function topRows(list: Consumer[], kind: 'cpu' | 'mem', n = TOP_N): TopRow[] {
  const all = mergeCase(list, kind);
  const item = (c: Consumer): TopRow => ({ kind: 'item', c, reactor: isReactor(c) });
  const at = all.findIndex(isReactor);
  if (at < n) return all.slice(0, n).map(item);
  return [...all.slice(0, n - 2).map(item), { kind: 'more', n: at - (n - 2) }, item(all[at]!)];
}

/**
 * The rows of a top list the host trimmed: the top 3, `+n others` for the groups between, and Reactor; with Reactor missing, the count stands for every other group.
 * @req FR:reactor/sweep-driver/monitor.usage.others
 */
export function topRowsHost(list: Consumer[], kind: 'cpu' | 'mem', others: number): TopRow[] {
  const all = mergeCase(list, kind);
  const item = (c: Consumer): TopRow => ({ kind: 'item', c, reactor: isReactor(c) });
  return [...all.filter((c) => !isReactor(c)).map(item), ...(others > 0 ? [{ kind: 'more' as const, n: others }] : []), ...all.filter(isReactor).map(item)];
}

/**
 * The rows of the System lists, seven in all: with Reactor among the top seven, those seven in rank order; else the top five, `+n others`, and Reactor.
 * @req FR:reactor/sweep-driver/monitor.system
 */
export function topRowsSystem(list: Consumer[], kind: 'cpu' | 'mem', others: number): TopRow[] {
  const all = mergeCase(list, kind);
  const item = (c: Consumer): TopRow => ({ kind: 'item', c, reactor: isReactor(c) });
  const rank = all.findIndex(isReactor);
  if (rank >= 0 && rank < 7) return all.slice(0, 7).map(item);
  const rest = all.filter((c) => !isReactor(c));
  const n = others + Math.max(0, rest.length - 5);
  const mine = all.filter(isReactor).map(item);
  // Reactor always has its row; with no figure it shows a dash. @req FR:reactor/sweep-driver/monitor.system
  const none: TopRow[] = [{ kind: 'item', empty: true, reactor: true, c: { label: 'Reactor', procs: 0, reactor: 0, memMB: 0, memPct: 0, cpu: 0 } }];
  return [...rest.slice(0, 5).map(item), ...(n > 0 ? [{ kind: 'more' as const, n }] : []), ...(mine.length ? mine : none)];
}

/** The filter of Sessions and Servers. @req FR:reactor/sweep-driver/monitor.procs */
export type Owner = 'all' | 'reactor' | 'outside';
export const ownedBy = <T extends { owner: 'reactor' | 'outside' }>(list: T[], f: Owner): T[] => (f === 'all' ? list : list.filter((x) => x.owner === f));
/** Reactor first, then the newest first. */
export const reactorFirst = <T extends { owner: 'reactor' | 'outside'; startedAt: string }>(list: T[]): T[] =>
  [...list].sort((a, b) => (a.owner === b.owner ? Date.parse(b.startedAt) - Date.parse(a.startedAt) || 0 : a.owner === 'reactor' ? -1 : 1));

/**
 * The session that started a server: by its session id, else by its folder; undefined for a server outside every session.
 * @req FR:reactor/sweep-driver/monitor.procs.command
 */
export function originOf(s: Server, sessions: Session[]): Session | undefined {
  return (s.sessionId ? sessions.find((x) => x.id === s.sessionId) : undefined) ?? (s.cwd ? sessions.find((x) => x.folder && x.folder === s.cwd) : undefined);
}

/**
 * The sessions of the view, and each active run the host did not list yet as a Reactor session, so a run shows while it runs.
 * @req FR:reactor/sweep-driver/monitor.procs.once
 */
export function sessionsOf(listed: Session[] | undefined, runs: Run[], name: (r: Run) => string): Session[] {
  const have = new Set((listed ?? []).map((s) => s.id));
  const extra = runs.filter((r) => isActive(r) && !have.has(r.id)).map((r): Session => ({
    id: r.id, name: name(r), kind: 'reactor', kindLabel: t('sesReactorRun'), folder: '', startedAt: r.startedAt, cpu: r.cpu ?? 0, memMB: r.memMB ?? 0,
    status: 'active', owner: 'reactor', pid: r.pid ?? 0, stoppable: true,
  }));
  return [...(listed ?? []), ...extra];
}

/** The rows of GitHub checks; a row is left out when the host does not know it. */
export interface ChecksFacts { next?: string; left?: string }

/**
 * The rows of GitHub checks in Monitoring: when the host checks GitHub next, and the requests the quota has left.
 * The GraphQL quota leads, because the reads spend it; empty when the host knows no repo and no quota yet.
 * @req FR:reactor/sweep-driver/monitor.checks
 */
export function checksFacts(v: PollView | null | undefined, now: number): ChecksFacts {
  if (!v) return {};
  const out: ChecksFacts = {};
  const held = v.heldUntil ? Date.parse(v.heldUntil) : NaN;
  const next = Math.min(...v.repos.map((r) => Date.parse(r.nextAt)).filter((x) => Number.isFinite(x)));
  if (Number.isFinite(held) && held > now) out.next = t('chkHeld', { time: new Date(held).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) });
  else if (Number.isFinite(next)) {
    const ms = next - now;
    out.next = ms <= 0 ? t('chkNow') : t('chkNext', { wait: ms < 60_000 ? t('chkSec') : t('chkMin', { n: Math.round(ms / 60_000) }) });
  }
  const b = v.budget.graphql ?? v.budget.core ?? Object.values(v.budget)[0];
  if (b) out.left = t('chkLeft', { left: b.remaining.toLocaleString('en-US'), limit: b.limit.toLocaleString('en-US') });
  return out;
}

/** The plain name of each setting the Sweep card saves. */
const SETTINGS: Record<string, string> = {
  'queue.agent.auto': 'cfgAuto', 'queue.agent.autoMin': 'cfgAutoMin', 'queue.agent.maxSessions': 'cfgSessions', 'queue.agent.maxWorkers': 'cfgSessions', 'queue.agent.maxServers': 'cfgServers',
  'queue.agent.cpu': 'cfgCpu', 'queue.agent.mem': 'cfgMem', 'queue.driver.nearPercent': 'cfgNear', 'queue.agent.maxRetries': 'cfgRetries', 'queue.agent.worktreeGB': 'cfgWorktreeGB', 'queue.agent.stopAfter': 'cfgStopAfter',
  'queue.agent.runIn': 'cfgRunIn', 'queue.agent.cloudMax': 'cfgCloudMax', 'queue.agent.cloudTimeoutMin': 'cfgCloudTimeout', 'queue.agent.timeoutMin': 'cfgTimeout', 'queue.agent.serverPattern': 'cfgServerPattern',
};
/**
 * A setting in plain words, such as `Max sessions`; the key itself for a setting with no name.
 * @req FR:reactor/sweep-driver/monitor.table.config
 */
export const settingName = (key: string): string => (SETTINGS[key] ? t(SETTINGS[key] as 'cfgAuto') : key);
