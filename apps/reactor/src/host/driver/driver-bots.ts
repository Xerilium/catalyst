/**
 * The bot rebase wait: a conflict on a bot PR goes to the bot first, and the AI resolve starts only if the PR still conflicts at the end. State stays in the driver.
 * @req FR:reactor/sweep-driver/bot.rebase
 */
import type { Work } from './executor';
import type { HistoryEntry } from './types';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { prLabel } from '@xerilium/catalyst-queue/settings';
import { BOT_POLL_MS, BOT_REBASE_WAIT_MS } from './driver-support';

/** A conflict to resolve with the AI. */
export interface ResolveEntry { key: string; files: string[]; repoClass: Work['repoClass']; at: string; orig?: Work; notBefore?: number; answer?: string }
/** A resolve that waits for a bot to rebase. */
export interface BotWait { entry: ResolveEntry; label: string; bot: string; until: number; next: number }

export interface BotDeps {
  d: { values: () => Record<string, string>; board?: () => QueueList | undefined; prInfo?: (key: string) => Promise<{ state: string; mergeable?: string } | undefined>; botRebase?: (key: string, bot: string) => Promise<unknown> };
  clock: { now(): number };
  botWait: Map<string, BotWait>;
  resolves: Map<string, ResolveEntry>;
  save: () => void;
  record: (e: HistoryEntry) => void;
  tick: () => void | Promise<unknown>;
}

export function createBots({ d, clock, botWait, resolves, save, record, tick }: BotDeps) {
  /** Resolves that wait for a bot to rebase its own PR: the PR is read every minute, and the resolve starts only if it still conflicts at the end. */
  async function watchBots(): Promise<void> {
    for (const [k, b] of [...botWait]) {
      if (clock.now() < b.next) continue;
      b.next = clock.now() + BOT_POLL_MS;
      const info = await d.prInfo?.(b.entry.key).catch(() => undefined);
      if (!botWait.has(k)) continue;
      if (info && (info.state !== 'open' || info.mergeable === 'MERGEABLE')) {
        botWait.delete(k); save();
        record({ key: b.entry.key, kind: 'check', action: 'bot-rebase', what: info.state === 'open' ? `${b.bot} rebased ${b.label}, so Reactor resolves nothing` : `${b.label} is ${info.state}, so Reactor resolves nothing`, outcome: 'done' });
      } else if (clock.now() >= b.until) {
        botWait.delete(k); save();
        if (info?.mergeable === 'CONFLICTING') { resolves.set(k, b.entry); record({ key: b.entry.key, kind: 'check', action: 'bot-rebase', what: `${b.bot} did not rebase ${b.label}, so Reactor resolves it`, outcome: 'done', items: [`${b.bot} stops managing the PR after a push.`] }); }
        else record({ key: b.entry.key, kind: 'check', action: 'bot-rebase', what: `Could not tell whether ${b.bot} rebased ${b.label}`, outcome: 'failed', cause: 'GitHub did not say yet. The next status check asks again.' });
      }
    }
  }
  /**
   * A conflict on a bot PR goes to the bot first, with the bot's own command. The AI resolve waits for the bot, and runs when the bot did not rebase, or at once when the bot cannot be asked, such as for a fork.
   * @req FR:reactor/sweep-driver/bot.rebase
   */
  function resolveOrAskBot(w: Work, files: string[]): void {
    const k = w.key.toLowerCase();
    const at = new Date(clock.now()).toISOString();
    // @req FR:reactor/sweep-driver/bot.rebase.gate
    const bot = (d.board?.()?.rows ?? []).find((r) => `${r.repo}#${r.number}`.toLowerCase() === k)?.detail?.author;
    if (!d.botRebase || !bot || !/^(dependabot|renovate)\[bot\]$/.test(bot)) { resolves.set(k, { key: w.key, files, repoClass: w.repoClass, at, orig: w }); return; }
    // A restart keeps the wait: the bot was asked already, and is not asked again. @req FR:reactor/sweep-driver/bot.rebase.persist
    if (botWait.has(k)) return;
    const label = prLabel(w.key, d.values()['queue.names']);
    const entry = { key: w.key, files, repoClass: w.repoClass, at, orig: w };
    // With a way to read the PR, the resolve waits in botWait and starts only if the PR still conflicts at the end. @req FR:reactor/sweep-driver/bot.rebase.check
    if (d.prInfo) { botWait.set(k, { entry, label, bot, until: clock.now() + BOT_REBASE_WAIT_MS, next: clock.now() + BOT_POLL_MS }); save(); }
    else resolves.set(k, { ...entry, notBefore: clock.now() + BOT_REBASE_WAIT_MS });
    void d.botRebase(w.key, bot).then(
      () => record({ key: w.key, kind: 'check', action: 'bot-rebase', what: `Asked ${bot} to rebase ${label}`, outcome: 'done', items: [`If it does not in ${BOT_REBASE_WAIT_MS / 60_000} minutes, Reactor resolves it. ${bot} stops managing the PR after a push.`] }),
      (x: unknown) => {
        if (botWait.delete(k)) { resolves.set(k, entry); save(); }
        else { const r = resolves.get(k); if (r) resolves.set(k, { ...r, notBefore: 0 }); }
        record({ key: w.key, kind: 'check', action: 'bot-rebase', what: `Could not ask ${bot} to rebase ${label}`, outcome: 'failed', cause: x instanceof Error ? x.message : String(x), items: [`Reactor resolves it. ${bot} stops managing the PR after a push.`] });
        void tick();
      },
    );
  }
  return { watchBots, resolveOrAskBot };
}
