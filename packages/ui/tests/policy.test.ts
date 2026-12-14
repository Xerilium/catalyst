import { describe, expect, it } from 'vitest';
import { addOwner, addRepo, ignoredPrs, listRepos, moveProject, ownerOf, parseEmoji, parseProjects, removeOwner, removeRepo, restore, setEmoji, setFlag, setIncluded, snapshot, unignorePr } from '../src/policy';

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
   * @req FR:reactor/board-page/settings.owners.add
   * @req FR:reactor/board-page/settings.owners.remove
   */
  it('adds and removes an owner in queue.owners', () => {
    expect(addOwner({}, ' acme ')).toEqual({ 'queue.owners': 'acme' });
    expect(addOwner({ 'queue.owners': 'acme' }, 'ACME')).toEqual({});
    expect(removeOwner({ 'queue.owners': 'acme,beta,beta/x' }, 'beta')).toEqual({ 'queue.owners': 'acme,beta/x' });
    expect(ownerOf('acme/app')).toBe('acme');
  });
  /** @req FR:reactor/board-page/settings.projects */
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
