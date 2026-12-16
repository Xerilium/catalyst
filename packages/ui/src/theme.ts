import { Config } from './genesis';

export type Theme = 'system' | 'light' | 'dark';
const KEY = 'reactor.theme';
const listeners = new Set<() => void>();
let current: Theme | null = null;
let base: string | null = null;

/** The saved theme choice; System when none is saved. */
export const readTheme = (): Theme => { try { const x = localStorage.getItem(KEY); return x === 'light' || x === 'dark' ? x : 'system'; } catch { return 'system'; } };

/** Saves the choice and tells the theme region, which re-renders. */
export const saveTheme = (mode: Theme): void => {
  try { localStorage.setItem(KEY, mode); } catch { /* no storage */ }
  current = mode;
  listeners.forEach((l) => l());
};

export const subscribeTheme = (l: () => void): (() => void) => { listeners.add(l); return () => listeners.delete(l); };
export const themeSnapshot = (): Theme => current ?? readTheme();

/**
 * Pins `ui.theme` to the choice, so the Genesis theme hook follows it in a browser, where no shell sets the system theme.
 * System puts back what the setting held before; with no choice made, the setting stays as it is.
 * @req FR:reactor/board-page/settings.appearance.web
 */
export function pinTheme(mode: Theme): void {
  const held = Config.get('ui.theme');
  if (mode === 'system') { if (base === null) return; set(base); base = null; return; }
  if (base === null) base = held;
  set(`genesis-${mode}`);
}
const set = (id: string): void => {
  if (Config.get('ui.theme') === id) return;
  Config.load([Object.fromEntries(Config.export().map((e) => [e.key, e.value])), { 'ui.theme': id || 'auto' }]);
};
