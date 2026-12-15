/**
 * The repo rules of the Settings window: each edit returns the `queue.*` keys to save. Pure.
 */
import type { PolicyView } from './host';

export type Values = Record<string, string>;
/** The keys the policy route accepts. @req FR:reactor/queue-feed/edit.keys */
export const KEYS = ['queue.owners', 'queue.focus', 'queue.ignore', 'queue.exclude-repos', 'queue.emoji', 'queue.names', 'queue.projects', 'queue.project-icons', 'queue.first-repos'] as const;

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

/** Writes projects as `Name=a|b;Name2=`. A project with no source keeps its name. */
const ser = (list: { name: string; match: string[] }[]): string => list.map((p) => `${p.name}=${p.match.join('|')}`).join(';');
type Project = { name: string; match: string[] };
const eq = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** `owner/repo=Display name;…` as pairs. */
export function parseNames(s = ''): [string, string][] {
  return s.split(';').flatMap((e) => { const i = e.indexOf('='); const k = e.slice(0, i).trim(); const v = e.slice(i + 1).trim(); return i > 0 && k && v ? [[k, v] as [string, string]] : []; });
}

/**
 * Sets the display name of a repo in queue.names, or restores the repo name when the text is empty.
 * @req FR:reactor/board-page/settings.repos.name
 */
export function setName(v: Values, repo: string, name: string | null): Values {
  const text = (name ?? '').replace(/;/g, ' ').trim();
  const rest = parseNames(v['queue.names']).filter(([k]) => !same(k, repo));
  return { 'queue.names': (text ? [...rest, [repo, text] as [string, string]] : rest).map(([k, n]) => `${k}=${n}`).join(';') };
}

/** One block of the Settings page: a project, its sources, and its repos. */
export interface ProjectBlock { name: string; /** Named in queue.projects. */ explicit: boolean; sources: string[]; repos: RepoLine[] }

/**
 * The structure of the board, once: named projects in order, then each owner that no project names. A repo sits under the first project whose entries name it or its owner, else under its owner.
 * @req FR:reactor/board-page/settings.structure
 * @req FR:reactor/board-page/settings.structure.once
 */
export function buildProjects(view: PolicyView, read: { repo: string; project?: string }[] = [], open: Record<string, number> = {}): ProjectBlock[] {
  const list = parseProjects(view.values['queue.projects']);
  const lines = listRepos(view, read, open);
  const projectOf = (repo: string) => (list.find((p) => p.match.some((m) => same(m, repo))) ?? list.find((p) => p.match.some((m) => same(m, ownerOf(repo)))))?.name;
  const owners = csv(view.values['queue.owners']);
  const blocks: ProjectBlock[] = list.map((p) => ({ name: p.name, explicit: true, sources: p.match, repos: lines.filter((l) => projectOf(l.repo) === p.name) }));
  const names = new Set<string>();
  for (const l of lines) {
    if (projectOf(l.repo)) continue;
    const name = ownerOf(l.repo);
    if (names.has(name.toLowerCase())) continue;
    names.add(name.toLowerCase());
    blocks.push({ name, explicit: false, sources: owners.filter((o) => same(ownerOf(o), name) && !projectOf(o)), repos: lines.filter((x) => !projectOf(x.repo) && same(ownerOf(x.repo), name)) });
  }
  // An owner with no repo read yet still shows.
  for (const o of owners) if (!projectOf(o) && !names.has(ownerOf(o).toLowerCase())) { names.add(ownerOf(o).toLowerCase()); blocks.push({ name: ownerOf(o), explicit: false, sources: owners.filter((x) => same(ownerOf(x), ownerOf(o)) && !projectOf(x)), repos: [] }); }
  return blocks;
}

/** The icon of each project, by project name. @req FR:reactor/board-page/settings.structure.icon */
export function projectIcons(v: Values): Record<string, string> {
  return Object.fromEntries(parseEmoji(v['queue.project-icons']));
}

