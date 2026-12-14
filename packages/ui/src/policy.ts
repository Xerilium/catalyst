/**
 * The repo rules of the Settings window: each edit returns the `queue.*` keys to save. Pure.
 */
import type { PolicyView } from './host';

export type Values = Record<string, string>;
/** The keys the policy route accepts. @req FR:reactor/queue-feed/edit.keys */
export const KEYS = ['queue.owners', 'queue.focus', 'queue.ignore', 'queue.exclude-repos', 'queue.emoji', 'queue.names', 'queue.projects', 'queue.first-repos'] as const;

const csv = (s = ''): string[] => s.split(',').map((x) => x.trim()).filter(Boolean);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const has = (l: string[], v: string) => l.some((x) => same(x, v));

/** The owner of `owner/repo`. */
export const ownerOf = (repo: string): string => repo.split('/')[0] ?? repo;

/** `owner/repo=emoji;owner=emoji` as pairs, with the case the owner wrote. */
export function parseEmoji(s = ''): [string, string][] {
  return s.split(/[;,]/).flatMap((e) => { const [k = '', v = ''] = e.split('='); return k.trim() && v.trim() ? [[k.trim(), v.trim()] as [string, string]] : []; });
}

/** `Name=owner|owner/repo;Name2=owner` as projects. */
export function parseProjects(s = ''): { name: string; match: string[] }[] {
  return s.split(';').map((x) => x.trim()).filter(Boolean).flatMap((entry) => {
    const [head = '', tail = ''] = entry.split('=');
    const name = head.trim();
    return name ? [{ name, match: tail.split('|').map((x) => x.trim()).filter(Boolean) }] : [];
  });
}

/** Lists the repo in a csv key, or leaves it out. */
export function setFlag(v: Values, key: 'queue.focus' | 'queue.ignore' | 'queue.exclude-repos' | 'queue.owners', repo: string, on: boolean): Values {
  const list = csv(v[key]).filter((x) => !same(x, repo));
  return { [key]: (on ? [...list, repo] : list).join(',') };
}

/**
 * A repo that is switched off goes in `queue.exclude-repos`.
 * @req FR:reactor/board-page/settings.repos.include
 */
export const setIncluded = (v: Values, repo: string, on: boolean): Values => setFlag(v, 'queue.exclude-repos', repo, !on);

/** Sets or removes the icon of a repo; `null` is `Use automatic`. */
export function setEmoji(v: Values, repo: string, emoji: string | null): Values {
  const rest = parseEmoji(v['queue.emoji']).filter(([k]) => !same(k, repo));
  return { 'queue.emoji': (emoji ? [...rest, [repo, emoji] as [string, string]] : rest).map(([k, e]) => `${k}=${e}`).join(';') };
}

/** Adds a repo to `queue.owners`, and takes it off the excluded list. Nothing to save when it is there. */
export function addRepo(v: Values, repo: string): Values {
  const out: Values = {};
  if (!has(csv(v['queue.owners']), repo)) out['queue.owners'] = [...csv(v['queue.owners']), repo].join(',');
  if (has(csv(v['queue.exclude-repos']), repo)) out['queue.exclude-repos'] = csv(v['queue.exclude-repos']).filter((x) => !same(x, repo)).join(',');
  return out;
}

/** Removes a repo that was added by hand; `null` for a repo that an owner brings in. */
export function removeRepo(v: Values, repo: string): Values | null {
  return has(csv(v['queue.owners']), repo) ? setFlag(v, 'queue.owners', repo, false) : null;
}

/** Adds an owner (no slash) once. */
export function addOwner(v: Values, owner: string): Values {
  const o = owner.trim();
  return !o || has(csv(v['queue.owners']), o) ? {} : { 'queue.owners': [...csv(v['queue.owners']), o].join(',') };
}
export const removeOwner = (v: Values, owner: string): Values => setFlag(v, 'queue.owners', owner, false);

