/**
 * The window's saved place and size. Pure, so a test can hold it without Electron.
 */

export interface Rect { x: number; y: number; width: number; height: number }
export interface WindowState { x?: number; y?: number; width: number; height: number; maximized: boolean }

/** @req FR:reactor/app/native.window */
export const DEFAULT_SIZE = { width: 1280, height: 820 } as const;
export const MIN_SIZE = { width: 800, height: 520 } as const;

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * A saved state from its file text, or null when the text is not one.
 * @req FR:reactor/app/native.window
 */
export function parseWindowState(text: string): WindowState | null {
  let x: unknown;
  try { x = JSON.parse(text); } catch { return null; }
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const o = x as Record<string, unknown>;
  if (!num(o.width) || !num(o.height)) return null;
  return { ...(num(o.x) && num(o.y) ? { x: Math.round(o.x), y: Math.round(o.y) } : {}), width: Math.round(o.width), height: Math.round(o.height), maximized: o.maximized === true };
}

/** True when at least a 100x50 corner of the window shows on the display. */
const shows = (r: Rect, d: Rect) => Math.min(r.x + r.width, d.x + d.width) - Math.max(r.x, d.x) >= 100 && Math.min(r.y + r.height, d.y + d.height) - Math.max(r.y, d.y) >= 50;

/**
 * The state to open with: the saved size within the minimum and the display, at the saved place when a display still shows it.
 * @req FR:reactor/app/native.window
 */
export function placeWindow(saved: WindowState | null, displays: Rect[]): WindowState {
  if (!saved) return { ...DEFAULT_SIZE, maximized: false };
  const at = saved.x !== undefined && saved.y !== undefined ? { x: saved.x, y: saved.y, width: saved.width, height: saved.height } : null;
  const home = (at && displays.find((d) => shows(at, d))) ?? displays[0];
  const width = Math.max(MIN_SIZE.width, home ? Math.min(saved.width, home.width) : saved.width);
  const height = Math.max(MIN_SIZE.height, home ? Math.min(saved.height, home.height) : saved.height);
  const onScreen = at && displays.some((d) => shows({ ...at, width, height }, d));
  return { ...(onScreen && at ? { x: at.x, y: at.y } : {}), width, height, maximized: saved.maximized };
}
