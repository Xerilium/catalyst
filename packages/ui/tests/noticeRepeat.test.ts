import { describe, expect, it } from 'vitest';
import { changed } from '../src/actionNotice';

// @req FR:reactor/board-page/act.progress.once
describe('the notice of a requested action', () => {
  it('posts a state once, however often the queue updates, and posts each new state', () => {
    const w: { said?: string } = {};
    expect(changed(w, { state: 'running' })).toBe(true);
    expect(changed(w, { state: 'running' })).toBe(false);
    expect(changed(w, { state: 'waiting', position: 2 })).toBe(true);
    expect(changed(w, { state: 'running' })).toBe(true);
  });
});
