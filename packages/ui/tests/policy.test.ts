import { describe, expect, it } from 'vitest';
import { addMatch, addOwner, boardState, dropSource, moveToNewProject, projectIcons, removeMatch, setIncludedMany, setProjectIcon, sourcesOf, addProject, addRepo, addSource, buildProjects, moveSource, newProjectName, parseNames, removeProject, removeSource, renameProject, setName, ignoredPrs, listRepos, moveProject, ownerOf, parseEmoji, parseProjects, removeOwner, removeRepo, restore, setEmoji, setFlag, setIncluded, snapshot, unignorePr } from '../src/policy';

const view = (values: Record<string, string>, repos: { repo: string; project: string; excluded: boolean }[] = []) => ({ file: '/home/me/.catalyst/reactor.json', values, repos });

describe('policy edits', () => {
  /** @req FR:reactor/board-page/settings.repos.include */
  it('saves a repo that is switched off in queue.exclude-repos, and removes it when it is switched on', () => {
    expect(setIncluded({}, 'acme/app', false)).toEqual({ 'queue.exclude-repos': 'acme/app' });
    expect(setIncluded({ 'queue.exclude-repos': 'acme/app,acme/web' }, 'Acme/App', true)).toEqual({ 'queue.exclude-repos': 'acme/web' });
  });
  /**
   * @req FR:reactor/board-page/settings.repos.focus
   * @req FR:reactor/board-page/settings.repos.ignore
   */
  it('saves Focus in queue.focus and Ignore in queue.ignore', () => {
    expect(setFlag({}, 'queue.focus', 'acme/app', true)).toEqual({ 'queue.focus': 'acme/app' });
    expect(setFlag({ 'queue.ignore': 'acme/a, acme/b' }, 'queue.ignore', 'acme/a', false)).toEqual({ 'queue.ignore': 'acme/b' });
  });
  /**
   * @req FR:reactor/board-page/settings.repos.icon
   * @req FR:reactor/board-page/settings.repos.icon.auto
   */
  it('saves the icon in queue.emoji with the case the owner wrote, and removes it for Use automatic', () => {
    const v = setEmoji({ 'queue.emoji': 'Acme/Web=🌐' }, 'acme/app', '🧊');
    expect(v).toEqual({ 'queue.emoji': 'Acme/Web=🌐;acme/app=🧊' });
    expect(setEmoji(v, 'ACME/WEB', null)).toEqual({ 'queue.emoji': 'acme/app=🧊' });
    expect(parseEmoji('a/b=🧊;c=🌐')).toEqual([['a/b', '🧊'], ['c', '🌐']]);
  });
  /** @req FR:reactor/board-page/settings.repos.add */
  it('adds a repo to queue.owners once, and brings back an excluded one', () => {
    expect(addRepo({}, 'acme/app')).toEqual({ 'queue.owners': 'acme/app' });
    expect(addRepo({ 'queue.owners': 'acme' }, 'acme/app')).toEqual({ 'queue.owners': 'acme,acme/app' });
    expect(addRepo({ 'queue.owners': 'acme/app' }, 'ACME/app')).toEqual({});
    expect(addRepo({ 'queue.exclude-repos': 'acme/app' }, 'acme/app')).toEqual({ 'queue.owners': 'acme/app', 'queue.exclude-repos': '' });
  });
  /**
   * @req FR:reactor/board-page/settings.repos.remove
   * @req FR:reactor/board-page/settings.repos.remove.owner
   */
  it('removes only a repo added by hand', () => {
    expect(removeRepo({ 'queue.owners': 'acme,acme/app' }, 'acme/app')).toEqual({ 'queue.owners': 'acme' });
    expect(removeRepo({ 'queue.owners': 'acme' }, 'acme/app')).toBeNull();
  });
  /**
   * @req FR:reactor/board-page/settings.structure.source
   */
  it('adds and removes an owner in queue.owners', () => {
    expect(addOwner({}, ' acme ')).toEqual({ 'queue.owners': 'acme' });
    expect(addOwner({ 'queue.owners': 'acme' }, 'ACME')).toEqual({});
    expect(removeOwner({ 'queue.owners': 'acme,beta,beta/x' }, 'beta')).toEqual({ 'queue.owners': 'acme,beta/x' });
    expect(ownerOf('acme/app')).toBe('acme');
  });
  /** @req FR:reactor/board-page/settings.structure.order */
  it('moves a project up or down in queue.projects', () => {
    const v = { 'queue.projects': 'Core=acme/app|acme/web;Tools=beta' };
    expect(parseProjects(v['queue.projects']).map((p) => p.name)).toEqual(['Core', 'Tools']);
    expect(moveProject(v, 'Tools', -1)).toEqual({ 'queue.projects': 'Tools=beta;Core=acme/app|acme/web' });
    expect(moveProject(v, 'Core', -1)).toEqual({});
  });
  /** @req FR:reactor/board-page/settings.live.undo */
  it('restores the whole earlier policy, with a key it did not have saved as empty text', () => {
    const before = snapshot({ 'queue.owners': 'acme', 'queue.emoji': 'a/b=🧊', 'other.key': 'x' });
    expect(before['queue.owners']).toBe('acme');
    expect(before['other.key']).toBeUndefined();
    expect(restore(before)).toMatchObject({ 'queue.owners': 'acme', 'queue.emoji': 'a/b=🧊', 'queue.focus': '', 'queue.ignore': '', 'queue.exclude-repos': '' });
  });
});

