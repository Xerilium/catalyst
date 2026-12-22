import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { menuPlace } from '../src/menuPlace';

describe('menu placement beside the pane', () => {
  /** @req FR:reactor/board-page/act.select.pane */
  it('bounds the flip and the overflow to the board column, so nothing crosses into the pane', () => {
    const column = document.createElement('div');
    const p = menuPlace(column, 'after', 'start');
    expect(p.flipBoundary).toBe(column);
    expect(p.overflowBoundary).toBe(column);
  });
  /** @req FR:reactor/board-page/act.select.pane */
  it('opens a submenu on the other side when the first side crosses the edge', () => {
    expect(menuPlace(null, 'after', 'start').fallbackPositions).toContain('before-top');
    expect(menuPlace(null, 'below', 'end').fallbackPositions).toContain('above-end');
  });
  /** @req FR:reactor/board-page/act.select.pane */
  it('is the placement of the action menu and its Importance and More submenus, which keeps no hover hint that the pane would clip', () => {
    const rows = readFileSync(join(__dirname, '../src/rows.tsx'), 'utf8');
    expect(rows.match(/positioning=\{menuPlace\(column,/g)).toHaveLength(3);
    expect(rows).not.toMatch(/title=\{S\.releaseHint\}/);
  });
});