/** Sets or removes the icon of a project; `null` is the monogram. */
export function setProjectIcon(v: Values, name: string, emoji: string | null): Values {
  const rest = parseEmoji(v['queue.project-icons']).filter(([k]) => !same(k, name));
  return { 'queue.project-icons': (emoji ? [...rest, [name, emoji] as [string, string]] : rest).map(([k, e]) => `${k}=${e}`).join(';') };
}

/** The icon patch of a rename (`to` a name) or a delete (`to` null); empty when the project has no icon. */
function renameIcon(v: Values, name: string, to: string | null): Values {
  const icon = projectIcons(v)[name];
  if (!icon) return {};
  const pairs = parseEmoji(v['queue.project-icons']);
  const next = to ? pairs.map(([k, e]) => (same(k, name) ? [to, e] as [string, string] : [k, e] as [string, string])) : pairs.filter(([k]) => !same(k, name));
  return { 'queue.project-icons': next.map(([k, e]) => `${k}=${e}`).join(';') };
}

/** Whether a project shows on the board: all its repos, none, or some. @req FR:reactor/board-page/settings.structure.show */
export const boardState = (b: ProjectBlock): 'on' | 'off' | 'mixed' => {
  const on = b.repos.filter((r) => r.included).length;
  return on === b.repos.length ? 'on' : on === 0 ? 'off' : 'mixed';
};

/** Includes or excludes many repos at once. */
export function setIncludedMany(v: Values, repos: string[], on: boolean): Values {
  const rest = csv(v['queue.exclude-repos']).filter((x) => !has(repos, x));
  return { 'queue.exclude-repos': (on ? rest : [...rest, ...repos]).join(',') };
}

/** Moves one repo into a new project that holds only it. @req FR:reactor/board-page/settings.structure.move */
export function moveToNewProject(v: Values, repo: string, from: string, name = 'New project'): Values {
  const list = parseProjects(v['queue.projects']).map((p) => (p.name === from ? { ...p, match: p.match.filter((m) => !same(m, repo)) } : p));
  return { 'queue.projects': ser([...list, { name: newProjectName(v, name), match: [repo] }]) };
}

/** Adds an owner or owner/repo entry to a project's match rules only. @req FR:reactor/board-page/settings.structure.rules */
export function addMatch(v: Values, project: string, token: string): Values {
  const list = parseProjects(v['queue.projects']);
  const next = placeSource(list, project, token.trim());
  return { 'queue.projects': ser(next) };
}

/** Removes an entry from a project's match rules only. */
export function removeMatch(v: Values, project: string, token: string): Values {
  return { 'queue.projects': ser(parseProjects(v['queue.projects']).map((p) => (p.name === project ? { ...p, match: p.match.filter((m) => !same(m, token)) } : p))) };
}

/** The GitHub sources: each account and each repo in queue.owners. @req FR:reactor/board-page/settings.structure.source */
export const sourcesOf = (v: Values): { name: string; kind: 'account' | 'repo' }[] => csv(v['queue.owners']).map((name) => ({ name, kind: name.includes('/') ? 'repo' : 'account' }));

/** Drops a source from queue.owners and from every project. */
export function dropSource(v: Values, src: string): Values {
  const out: Values = setFlag(v, 'queue.owners', src, false);
  const list = parseProjects(v['queue.projects']);
  if (list.some((p) => has(p.match, src))) out['queue.projects'] = ser(list.map((p) => ({ ...p, match: p.match.filter((m) => !same(m, src)) })));
  return out;
}

/** A project name that no project uses. */
export function newProjectName(v: Values, base = 'New project'): string {
  const used = parseProjects(v['queue.projects']).map((p) => p.name);
  let name = base;
  for (let n = 2; used.some((u) => eq(u, name)); n++) name = `${base} ${n}`;
  return name;
}