describe('repo list', () => {
  /**
   * @req FR:reactor/board-page/settings.repos
   * @req FR:reactor/board-page/settings.repos.show
   */
  it('lists every known repo by owner, then the repos added by hand, with its state', () => {
    const v = view({ 'queue.owners': 'acme,beta/lib', 'queue.focus': 'acme/app', 'queue.ignore': 'acme/old', 'queue.exclude-repos': 'acme/web', 'queue.emoji': 'acme/app=🧊' },
      [{ repo: 'acme/app', project: 'Core', excluded: false }, { repo: 'acme/web', project: 'Core', excluded: true }]);
    const l = listRepos(v, [{ repo: 'acme/zed', project: 'Other' }], { 'acme/app': 3 });
    expect(l.map((r) => [r.owner, r.repo])).toEqual([['acme', 'acme/app'], ['acme', 'acme/old'], ['acme', 'acme/web'], ['acme', 'acme/zed'], [null, 'beta/lib']]);
    const app = l[0]!;
    expect(app).toMatchObject({ focus: true, ignore: false, included: true, emoji: '🧊', open: 3, byHand: false });
    expect(l[1]).toMatchObject({ ignore: true, included: true });
    expect(l[2]).toMatchObject({ included: false });
    expect(l[4]).toMatchObject({ byHand: true });
  });
});

describe('ignored PRs', () => {
  /** @req FR:reactor/board-page/settings.repos.ignore.prs */
  it('keeps PR keys out of the repo list, lists them apart, and removes one key', () => {
    const v = view({ 'queue.owners': 'acme', 'queue.ignore': 'acme/old, acme/app#918' });
    expect(listRepos(v).map((r) => r.repo)).toEqual(['acme/old']);
    expect(ignoredPrs(v.values)).toEqual(['acme/app#918']);
    expect(unignorePr(v.values, 'ACME/app#918')).toEqual({ 'queue.ignore': 'acme/old' });
  });
});

