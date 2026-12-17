/**
 * Policy: every value that depends on who runs the library. Defaults ship here; owners set values through Genesis config.
 */
import { Config } from './genesis';
import type { Action } from './schema';

export interface Collection { name: string; /** `owner` or `owner/repo` entries. */ match: string[]; }
export interface PrPolicy {
  user: string;
  /** Owners (users or orgs) whose repos to read; empty means the user's own. */
  owners: string[];
  /** `owner/repo#n`, PR urls, or `#n`. A bare `#n` drops PR n in every repo read; prefer `owner/repo#n`. */
  exclude: string[];
  minutes: Record<Action, number>;
  specLinesPerMinute: number;
  /** A review or comment starting with one of these was written by an agent. */
  agentPrefixes: string[];
  /** Phrases in the owner's own words that ask an agent to wait. */
  waitPhrases: string[];
  labels: { autopilot: string; wip: string; paused: string };
  /** Repos (`owner/repo`) kept only when the owner wrote or reviewed the PR. @req FR:reactor/queue/policy.focus */
  focus: string[];
  /** Milestones whose PRs are kept in a focus repo, whoever wrote them. @req FR:reactor/queue/policy.focus-milestones */
  focusMilestones: { repo: string; name: string }[];
  /** Repos (`owner/repo`) whose PRs are never read or placed. @req FR:reactor/queue/policy.exclude-repos */
  excludeRepos: string[];
  /** Repo emoji by `owner/repo` or `owner`. @req FR:reactor/queue/policy.emoji */
  emoji: Record<string, string>;
  /** Order is the collection order; the first match names the collection. */
  collections: Collection[];
  /** Display name by `owner/repo`, in lower case. @req FR:reactor/queue/policy.names */
  names: Record<string, string>;
  /** Repos (`owner/repo`) the policy names in `queue.emoji` or `queue.owners`, with the case the owner wrote. @req FR:reactor/queue/policy.repos */
  known: string[];
  /** Repos (`name` only) that sort first within their collection. */
  firstRepos: string[];
  /** Agent report records file; empty means none. */
  reportsFile: string;
  /** Repos (`owner/repo`) that offer the release actions. @req FR:reactor/queue/policy.release */
  releaseRepos: string[];
  /** Ask tags file by `owner/repo#n`; empty means none. @req FR:reactor/queue/rows.tag.file */
  tagsFile: string;
  /** Show the Others' PRs group; only `queue.show-others=false` turns it off. @req FR:reactor/queue/policy.show-others */
  showOthers: boolean;
}

/**
 * @req FR:reactor/queue/policy.defaults.minutes
 * @req FR:reactor/queue/policy.defaults.rate
 * @req FR:reactor/queue/policy.defaults.prefixes
 */
export const DEFAULT_POLICY: PrPolicy = {
  user: '',
  owners: [],
  exclude: [],
  minutes: { autopilot: 1, publish: 2, approve: 3, signoff: 5, decide: 5, validate: 10, review: 3, sweep: 1, wait: 0 },
  specLinesPerMinute: 20,
  agentPrefixes: ['🤖 [AI]', '⚛️ [Catalyst]'],
  waitPhrases: ['hold', 'on hold', 'wait for', 'wait until', 'my ack', 'ack first', 'until i ack', "don't merge", 'do not merge'],
  labels: { autopilot: 'Status: 🤖 Autopilot', wip: 'Status: 🚧 WIP', paused: 'Status: ⏸️ Paused' },
  focus: [],
  focusMilestones: [],
  excludeRepos: [],
  emoji: {},
  names: {},
  known: [],
  collections: [],
  firstRepos: [],
  reportsFile: '',
  releaseRepos: [],
  tagsFile: '',
  showOthers: true,
};

const list = (s: string): string[] => s.split(',').map((x) => x.trim()).filter(Boolean);

