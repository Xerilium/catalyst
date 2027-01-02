import { describe, expect, it } from 'vitest';
import { mk, rig, show } from './rig';

/** @req FR:reactor/board-page/filter.milestone.picked */
describe('the nav shows what is selected', () => {
  it('lists a selected milestone that has no pin, None too', async () => {
    await show(rig([mk(1, 'approval')], { milestones: ['none'] } as never));
    const on = [...document.querySelectorAll<HTMLElement>('.rx-rail [data-tile][aria-pressed="true"]')].map((t) => t.getAttribute('aria-label'));
    expect(on).toContain('None 1');
  });
});