/** Moves a project one place up (-1) or down (1). Nothing to save at the end of the list. */
export function moveProject(v: Values, name: string, by: -1 | 1): Values {
  const list = parseProjects(v['queue.projects']);
  const i = list.findIndex((p) => p.name === name);
  const j = i + by;
  if (i < 0 || j < 0 || j >= list.length) return {};
  [list[i], list[j]] = [list[j]!, list[i]!];
  return { 'queue.projects': list.map((p) => `${p.name}=${p.match.join('|')}`).join(';') };
}

/** The saved keys of the policy, to restore on Undo. */
export const snapshot = (v: Values): Values => Object.fromEntries(KEYS.flatMap((k) => (v[k] === undefined ? [] : [[k, v[k]!]])));

/**
 * Every key of the earlier policy; a key it did not have is saved as empty text.
 * @req FR:reactor/board-page/settings.live.undo
 */
export const restore = (before: Values): Values => Object.fromEntries(KEYS.map((k) => [k, before[k] ?? '']));

const isPrKey = (k: string) => k.includes('#');

/**
 * The PR keys (`owner/repo#n`) in `queue.ignore`; the repos in that list stay repo rows.
 * @req FR:reactor/board-page/settings.repos.ignore.prs
 */
export const ignoredPrs = (v: Values): string[] => csv(v['queue.ignore']).filter(isPrKey);

/** Takes one PR key off `queue.ignore`. */
export const unignorePr = (v: Values, key: string): Values => setFlag(v, 'queue.ignore', key, false);

/** One line of the repo list. */
export interface RepoLine { repo: string; /** The owner group, or null for the repos added by hand. */ owner: string | null; included: boolean; focus: boolean; ignore: boolean; emoji?: string; open: number; byHand: boolean }

/**
 * Every known repo: the policy, the owners' repos the board read, and the repos named in the focus and ignore lists.
 * The owner groups come first, a repo added by hand last.
 * @req FR:reactor/board-page/settings.repos
 */
export function listRepos(view: PolicyView, read: { repo: string; project?: string }[] = [], open: Record<string, number> = {}): RepoLine[] {
  const v = view.values;
  const owners = csv(v['queue.owners']);
  const byHand = owners.filter((o) => o.includes('/'));
  const seen = new Set<string>();
  const names = [...view.repos.map((r) => r.repo), ...read.map((r) => r.repo), ...csv(v['queue.focus']), ...csv(v['queue.ignore']).filter((k) => !isPrKey(k)), ...csv(v['queue.exclude-repos']), ...byHand].filter((r) => r.includes('/') && !seen.has(r.toLowerCase()) && !!seen.add(r.toLowerCase()));
  const emoji = parseEmoji(v['queue.emoji']);
  const lines = names.map((repo): RepoLine => {
    const hand = has(byHand, repo) && !has(owners, ownerOf(repo));
    return {
      repo, owner: hand ? null : ownerOf(repo), byHand: has(byHand, repo),
      included: !has(csv(v['queue.exclude-repos']), repo), focus: has(csv(v['queue.focus']), repo), ignore: has(csv(v['queue.ignore']), repo),
      emoji: emoji.find(([k]) => same(k, repo))?.[1], open: open[repo] ?? open[names.find((n) => same(n, repo)) ?? repo] ?? 0,
    };
  });
  const rank = (l: RepoLine) => (l.owner === null ? 1 : 0);
  return lines.sort((a, b) => rank(a) - rank(b) || (a.owner ?? '').toLowerCase().localeCompare((b.owner ?? '').toLowerCase()) || a.repo.toLowerCase().localeCompare(b.repo.toLowerCase()));
}

/** True when the repo is on the board's read list: named in `queue.owners`, alone or by its owner, and not excluded. */
export function isRead(v: Values, repo: string): boolean {
  const owners = csv(v['queue.owners']);
  return (has(owners, repo) || has(owners, ownerOf(repo))) && !has(csv(v['queue.exclude-repos']), repo);
}
