/**
 * The causes that make the Sweep state yellow or red, most severe first, with the one-line reason and the step that fixes it.
 * The flyout, the Auto-sweep menu, the Settings state button, the tip, and Monitoring read the same list.
 * @req FR:reactor/sweep-driver/status.banner
 * @req FR:reactor/sweep-driver/status.banner.cause
 */
import { timeText } from './format';
import { type DriverView, diskPct, diskTone, quotaCritical, statusOf, meterOf, meterTone } from './capacity';
export { diskPct, diskTone };
import { S, t } from './strings';

/** What a button of a banner does; the page maps it. */
export type CauseAction = 'resume' | 'storage' | 'signin' | 'setup' | 'folder' | 'check';
export interface Cause { id: string; tone: 'warn' | 'error'; text: string; /** Absent when the owner can do nothing, such as with no network. @req FR:reactor/sweep-driver/status.banner.cta */ cta?: { label: string; action: CauseAction }; /** The quiet second action, such as showing the Reactor folder for a full disk. @req FR:reactor/sweep-driver/status.banner.folder */ cta2?: { label: string; action: CauseAction } }

/** Where the owner is, so no action points there. @req FR:reactor/sweep-driver/status.banner.target */
export interface Here { /** Monitoring shows. */ monitoring?: boolean; /** The tab of Monitoring. */ tab?: string; /** The host can show a folder in the file manager. */ canReveal?: boolean }
/** What an action does from here: `hide` when it would change nothing the owner sees, `go` to switch the view and light its target, `act` to change the state. */
export type CauseStep = 'hide' | 'go' | 'act';

/** The one rule for every action: never point at where the owner already is. @req FR:reactor/sweep-driver/status.banner.target */
export function causeStep(a: CauseAction, here: Here = {}): CauseStep {
  if (a === 'storage') return here.monitoring && here.tab === 'system' ? 'hide' : 'go';
  if (a === 'folder') return here.canReveal ? 'act' : 'hide';
  return 'act';
}

/** The causes with each action that would change nothing taken out. */
export function visibleCauses(causes: Cause[], here: Here = {}): Cause[] {
  const keep = (x?: { label: string; action: CauseAction }) => (x && causeStep(x.action, here) !== 'hide' ? x : undefined);
  return causes.map((c) => { const { cta, cta2, ...rest } = c; const a = keep(cta); const b = keep(cta2); return { ...rest, ...(a ? { cta: a } : {}), ...(b ? { cta2: b } : {}) }; });
}

/** What the page does for each action; `storage` opens Monitoring at the System tab and lights the disk tile. */
export interface CauseHandlers { resume(): void; signin(): void; setup(): void; storage(): void; folder(): void; check(): void }
/** Runs an action, or does nothing when it hides; true when it did something. @req FR:reactor/sweep-driver/status.banner.target */
export function runCauseAction(a: CauseAction, h: CauseHandlers, here: Here = {}): boolean {
  if (causeStep(a, here) === 'hide') return false;
  h[a]();
  return true;
}
/** The hold the host names for a GitHub sign-in that expired: one click reads again. @req FR:reactor/sweep-driver/breaker.fatal.github-signin */
const GITHUB_EXPIRED = /^GitHub sign-in expired/;
/** The tile that `storage` lights. */
export const DISK_TILE = 'system-disk';

/** The clock time of a retry; inside this minute it names the next one, so it never looks past. */
const retryAt = (iso: string, now: number) => { const at = Date.parse(iso); return timeText(Math.floor(at / 60_000) > Math.floor(now / 60_000) ? at : (Math.floor(now / 60_000) + 1) * 60_000); };

/**
 * Every cause, most severe first (red before yellow, then the order of the list). Empty when the state is normal.
 * @req FR:reactor/sweep-driver/status.banner.order
 */
export function causesOf(v: DriverView | undefined, now = Date.now()): Cause[] {
  if (!v || !v.enabled || v.state === 'off') return [];
  const out: Cause[] = [];
  const st = statusOf(v);
  const hc = v.holdCause;
  if (hc?.code === 'network') out.push({ id: 'network', tone: 'error', text: S.causeNetwork });
  // The quota names the wait, so it speaks alone for the limit.
  else if (hc && !(hc.code === 'github-limit' && v.quota?.resetAt)) out.push({ id: hc.code, tone: hc.code === 'github-limit' || hc.code === 'usage' || hc.code === 'overloaded' ? 'warn' : 'error', text: hc.text, ...(hc.code === 'signin' ? { cta: GITHUB_EXPIRED.test(hc.text) ? { label: S.causeCheckAgain, action: 'check' as const } : { label: S.sSignInAction, action: 'signin' as const } } : {}) });
  if (st.signIn && hc?.code !== 'signin') out.push({ id: 'signin', tone: 'error', text: st.signIn === 'expired' ? S.capSignInExpired : S.sSignInFirst, cta: { label: S.sSignInAction, action: 'signin' } });
  if (st.setup && v.block) out.push({ id: 'setup', tone: st.setup === 'full' ? 'error' : 'warn', text: v.block.label ?? S.capTipSetup, cta: { label: S.capSetupLink, action: 'setup' } });
  if (v.quota) out.push({ id: 'github-limit', tone: quotaCritical(v.quota, now) ? 'error' : 'warn', text: v.quota.resetAt ? t('causeGithubLimit', { time: retryAt(v.quota.resetAt, now) }) : S.causeGithubLimitNone });
  const dp = diskPct(v);
  if (diskTone(dp) !== 'ok') out.push({ id: 'disk', tone: diskTone(dp) as 'warn' | 'error', text: S.causeDisk, cta: { label: S.causeOpenStorage, action: 'storage' }, cta2: { label: S.causeShowFolder, action: 'folder' } });
  for (const k of ['cpu', 'mem'] as const) { const m = meterOf(v, k); if (m && meterTone(m) === 'over') out.push({ id: k, tone: 'warn', text: t('capOver', { name: t(k === 'cpu' ? 'capCpuName' : 'capMemName'), used: `${Math.round((m.used / (m.limit || 1)) * 100)}%`, limit: '100%' }) }); }
  if (v.state === 'paused') out.push({ id: 'paused', tone: 'warn', text: v.reason ? t('capPausedGov', { reason: v.reason }) : S.causePaused, cta: { label: S.capResume, action: 'resume' } });
  // A cause the host names for a wait that no cause above explains.
  if (!out.length && v.state === 'waiting' && v.reason && v.hold !== 'check') out.push({ id: 'wait', tone: 'warn', text: v.reason.trim() });
  const rank = (c: Cause) => (c.tone === 'error' ? 0 : 1);
  return out.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map((x) => x.c);
}
