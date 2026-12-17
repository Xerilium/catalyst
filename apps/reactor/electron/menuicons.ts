/**
 * The icons of the native menus. Each is a few strokes on a 16 by 16 grid, drawn to a PNG with no image tool and no file to ship,
 * so a menu item gets an icon on every OS.
 */
import { deflateSync } from 'node:zlib';

export type MenuIcon = 'reload' | 'copy' | 'browser' | 'find' | 'zoom-in' | 'zoom-out' | 'zoom-reset' | 'sites' | 'signout' | 'back' | 'forward';
type Pt = [number, number];
type Stroke = Pt[];

/** Points of an arc, in degrees clockwise from 12 o'clock. */
const arc = (cx: number, cy: number, r: number, from: number, to: number, n = 24): Stroke =>
  Array.from({ length: n + 1 }, (_, i) => { const a = ((from + ((to - from) * i) / n) * Math.PI) / 180; return [cx + r * Math.sin(a), cy - r * Math.cos(a)] as Pt; });

const GLYPHS: Record<MenuIcon, Stroke[]> = {
  reload: [arc(8, 8, 5, 40, 330), [[9.5, 1.8], [12.6, 3.4], [10.2, 5.8]]],
  copy: [[[5.5, 5.5], [12.5, 5.5], [12.5, 13], [5.5, 13], [5.5, 5.5]], [[10.5, 3.5], [10.5, 2.5], [3.5, 2.5], [3.5, 10.5], [4.5, 10.5]]],
  browser: [[[7, 3.5], [3.5, 3.5], [3.5, 12.5], [12.5, 12.5], [12.5, 9]], [[9.5, 2.5], [13.5, 2.5], [13.5, 6.5]], [[13.5, 2.5], [7.5, 8.5]]],
  find: [arc(7, 7, 4.2, 0, 360, 32), [[10.2, 10.2], [13.8, 13.8]]],
  'zoom-in': [arc(7, 7, 4.2, 0, 360, 32), [[10.2, 10.2], [13.8, 13.8]], [[5, 7], [9, 7]], [[7, 5], [7, 9]]],
  'zoom-out': [arc(7, 7, 4.2, 0, 360, 32), [[10.2, 10.2], [13.8, 13.8]], [[5, 7], [9, 7]]],
  'zoom-reset': [[[3, 4], [13, 4], [13, 12], [3, 12], [3, 4]], [[6, 8], [10, 8]]],
  sites: [[[8, 2], [13, 4], [13, 8], [8, 14], [3, 8], [3, 4], [8, 2]], [[5.8, 8], [7.4, 9.6], [10.4, 6.4]]],
  signout: [[[7, 3], [3, 3], [3, 13], [7, 13]], [[6, 8], [13, 8]], [[10, 5], [13, 8], [10, 11]]],
  back: [[[13, 8], [3, 8]], [[7, 4], [3, 8], [7, 12]]],
  forward: [[[3, 8], [13, 8]], [[9, 4], [13, 8], [9, 12]]],
};

const dist = (p: Pt, a: Pt, b: Pt): number => {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const l = dx * dx + dy * dy;
  const t = l === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
};

/** Coverage of the strokes, 0 to 255 for each pixel, from a 4 by 4 grid of samples. */
export function rasterize(icon: MenuIcon, px: number, width = 1.4): Uint8Array {
  const scale = px / 16;
  const segs: [Pt, Pt][] = [];
  for (const s of GLYPHS[icon]) for (let i = 1; i < s.length; i++) segs.push([s[i - 1]!, s[i]!]);
  const out = new Uint8Array(px * px);
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
    let hit = 0;
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
      const p: Pt = [(x + (sx + 0.5) / 4) / scale, (y + (sy + 0.5) / 4) / scale];
      if (segs.some(([a, b]) => dist(p, a, b) <= width / 2)) hit++;
    }
    out[y * px + x] = Math.round((hit / 16) * 255);
  }
  return out;
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = (b: Buffer): number => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type: string, data: Buffer): Buffer => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
};

/**
 * One icon as a PNG: black strokes on a clear ground, so a template image takes the color of the menu on macOS.
 * @req FR:reactor/app/pane.toolbar.menu
 */
export function menuIconPng(icon: MenuIcon, px = 32, rgb: [number, number, number] = [0, 0, 0]): Buffer {
  const a = rasterize(icon, px);
  const raw = Buffer.alloc(px * (px * 4 + 1));
  for (let y = 0; y < px; y++) {
    raw[y * (px * 4 + 1)] = 0;
    for (let x = 0; x < px; x++) { const o = y * (px * 4 + 1) + 1 + x * 4; raw[o] = rgb[0]; raw[o + 1] = rgb[1]; raw[o + 2] = rgb[2]; raw[o + 3] = a[y * px + x]!; }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(px, 0); ihdr.writeUInt32BE(px, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
