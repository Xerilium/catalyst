import { describe, expect, it } from 'vitest';
import { repoLabel } from '../src/settings';

describe('repoLabel', () => {
  /**
   * @req FR:reactor/board-page/names.label
   * @req FR:reactor/sweep-driver/block.notice.names
   */
  it('names a repo or a PR key by its friendly name, from the list map or the raw setting, else owner / repo', () => {
    expect(repoLabel('Acme/Hubs', { 'acme/hubs': 'FinOps hubs' })).toBe('FinOps hubs');
    expect(repoLabel('acme/hubs#12', 'acme/web=Web;Acme/Hubs=FinOps hubs')).toBe('FinOps hubs #12');
    expect(repoLabel('acme/hubs')).toBe('acme / hubs');
    expect(repoLabel('acme/hubs#3', '')).toBe('acme / hubs #3');
  });
});