/** A case-blind match of `text` against `pattern`, where `*` stands for any run of characters. */
export function globMatch(pattern: string, text: string): boolean {
  if (!pattern.includes('*')) return pattern.toLowerCase() === text.toLowerCase();
  const body = pattern.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${body}$`, 'i').test(text);
}

/**
 * Whether a collection entry names the repo: an entry with a slash matches `owner/repo`, one without matches the owner. `*` is a wildcard.
 * @req FR:reactor/queue/policy.projects.wildcard
 */
export const entryMatches = (entry: string, repo: string): boolean => globMatch(entry, entry.includes('/') ? repo : repo.split('/')[0] ?? '');

/**
 * Replaces each `queue.owners` entry that has `*` with the known repos or owners it matches. GitHub search takes no wildcard owner, so an entry that matches nothing known reads nothing.
 * @req FR:reactor/queue/policy.owners.wildcard
 */
export function expandOwners(owners: string[], pool: string[]): string[] {
  const concrete = owners.filter((o) => !o.includes('*'));
  const repos = [...new Set([...pool, ...concrete].filter((r) => r.includes('/')))];
  const names = [...new Set([...concrete.filter((o) => !o.includes('/')), ...repos.map((r) => r.split('/')[0]!)])];
  const out = owners.flatMap((o) => (!o.includes('*') ? [o] : o.includes('/') ? repos.filter((r) => globMatch(o, r)) : names.filter((n) => globMatch(o, n))));
  const seen = new Set<string>();
  return out.filter((o) => !seen.has(o.toLowerCase()) && !!seen.add(o.toLowerCase()));
}

/**
 * `Name=owner|owner/repo;Name2=owner`.
 * @req FR:reactor/queue/policy.projects
 */
export function parseCollections(s: string): Collection[] {
  return s.split(';').map((x) => x.trim()).filter(Boolean).flatMap((entry) => {
    const [head, tail = ''] = entry.split('=');
    const name = (head ?? '').trim();
    return name ? [{ name, match: tail.split('|').map((x) => x.trim()).filter(Boolean) }] : [];
  });
}

/**
 * `owner/repo=milestone,owner/repo=milestone`.
 * @req FR:reactor/queue/policy.focus-milestones
 */
export function parseFocusMilestones(s: string): { repo: string; name: string }[] {
  return list(s).flatMap((e) => { const i = e.indexOf('='); const repo = e.slice(0, i).trim(); const name = e.slice(i + 1).trim(); return i > 0 && repo && name ? [{ repo, name }] : []; });
}

/**
 * `owner/repo=emoji;owner=emoji`.
 * @req FR:reactor/queue/policy.emoji
 */
export function parseEmoji(s: string): Record<string, string> {
  return Object.fromEntries(s.split(/[;,]/).flatMap((e) => { const [k = '', v = ''] = e.split('='); return k.trim() && v.trim() ? [[k.trim().toLowerCase(), v.trim()]] : []; }));
}

/**
 * `owner/repo=Display name;owner/repo=Name`.
 * @req FR:reactor/queue/policy.names
 */
export function parseNames(s: string): Record<string, string> {
  return Object.fromEntries(s.split(';').flatMap((e) => { const i = e.indexOf('='); const k = e.slice(0, i).trim().toLowerCase(); const v = e.slice(i + 1).trim(); return i > 0 && k && v ? [[k, v]] : []; }));
}

/**
 * The `owner/repo` keys of `queue.emoji` and the `owner/repo` owners, each once.
 * @req FR:reactor/queue/policy.repos
 */
export function knownRepos(emoji: string, owners: string[]): string[] {
  const keys = emoji.split(/[;,]/).map((e) => e.split('=')[0]!.trim());
  const seen = new Set<string>();
  return [...keys, ...owners].filter((r) => r.includes('/') && !seen.has(r.toLowerCase()) && !!seen.add(r.toLowerCase()));
}

/**
 * Policy from the loaded Genesis config (`queue.*` keys) over the defaults. Unset keys keep the default.
 * @req FR:reactor/queue/policy.@config
 * @req FR:reactor/queue/policy.defaults.minutes
 * @req FR:reactor/queue/policy.defaults.prefixes
 * @req FR:reactor/queue/policy.projects
 * @req FR:reactor/queue/policy.defaults
 * @req FR:reactor/queue/policy.focus
 * @req FR:reactor/queue/policy.focus-milestones
 * @req FR:reactor/queue/policy.ignore.legacy
 * @req FR:reactor/queue/policy.projects.legacy
 * @req FR:reactor/queue/policy.owners.wildcard
 * @req FR:reactor/queue/policy.exclude-repos
 * @req FR:reactor/queue/policy.release
 * @req FR:reactor/queue/policy.first-repos
 * @req FR:reactor/queue/policy.names
 * @req FR:reactor/queue/policy.repos
 * @req FR:reactor/queue/policy.show-others
 */
export function policyFromConfig(): PrPolicy {
  const d = DEFAULT_POLICY;
  const str = (k: string, fallback: string) => Config.get(k) || fallback;
  const csv = (k: string, fallback: string[]) => (Config.get(k) ? list(Config.get(k)) : fallback);
  const old = csv('queue.ignore', []);
  const pool = [...knownRepos(Config.get('queue.emoji'), []), ...Object.keys(parseNames(Config.get('queue.names') || '')), ...csv('queue.focus', d.focus), ...csv('queue.exclude-repos', d.excludeRepos), ...old.filter((x) => !x.includes('#'))];
  const owners = expandOwners(csv('queue.owners', d.owners), pool);
  const min = (a: Action) => (Config.get(`queue.minutes.${a}`) ? Config.getNumber(`queue.minutes.${a}`) : d.minutes[a]);
  return {
    user: str('queue.user', d.user),
    owners,
    exclude: [...csv('queue.exclude', d.exclude), ...old.filter((x) => x.includes('#'))],
    minutes: Object.fromEntries((Object.keys(d.minutes) as Action[]).map((a) => [a, min(a)])) as Record<Action, number>,
    specLinesPerMinute: Config.get('queue.spec-lines-per-minute') ? Config.getNumber('queue.spec-lines-per-minute') : d.specLinesPerMinute,
    agentPrefixes: csv('queue.agent-prefixes', d.agentPrefixes),
    waitPhrases: csv('queue.wait-phrases', d.waitPhrases),
    labels: { autopilot: str('queue.label.autopilot', d.labels.autopilot), wip: str('queue.label.wip', d.labels.wip), paused: str('queue.label.paused', d.labels.paused) },
    focus: csv('queue.focus', d.focus),
    focusMilestones: parseFocusMilestones(Config.get('queue.focus-milestones') || ''),
    excludeRepos: [...csv('queue.exclude-repos', d.excludeRepos), ...old.filter((x) => !x.includes('#'))],
    emoji: Config.get('queue.emoji') ? parseEmoji(Config.get('queue.emoji')) : d.emoji,
    names: Config.get('queue.names') ? parseNames(Config.get('queue.names')) : d.names,
    known: knownRepos(Config.get('queue.emoji'), owners),
    collections: Config.get('queue.collections') || Config.get('queue.projects') ? parseCollections(Config.get('queue.collections') || Config.get('queue.projects')) : d.collections,
    firstRepos: csv('queue.first-repos', d.firstRepos),
    reportsFile: str('queue.reports-file', d.reportsFile),
    releaseRepos: csv('queue.release-repos', d.releaseRepos),
    tagsFile: str('queue.tags-file', d.tagsFile),
    showOthers: Config.get('queue.show-others').trim().toLowerCase() !== 'false',
  };
}
