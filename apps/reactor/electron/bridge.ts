/**
 * Validation of the bridge calls that carry data. Pure.
 */

export interface ConfirmOptions { message: string; detail?: string; confirm: string; cancel: string }

const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() !== '' ? v.slice(0, max) : null);

/**
 * A confirm request: plain text for the message, the two buttons, and an optional detail.
 * @req FR:reactor/app/host.bridge
 * @req FR:reactor/app/host.bridge.confirm
 */
export function confirmOptions(o: unknown): ConfirmOptions | null {
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  const message = text(r.message, 1000);
  const confirm = text(r.confirm, 40);
  const cancel = text(r.cancel, 40);
  if (!message || !confirm || !cancel) return null;
  const detail = r.detail === undefined ? null : text(r.detail, 2000);
  return { message, ...(detail ? { detail } : {}), confirm, cancel };
}

export type ThemeSource = 'system' | 'light' | 'dark';

/**
 * A theme source, or null for anything else.
 * @req FR:reactor/app/native.theme
 * @req FR:reactor/app/host.bridge.theme
 */
export const parseTheme = (v: unknown): ThemeSource | null => (v === 'system' || v === 'light' || v === 'dark' ? v : null);
