import { describe, expect, it } from 'vitest';
import { editSource, entryMatches, isRead, addMatch, addOwner, boardState, dropSource, moveToNewCollection, collectionIcons, removeMatch, setIncludedMany, setCollectionIcon, addCollection, addRepo, addSource, buildCollections, moveSource, newCollectionName, parseNames, removeCollection, removeSource, renameCollection, setName, listRepos, moveCollection, ownerOf, parseEmoji, parseCollections, removeOwner, removeRepo, restore, setEmoji, setFlag, setIncluded, snapshot, KEYS } from '../src/policy';

const view = (values: Record<string, string>, repos: { repo: string; collection: string; excluded: boolean }[] = []) => ({ file: '/home/me/.xe/config/reactor.json', values, repos });

describe('policy edits', () => {
  /** @req FR:reactor/board-page/settings.repos.include */
  it('saves a repo that is switched off in queue.exclude-repos, and removes it when it is switched on', () => {
    expect(setIncluded({}, 'acme/app', false)).toEqual({ 'queue.exclude-repos': 'acme/app' });
    expect(setIncluded({ 'queue.exclude-repos': 'acme/app,acme/web' }, 'Acme/App', true)).toEqual({ 'queue.exclude-repos': 'acme/web' });
  });
  it('saves a flag list, and has no queue.focus key', () => {
    expect(setFlag({}, 'queue.exclude-repos', 'acme/app', true)).toEqual({ 'queue.exclude-repos': 'acme/app' });
    expect(setFlag({ 'queue.exclude-repos': 'acme/a, acme/b' }, 'queue.exclude-repos', 'acme/a', false)).toEqual({ 'queue.exclude-repos': 'acme/b' });
    expect(KEYS).not.toContain('queue.focus');
  });
  /**
   * @req FR:reactor/board-page/settings.repos.icon
   * @req FR:reactor/board-page/settings.repos.icon.default
   */
  it('saves the icon in queue.emoji with the case the owner wrote, and removes it for Use default', () => {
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
  it('moves a collection up or down in queue.collections', () => {
    const v = { 'queue.collections': 'Core=acme/app|acme/web;Tools=beta' };
    expect(parseCollections(v['queue.collections']).map((p) => p.name)).toEqual(['Core', 'Tools']);
    expect(moveCollection(v, 'Tools', -1)).toEqual({ 'queue.collections': 'Tools=beta;Core=acme/app|acme/web' });
    expect(moveCollection(v, 'Core', -1)).toEqual({});
  });
  /** @req FR:reactor/board-page/settings.live.undo */
  it('restores the whole earlier policy, with a key it did not have saved as empty text', () => {
    const before = snapshot({ 'queue.owners': 'acme', 'queue.emoji': 'a/b=🧊', 'other.key': 'x' });
    expect(before['queue.owners']).toBe('acme');
    expect(before['other.key']).toBeUndefined();
    expect(restore(before)).toMatchObject({ 'queue.owners': 'acme', 'queue.emoji': 'a/b=🧊', 'queue.exclude-repos': '' });
    expect(restore(before)).not.toHaveProperty('queue.focus');
  });
});

describe('repo list', () => {
  /**
   * @req FR:reactor/board-page/settings.repos
   * @req FR:reactor/board-page/settings.repos.show
   */
  it('lists every known repo by owner, then the repos added by hand, with its state', () => {
    const v = view({ 'queue.owners': 'acme,beta/lib', 'queue.focus': 'acme/app', 'queue.exclude-repos': 'acme/web', 'queue.emoji': 'acme/app=🧊' },
      [{ repo: 'acme/app', collection: 'Core', excluded: false }, { repo: 'acme/web', collection: 'Core', excluded: true }]);
    const l = listRepos(v, [{ repo: 'acme/zed', collection: 'Other' }], { 'acme/app': 3 });
    expect(l.map((r) => [r.owner, r.repo])).toEqual([['acme', 'acme/app'], ['acme', 'acme/web'], ['acme', 'acme/zed'], [null, 'beta/lib']]);
    const app = l[0]!;
    expect(app).toMatchObject({ included: true, emoji: '🧊', open: 3, byHand: false });
    expect(app).not.toHaveProperty('focus');
    expect(l[1]).toMatchObject({ included: false });
    expect(l[3]).toMatchObject({ byHand: true });
    expect(l[0]).not.toHaveProperty('ignore');
  });
});

describe('wildcards', () => {
  /** @req FR:reactor/board-page/settings.includes.wildcard */
  it('matches * against owner/repo for an entry with a slash and the owner for one without, without case', () => {
    expect(entryMatches('ms/finops-*', 'MS/FinOps-Hubs')).toBe(true);
    expect(entryMatches('*/docs', 'zed/docs')).toBe(true);
    expect(entryMatches('ac*', 'acme/app')).toBe(true);
    expect(entryMatches('ac*', 'zed/acme')).toBe(false);
    expect(entryMatches('acme', 'acme/app')).toBe(true);
    expect(entryMatches('acme/app', 'acme/web')).toBe(false);
  });
  it('puts a repo in the collection whose wildcard entry names it, and reads it as included', () => {
    const v = view({ 'queue.owners': 'ms/finops-*,acme', 'queue.collections': 'Fin=ms/finops-*' }, [{ repo: 'ms/finops-hubs', collection: 'Fin', excluded: false }]);
    expect(buildCollections(v).find((b) => b.name === 'Fin')!.repos.map((r) => r.repo)).toEqual(['ms/finops-hubs']);
    expect(isRead(v.values, 'ms/finops-toolkit')).toBe(true);
  });
  /** @req FR:reactor/board-page/settings.includes.edit */
  it('edits an entry in the collection and in queue.owners, and saves nothing for an empty, same, or used entry', () => {
    const vals = { 'queue.owners': 'acme,beta/lib', 'queue.collections': 'Core=acme|beta/lib;Other=acme' };
    expect(editSource(vals, 'Core', 'beta/lib', 'beta/*')).toEqual({ 'queue.owners': 'acme,beta/*', 'queue.collections': 'Core=acme|beta/*;Other=acme' });
    expect(editSource(vals, 'Core', 'beta/lib', ' ')).toEqual({});
    expect(editSource(vals, 'Core', 'beta/lib', 'BETA/lib')).toEqual({});
    expect(editSource(vals, 'Core', 'beta/lib', 'acme')).toEqual({});
  });
});

describe('structure', () => {
  const v = view({ 'queue.owners': 'acme,beta/lib,gamma', 'queue.collections': 'Core=acme;Tools=beta' },
    [{ repo: 'acme/app', collection: 'Core', excluded: false }, { repo: 'acme/web', collection: 'Core', excluded: false }, { repo: 'gamma/x', collection: 'gamma', excluded: false }]);
  /**
   * @req FR:reactor/board-page/settings.structure
   * @req FR:reactor/board-page/settings.structure.once
   */
  it('builds collections, then owners that no collection names, each repo once', () => {
    const b = buildCollections(v, [], {});
    expect(b.map((p) => [p.name, p.explicit, p.sources, p.repos.map((r) => r.repo)])).toEqual([
      ['Core', true, ['acme'], ['acme/app', 'acme/web']],
      ['Tools', true, ['beta'], ['beta/lib']],
      ['gamma', false, ['gamma'], ['gamma/x']],
    ]);
  });
  /** @req FR:reactor/board-page/settings.structure.name */
  it('renames a named collection, and makes a named collection of an owner collection', () => {
    expect(renameCollection(v.values, 'Core', 'Apps')).toEqual({ 'queue.collections': 'Apps=acme;Tools=beta' });
    expect(renameCollection(v.values, 'gamma', 'Third')).toEqual({ 'queue.collections': 'Core=acme;Tools=beta;Third=gamma' });
    expect(renameCollection(v.values, 'Core', 'tools')).toEqual({});
    expect(renameCollection(v.values, 'Core', '  ')).toEqual({});
  });
  /** @req FR:reactor/board-page/settings.structure.new */
  it('adds a collection with no source, with a name nobody uses', () => {
    expect(newCollectionName(v.values)).toBe('New collection');
    expect(newCollectionName({ 'queue.collections': 'New collection=' })).toBe('New collection 2');
    expect(addCollection(v.values, 'New collection')).toEqual({ 'queue.collections': 'Core=acme;Tools=beta;New collection=' });
    expect(parseCollections('New collection=')).toEqual([{ name: 'New collection', match: [] }]);
  });
  /** @req FR:reactor/board-page/settings.structure.remove */
  it('removes a named collection, so its sources return to their owner', () => {
    expect(removeCollection(v.values, 'Tools')).toEqual({ 'queue.collections': 'Core=acme' });
    expect(removeCollection(v.values, 'gamma')).toEqual({});
  });
  /** @req FR:reactor/board-page/settings.structure.source */
  it('adds a source to queue.owners and to its collection, and removes it from both', () => {
    expect(addSource(v.values, 'Core', 'delta')).toEqual({ 'queue.owners': 'acme,beta/lib,gamma,delta', 'queue.collections': 'Core=acme|delta;Tools=beta' });
    expect(addSource(v.values, 'gamma', 'delta/x')).toEqual({ 'queue.owners': 'acme,beta/lib,gamma,delta/x', 'queue.collections': 'Core=acme;Tools=beta;gamma=gamma|delta/x' });
    expect(addSource(v.values, 'gamma', 'gamma/y')).toEqual({ 'queue.owners': 'acme,beta/lib,gamma,gamma/y' });
    expect(removeSource(v.values, 'Core', 'acme')).toEqual({ 'queue.owners': 'beta/lib,gamma', 'queue.collections': 'Core=;Tools=beta' });
    expect(removeSource(v.values, 'gamma', 'gamma')).toEqual({ 'queue.owners': 'acme,beta/lib' });
  });
  /** @req FR:reactor/board-page/settings.structure.move */
  it('moves a source from one collection to another', () => {
    expect(moveSource(v.values, 'beta', 'Tools', 'Core')).toEqual({ 'queue.collections': 'Core=acme|beta;Tools=' });
    expect(moveSource(v.values, 'gamma', 'gamma', 'Tools')).toEqual({ 'queue.collections': 'Core=acme;Tools=beta|gamma' });
    expect(moveSource(v.values, 'acme', 'Core', 'gamma')).toEqual({ 'queue.collections': 'Core=;Tools=beta;gamma=gamma|acme' });
  });
  /** @req FR:reactor/board-page/settings.repos.name */
  it('saves a display name in queue.names, and restores the repo name when it is empty', () => {
    expect(parseNames('a/b=Bee;c/d=Dee Dee')).toEqual([['a/b', 'Bee'], ['c/d', 'Dee Dee']]);
    expect(setName({ 'queue.names': 'a/b=Bee' }, 'c/d', ' Dee; ')).toEqual({ 'queue.names': 'a/b=Bee;c/d=Dee' });
    expect(setName({ 'queue.names': 'a/b=Bee' }, 'A/B', '')).toEqual({ 'queue.names': '' });
  });
});

describe('v2 structure', () => {
  const v = view({ 'queue.owners': 'acme,beta/lib', 'queue.exclude-repos': 'acme/web', 'queue.collections': 'Core=acme;Tools=beta', 'queue.collection-icons': 'Core=🧱;Tools=🛠️' },
    [{ repo: 'acme/app', collection: 'Core', excluded: false }, { repo: 'acme/web', collection: 'Core', excluded: true }]);
  /** @req FR:reactor/board-page/settings.structure.icon */
  it('keeps collection icons in queue.collection-icons, and carries them through a rename and a delete', () => {
    expect(collectionIcons(v.values)).toEqual({ Core: '🧱', Tools: '🛠️' });
    expect(setCollectionIcon(v.values, 'Core', '🚀')).toEqual({ 'queue.collection-icons': 'Tools=🛠️;Core=🚀' });
    expect(setCollectionIcon(v.values, 'Core', null)).toEqual({ 'queue.collection-icons': 'Tools=🛠️' });
    expect(renameCollection(v.values, 'Core', 'Apps')).toEqual({ 'queue.collections': 'Apps=acme;Tools=beta', 'queue.collection-icons': 'Apps=🧱;Tools=🛠️' });
    expect(removeCollection(v.values, 'Tools')).toEqual({ 'queue.collections': 'Core=acme', 'queue.collection-icons': 'Core=🧱' });
  });
  /** @req FR:reactor/board-page/settings.structure.show */
  it('reads the Show on board state of a collection as on, off, or mixed, and sets every repo at once', () => {
    const [core] = buildCollections(v, [], {});
    expect(boardState(core!)).toBe('mixed');
    expect(boardState({ ...core!, repos: core!.repos.slice(0, 1) })).toBe('on');
    expect(boardState({ ...core!, repos: core!.repos.slice(1) })).toBe('off');
    expect(setIncludedMany(v.values, ['acme/app', 'acme/web'], false)).toEqual({ 'queue.exclude-repos': 'acme/app,acme/web' });
    expect(setIncludedMany({ 'queue.exclude-repos': 'acme/web,x/y' }, ['acme/app', 'acme/web'], true)).toEqual({ 'queue.exclude-repos': 'x/y' });
  });
  /** @req FR:reactor/board-page/settings.structure.move */
  it('moves one repo to another collection, or to a new one, ahead of its owner entry', () => {
    expect(moveSource(v.values, 'acme/app', 'Core', 'Tools')).toEqual({ 'queue.collections': 'Core=acme;Tools=beta|acme/app' });
    expect(moveToNewCollection(v.values, 'acme/app', 'Core')).toEqual({ 'queue.collections': 'Core=acme;Tools=beta;New collection=acme/app' });
    const moved = buildCollections(view({ ...v.values, 'queue.collections': 'Core=acme;Tools=beta|acme/app' }, v.repos), [], {});
    expect(moved.find((p) => p.name === 'Tools')!.repos.map((r) => r.repo)).toContain('acme/app');
    expect(moved.find((p) => p.name === 'Core')!.repos.map((r) => r.repo)).not.toContain('acme/app');
  });
  /** @req FR:reactor/board-page/settings.structure.rules */
  it('edits the match rules of a collection without touching queue.owners', () => {
    expect(addMatch(v.values, 'Core', 'gamma/x')).toEqual({ 'queue.collections': 'Core=acme|gamma/x;Tools=beta' });
    expect(removeMatch(v.values, 'Core', 'ACME')).toEqual({ 'queue.collections': 'Core=;Tools=beta' });
  });
  /** @req FR:reactor/board-page/settings.includes.remove */
  it('drops a source from the owners and every collection', () => {
    expect(dropSource({ ...v.values, 'queue.collections': 'Core=acme|beta/lib' }, 'beta/lib')).toEqual({ 'queue.owners': 'acme', 'queue.collections': 'Core=acme' });
  });
});