describe('structure', () => {
  const v = view({ 'queue.owners': 'acme,beta/lib,gamma', 'queue.projects': 'Core=acme;Tools=beta' },
    [{ repo: 'acme/app', project: 'Core', excluded: false }, { repo: 'acme/web', project: 'Core', excluded: false }, { repo: 'gamma/x', project: 'gamma', excluded: false }]);
  /**
   * @req FR:reactor/board-page/settings.structure
   * @req FR:reactor/board-page/settings.structure.once
   */
  it('builds projects, then owners that no project names, each repo once', () => {
    const b = buildProjects(v, [], {});
    expect(b.map((p) => [p.name, p.explicit, p.sources, p.repos.map((r) => r.repo)])).toEqual([
      ['Core', true, ['acme'], ['acme/app', 'acme/web']],
      ['Tools', true, ['beta'], ['beta/lib']],
      ['gamma', false, ['gamma'], ['gamma/x']],
    ]);
  });
  /** @req FR:reactor/board-page/settings.structure.name */
  it('renames a named project, and makes a named project of an owner project', () => {
    expect(renameProject(v.values, 'Core', 'Apps')).toEqual({ 'queue.projects': 'Apps=acme;Tools=beta' });
    expect(renameProject(v.values, 'gamma', 'Third')).toEqual({ 'queue.projects': 'Core=acme;Tools=beta;Third=gamma' });
    expect(renameProject(v.values, 'Core', 'tools')).toEqual({});
    expect(renameProject(v.values, 'Core', '  ')).toEqual({});
  });
  /** @req FR:reactor/board-page/settings.structure.new */
  it('adds a project with no source, with a name nobody uses', () => {
    expect(newProjectName(v.values)).toBe('New project');
    expect(newProjectName({ 'queue.projects': 'New project=' })).toBe('New project 2');
    expect(addProject(v.values, 'New project')).toEqual({ 'queue.projects': 'Core=acme;Tools=beta;New project=' });
    expect(parseProjects('New project=')).toEqual([{ name: 'New project', match: [] }]);
  });
  /** @req FR:reactor/board-page/settings.structure.remove */
  it('removes a named project, so its sources return to their owner', () => {
    expect(removeProject(v.values, 'Tools')).toEqual({ 'queue.projects': 'Core=acme' });
    expect(removeProject(v.values, 'gamma')).toEqual({});
  });
  /** @req FR:reactor/board-page/settings.structure.source */
  it('adds a source to queue.owners and to its project, and removes it from both', () => {
    expect(addSource(v.values, 'Core', 'delta')).toEqual({ 'queue.owners': 'acme,beta/lib,gamma,delta', 'queue.projects': 'Core=acme|delta;Tools=beta' });
    expect(addSource(v.values, 'gamma', 'delta/x')).toEqual({ 'queue.owners': 'acme,beta/lib,gamma,delta/x', 'queue.projects': 'Core=acme;Tools=beta;gamma=gamma|delta/x' });
    expect(addSource(v.values, 'gamma', 'gamma/y')).toEqual({ 'queue.owners': 'acme,beta/lib,gamma,gamma/y' });
    expect(removeSource(v.values, 'Core', 'acme')).toEqual({ 'queue.owners': 'beta/lib,gamma', 'queue.projects': 'Core=;Tools=beta' });
    expect(removeSource(v.values, 'gamma', 'gamma')).toEqual({ 'queue.owners': 'acme,beta/lib' });
  });
  /** @req FR:reactor/board-page/settings.structure.move */
  it('moves a source from one project to another', () => {
    expect(moveSource(v.values, 'beta', 'Tools', 'Core')).toEqual({ 'queue.projects': 'Core=acme|beta;Tools=' });
    expect(moveSource(v.values, 'gamma', 'gamma', 'Tools')).toEqual({ 'queue.projects': 'Core=acme;Tools=beta|gamma' });
    expect(moveSource(v.values, 'acme', 'Core', 'gamma')).toEqual({ 'queue.projects': 'Core=;Tools=beta;gamma=gamma|acme' });
  });
  /** @req FR:reactor/board-page/settings.repos.name */
  it('saves a display name in queue.names, and restores the repo name when it is empty', () => {
    expect(parseNames('a/b=Bee;c/d=Dee Dee')).toEqual([['a/b', 'Bee'], ['c/d', 'Dee Dee']]);
    expect(setName({ 'queue.names': 'a/b=Bee' }, 'c/d', ' Dee; ')).toEqual({ 'queue.names': 'a/b=Bee;c/d=Dee' });
    expect(setName({ 'queue.names': 'a/b=Bee' }, 'A/B', '')).toEqual({ 'queue.names': '' });
  });
});

