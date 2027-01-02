import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { menuIconPng, rasterize, type MenuIcon } from '../electron/menuicons';
import { paneMenuTemplate } from '../electron/panemenu';

describe('menu icons', () => {
  // @req FR:reactor/app/pane.toolbar.menu
  it('draws a PNG with ink on a clear ground for every icon a menu item names', () => {
    const names = new Set(paneMenuTemplate({ run: () => undefined }).flatMap((i) => (i.glyph ? [i.glyph] : [])));
    expect(names.size).toBeGreaterThan(8);
    for (const n of names as Set<MenuIcon>) {
      const png = menuIconPng(n);
      expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      expect(png.readUInt32BE(16)).toBe(32);
      const a = rasterize(n, 32);
      const ink = a.filter((v) => v > 0).length;
      expect(ink).toBeGreaterThan(20);
      expect(ink).toBeLessThan(400);
    }
  });
  // @req FR:reactor/app/pane.toolbar.menu
  it('writes a data stream that inflates to one row of RGBA for each line', () => {
    const png = menuIconPng('reload', 16);
    const idat = png.indexOf('IDAT');
    const len = png.readUInt32BE(idat - 4);
    expect(inflateSync(png.subarray(idat + 4, idat + 4 + len)).length).toBe(16 * (16 * 4 + 1));
  });
});
