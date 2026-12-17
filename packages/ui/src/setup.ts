import { Config, initI18n, querystring } from './genesis';
import { EN } from './strings';

/** The app's own defaults; the address query outranks them. */
const DEFAULTS = { 'ui.theme': 'auto', 'i18n.lang': 'en' };

/**
 * Loads Genesis config (app defaults, then the address query) and registers the page words as the English catalog.
 * @req FR:reactor/app/host.genesis
 * @req FR:reactor/app/host.genesis.theme
 */
export async function setupGenesis(): Promise<void> {
  Config.load([{ ...DEFAULTS }, querystring() as Record<string, string | number | boolean>]);
  await initI18n({ en: { reactor: EN } });
}