describe('v2 structure', () => {
  const v = view({ 'queue.owners': 'acme,beta/lib', 'queue.exclude-repos': 'acme/web', 'queue.projects': 'Core=acme;Tools=beta', 'queue.project-icons': 'Core=🧱;Tools=🛠️' },
    [{ repo: 'acme/app', project: 'Core', excluded: false }, { repo: 'acme/web', project: 'Core', excluded: true }]);
  /** @req FR:reactor/board-page/settings.structure.icon */
  it('keeps project icons in queue.project-icons, and carries them through a rename and a delete', () => {
    expect(projectIcons(v.values)).toEqual({ Core: '🧱', Tools: '🛠️' });
    expect(setProjectIcon(v.values, 'Core', '🚀')).toEqual({ 'queue.project-icons': 'Tools=🛠️;Core=🚀' });
    expect(setProjectIcon(v.values, 'Core', null)).toEqual({ 'queue.project-icons': 'Tools=🛠️' });
    expect(renameProject(v.values, 'Core', 'Apps')).toEqual({ 'queue.projects': 'Apps=acme;Tools=beta', 'queue.project-icons': 'Apps=🧱;Tools=🛠️' });
    expect(removeProject(v.values, 'Tools')).toEqual({ 'queue.projects': 'Core=acme', 'queue.project-icons': 'Core=🧱' });
  });
  /** @req FR:reactor/board-page/settings.structure.show */
  it('reads the Show on board state of a project as on, off, or mixed, and sets every repo at once', () => {
    const [core] = buildProjects(v, [], {});
    expect(boardState(core!)).toBe('mixed');
    expect(boardState({ ...core!, repos: core!.repos.slice(0, 1) })).toBe('on');
    expect(boardState({ ...core!, repos: core!.repos.slice(1) })).toBe('off');
    expect(setIncludedMany(v.values, ['acme/app', 'acme/web'], false)).toEqual({ 'queue.exclude-repos': 'acme/app,acme/web' });
    expect(setIncludedMany({ 'queue.exclude-repos': 'acme/web,x/y' }, ['acme/app', 'acme/web'], true)).toEqual({ 'queue.exclude-repos': 'x/y' });
  });
  /** @req FR:reactor/board-page/settings.structure.move */
  it('moves one repo to another project, or to a new one, ahead of its owner entry', () => {
    expect(moveSource(v.values, 'acme/app', 'Core', 'Tools')).toEqual({ 'queue.projects': 'Core=acme;Tools=beta|acme/app' });
    expect(moveToNewProject(v.values, 'acme/app', 'Core')).toEqual({ 'queue.projects': 'Core=acme;Tools=beta;New project=acme/app' });
    const moved = buildProjects(view({ ...v.values, 'queue.projects': 'Core=acme;Tools=beta|acme/app' }, v.repos), [], {});
    expect(moved.find((p) => p.name === 'Tools')!.repos.map((r) => r.repo)).toContain('acme/app');
    expect(moved.find((p) => p.name === 'Core')!.repos.map((r) => r.repo)).not.toContain('acme/app');
  });
  /** @req FR:reactor/board-page/settings.structure.rules */
  it('edits the match rules of a project without touching queue.owners', () => {
    expect(addMatch(v.values, 'Core', 'gamma/x')).toEqual({ 'queue.projects': 'Core=acme|gamma/x;Tools=beta' });
    expect(removeMatch(v.values, 'Core', 'ACME')).toEqual({ 'queue.projects': 'Core=;Tools=beta' });
  });
  /** @req FR:reactor/board-page/settings.structure.source */
  it('lists the sources as accounts and repos, and drops one from the owners and every project', () => {
    expect(sourcesOf(v.values)).toEqual([{ name: 'acme', kind: 'account' }, { name: 'beta/lib', kind: 'repo' }]);
    expect(dropSource({ ...v.values, 'queue.projects': 'Core=acme|beta/lib' }, 'beta/lib')).toEqual({ 'queue.owners': 'acme', 'queue.projects': 'Core=acme' });
  });
});
