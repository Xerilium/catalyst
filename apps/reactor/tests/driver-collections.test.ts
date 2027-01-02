import { describe, expect, it } from 'vitest';
import { collectionNotes, type CollectionState } from '../src/host/driver/collections';

const ch = (key: string, from: string, to: string) => ({ key, from, to });

describe('collection entries in History', () => {
  /**
   * @req FR:reactor/sweep-driver/config.history.collection
   */
  it('says created while the collection is new in this session, updated after, and deleted wins', () => {
    const seen = new Map<string, CollectionState>();
    expect(collectionNotes([ch('queue.collections', '', 'FTK=microsoft/ftk')], seen).notes).toMatchObject([{ key: 'collection:ftk', text: 'FTK collection created' }]);
    // An edit in the same session keeps it new.
    expect(collectionNotes([ch('queue.collections', 'FTK=microsoft/ftk', 'FTK=microsoft/ftk|o/r')], seen).notes).toMatchObject([{ key: 'collection:ftk', text: 'FTK collection created', items: [expect.stringContaining('microsoft/ftk, o/r')] }]);
    // A collection from an earlier session says updated.
    const old = new Map<string, CollectionState>();
    const names = new Map<string, string>();
    expect(collectionNotes([ch('queue.collections', 'Cat=o/c', 'Cat=o/c|o/d')], old, names).notes).toMatchObject([{ text: 'Cat collection updated' }]);
    // The icon change is an update of that collection, and a delete wins.
    expect(collectionNotes([ch('queue.collection-icons', 'Cat=🐱', 'Cat=🐈')], old, names).notes).toMatchObject([{ key: 'collection:cat', text: 'Cat collection updated' }]);
    expect(collectionNotes([ch('queue.collections', 'Cat=o/c|o/d', '')], old, names).notes).toMatchObject([{ text: 'Cat collection deleted' }]);
    expect(collectionNotes([ch('queue.collections', 'FTK=microsoft/ftk|o/r', '')], seen).notes).toMatchObject([{ text: 'FTK collection deleted' }]);
  });
  // @req FR:reactor/sweep-driver/config.history.collection
  it('gives one entry to a collection that changes in two settings of one save, and leaves the other settings alone', () => {
    const r = collectionNotes([ch('queue.collections', '', 'A=o/a'), ch('queue.collection-icons', '', 'A=🅰️'), ch('queue.agent.auto', 'false', 'true')], new Map());
    expect(r.notes).toHaveLength(1);
    expect(r.notes[0]!.items).toHaveLength(2);
    expect(r.rest).toEqual([ch('queue.agent.auto', 'false', 'true')]);
  });
});
