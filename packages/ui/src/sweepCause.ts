/**
 * The causes that make the Sweep state yellow or red, most severe first, with the one-line reason and the step that fixes it.
 * The flyout, the Auto-sweep menu, the Settings state button, the tip, and Monitoring read the same list.
 * @req FR:reactor/sweep-driver/status.banner
 * @req FR:reactor/sweep-driver/status.banner.cause
 */
import { type DriverView, diskPct, diskTone, quotaCritical, statusOf, meterOf, meterTone } from './capacity';
export { diskPct, diskTone };
import { S, t } from './strings';

/** What a button of a banner does; the page maps it. */
export type CauseAction = 'resume' | 'storage' | 'signin' | 'setup';
export interface Cause { id: string; tone: 'warn' | 'error'; text: string; /** Absent when the owner can do nothing, such as with no network. @req FR:reactor/sweep-driver/status.banner.cta */ cta?: { label: string; action: CauseAction } }

const minutes = (iso: string, now: number) => Math.max(1, Math.ceil((Date.parse(iso) - now) / 60_000));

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
  else if (hc) out.push({ id: hc.code, tone: hc.code === 'github-limit' || hc.code === 'usage' || hc.code === 'overloaded' ? 'warn' : 'error', text: hc.text, ...(hc.code === 'signin' ? { cta: { label: S.sSignInAction, action: 'signin' as const } } : {}) });
  if (st.signIn && hc?.code !== 'signin') out.push({ id: 'signin', tone: 'error', text: st.signIn === 'expired' ? S.capSignInExpired : S.sSignInFirst, cta: { label: S.sSignInAction, action: 'signin' } });
  if (st.setup && v.block) out.push({ id: 'setup', tone: st.setup === 'full' ? 'error' : 'warn', text: v.block.label ?? S.capTipSetup, cta: { label: S.capSetupLink, action: 'setup' } });
  if (v.quota) out.push({ id: 'github-limit', tone: quotaCritical(v.quota, now) ? 'error' : 'warn', text: v.quota.resetAt ? t('causeGithubLimit', { time: t('causeInMin', { n: minutes(v.quota.resetAt, now) }) }) : S.causeGithubLimitNone });
  const dp = diskPct(v);
  if (diskTone(dp) !== 'ok') out.push({ id: 'disk', tone: diskTone(dp) as 'warn' | 'error', text: S.causeDisk, cta: { label: S.causeOpenStorage, action: 'storage' } });
  for (const k of ['cpu', 'mem'] as const) { const m = meterOf(v, k); if (m && meterTone(m) === 'over') out.push({ id: k, tone: 'warn', text: t('capOver', { name: t(k === 'cpu' ? 'capCpuName' : 'capMemName'), used: `${Math.round((m.used / (m.limit || 1)) * 100)}%`, limit: '100%' }) }); }
  if (v.state === 'paused') out.push({ id: 'paused', tone: 'warn', text: v.reason ? t('capPausedGov', { reason: v.reason }) : S.causePaused, cta: { label: S.capResume, action: 'resume' } });
  // A cause the host names for a wait that no cause above explains.
  if (!out.length && v.state === 'waiting' && v.reason && v.hold !== 'check') out.push({ id: 'wait', tone: 'warn', text: v.reason.trim() });
  const rank = (c: Cause) => (c.tone === 'error' ? 0 : 1);
  return out.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map((x) => x.c);
}