/**
 * Renames a project. An owner project becomes a named project that keeps its owner as the source. Nothing to save for an empty or used name.
 * @req FR:reactor/board-page/settings.structure.name
 */
export function renameProject(v: Values, name: string, to: string): Values {
  const next = to.trim().replace(/[;=|]/g, ' ').trim();
  const list = parseProjects(v['queue.projects']);
  if (!next || next === name || list.some((p) => !eq(p.name, name) && eq(p.name, next))) return {};
  const i = list.findIndex((p) => p.name === name);
  const icons = renameIcon(v, name, next);
  if (i < 0) return { 'queue.projects': ser([...list, { name: next, match: [name] }]), ...icons };
  return { 'queue.projects': ser(list.map((p, j) => (j === i ? { ...p, name: next } : p))), ...icons };
}

/**
 * Adds a named project with no source.
 * @req FR:reactor/board-page/settings.structure.new
 */
export function addProject(v: Values, name: string): Values {
  return { 'queue.projects': ser([...parseProjects(v['queue.projects']), { name: newProjectName(v, name), match: [] }]) };
}

/**
 * Removes a named project; its sources fall back to the project of their owner. An owner project has nothing to remove.
 * @req FR:reactor/board-page/settings.structure.remove
 */
export function removeProject(v: Values, name: string): Values {
  const list = parseProjects(v['queue.projects']);
  return list.some((p) => p.name === name) ? { 'queue.projects': ser(list.filter((p) => p.name !== name)), ...renameIcon(v, name, null) } : {};
}

/** Puts a source in a project's entries, and names an owner project when it needs one. */
function placeSource(list: Project[], project: string, src: string): Project[] {
  const i = list.findIndex((p) => p.name === project);
  if (i >= 0) return list.map((p, j) => (j === i && !has(p.match, src) ? { ...p, match: [...p.match, src] } : p));
  return same(ownerOf(src), project) && !list.some((p) => has(p.match, src) || has(p.match, ownerOf(src))) ? list : [...list, { name: project, match: [project, src] }];
}

/**
 * Adds a source (owner or owner/repo) to queue.owners and to the project that holds it.
 * @req FR:reactor/board-page/settings.structure.source
 */
export function addSource(v: Values, project: string, src: string): Values {
  const s = src.trim();
  if (!s) return {};
  const out: Values = s.includes('/') ? addRepo(v, s) : addOwner(v, s);
  const list = parseProjects(v['queue.projects']);
  const next = placeSource(list, project, s);
  if (ser(next) !== ser(list)) out['queue.projects'] = ser(next);
  return out;
}

/**
 * Removes a source from its project and from queue.owners.
 * @req FR:reactor/board-page/settings.structure.source
 */
export function removeSource(v: Values, project: string, src: string): Values {
  const out: Values = setFlag(v, 'queue.owners', src, false);
  const list = parseProjects(v['queue.projects']);
  if (list.some((p) => p.name === project)) out['queue.projects'] = ser(list.map((p) => (p.name === project ? { ...p, match: p.match.filter((m) => !same(m, src)) } : p)));
  return out;
}

/**
 * Moves a source from one project to another.
 * @req FR:reactor/board-page/settings.structure.move
 */
export function moveSource(v: Values, src: string, from: string, to: string): Values {
  if (from === to) return {};
  const list = parseProjects(v['queue.projects']).map((p) => (p.name === from ? { ...p, match: p.match.filter((m) => !same(m, src)) } : p));
  return { 'queue.projects': ser(placeSource(list, to, src)) };
}

/** Moves a project one place up (-1) or down (1). Nothing to save at the end of the list. */
export function moveProject(v: Values, name: string, by: -1 | 1): Values {
  const list = parseProjects(v['queue.projects']);
  const i = list.findIndex((p) => p.name === name);
  const j = i + by;
  if (i < 0 || j < 0 || j >= list.length) return {};
  [list[i], list[j]] = [list[j]!, list[i]!];
  return { 'queue.projects': ser(list) };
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
