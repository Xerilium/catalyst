import { describe, expect, it } from 'vitest';
import { repoOfClone } from '../src/host/agents-repo';

// @req FR:reactor/releases/agents.scope
describe('the repo of a clone', () => {
  const cfg = (url: string) => () => `[core]\n\tbare = false\n[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`;
  it('reads the GitHub origin, over https and ssh', () => {
    expect(repoOfClone('/w/hub', cfg('https://github.com/acme/hub.git'))).toBe('acme/hub');
    expect(repoOfClone('/w/hub', cfg('git@github.com:acme/hub.git'))).toBe('acme/hub');
  });
  it('has none for another host, another remote, or no clone', () => {
    expect(repoOfClone('/w/x', cfg('https://example.test/acme/hub.git'))).toBeUndefined();
    expect(repoOfClone('/w/x', () => '[remote "upstream"]\n\turl = git@github.com:acme/hub.git\n')).toBeUndefined();
    expect(repoOfClone('/w/x', () => { throw new Error('no file'); })).toBeUndefined();
  });
});
