/**
 * Tori self-run: the detector finds stuck work, the AI is asked only for a new problem, and the actions of Reactor push it forward.
 * Tori adds no label and decides no merge, ready, or Autopilot. Every step goes to the activity log, and each cause she heals goes to the healing log.
 * @req FR:reactor/tori/run.sweep
 * @req FR:reactor/tori/run.fix
 * @req FR:reactor/tori/ask.new
 * @req FR:reactor/tori/ask.budget
 * @req FR:reactor/tori/tools.set
 * @req FR:reactor/tori/tools.ladder
 * @req FR:reactor/tori/activity.log
 * @req FR:reactor/tori/heal.log
 * @req FR:reactor/tori/heal.issue
 */
import { readJsonFile } from '../atomic';
import { readFileSync } from 'node:fs';
import { writeAtomic } from '../actions';
import { anonymize } from '../chat/issue';
import { createDetector, type DetectInput, type Finding, type Thresholds } from './detect';

/** What each finding means, as a person would say it. @req FR:reactor/chat/activity.voice */
const SAID: Record<Finding['kind'], string> = { 'auto-off': 'Auto-sweep is off', 'run-long': 'A run is taking too long', 'queue-stalled': 'Work is waiting, but nothing runs', parked: 'A PR was set aside', 'hold-long': 'Auto-sweep has been stopped for a long time', resting: 'A PR is waiting for the next check', help: 'A PR asked for help' };
const said = (cause: string): string => (SAID as Record<string, string>)[cause] ?? cause.replace(/-/g, ' ');

export const TOOL_NAMES = ['run-now', 'unpark', 'requeue', 'rebase', 're-request-review', 'nudge-session', 'stop-session', 'refresh', 'pause-sweep', 'resume-sweep', 'file-issue'] as const;
export type ToolName = (typeof TOOL_NAMES)[number];
export type ToolArgs = Record<string, string>;
export type ToriTools = Record<ToolName, (args: ToolArgs) => Promise<{ ok: boolean; message: string }>>;
export interface Call { tool: string; args?: ToolArgs; why?: string }

export interface Bundle { findings: Pick<Finding, 'fingerprint' | 'kind' | 'severity' | 'key' | 'evidence'>[]; model: string; /** Tools already tried for these findings: ask for another. */ exclude: string[]; excerpts: string[] }
export interface Activity { id: number; at: string; kind: 'finding' | 'action' | 'closed' | 'issue' | 'notice' | 'budget'; what: string; why: string; evidence: string[]; result: string; key?: string; fingerprint?: string }
export interface Heal { cause: string; failed: string; remedy: string[]; outcome: 'open' | 'healed' | 'escalated'; count: number; first: string; last: string }
export interface Draft { id: string; cause: string; repo: 'reactor' | 'catalyst'; title: string; body: string; count: number; status: 'draft' | 'filed'; at: string }

export interface ToriDeps {
  file?: string;
  now: () => number;
  values: () => Record<string, string>;
  /** True while the host runs: the detector reads the snapshot, with no AI and no action unless fixing is on. @req FR:reactor/tori/run.sweep */
  active: () => boolean;
  /** Turns on the setting that lets Tori fix problems. @req FR:reactor/tori/run.offer */
  enable?: () => void;
  /** Turns on Auto-sweep, after the owner confirms. @req FR:reactor/chat/tori.autosweep */
  startAuto?: () => void;
  snapshot: () => DetectInput;
  ask: (b: Bundle) => Promise<Call[]>;
  tools: ToriTools;
  notify: (n: { fingerprint: string; text: string; key?: string; tried?: string }) => void;
  log: (event: string, fields: Record<string, unknown>) => void;
  thresholds?: Partial<Thresholds>;
}

interface Track { stage: number; lastAt: number; calls: Call[]; tried: string[]; cause: string; evidence: string[]; key?: string }
interface Saved { /** When the owner last read her messages. @req FR:reactor/releases/attention.badge.one */ readAt?: string; offer?: 'declined' | 'accepted'; capLogged?: string; activity: Activity[]; heal: Record<string, Heal>; drafts: Draft[]; asks: number[]; seq: number; /** The help a PR agent asked for, until the PR leaves. @req FR:reactor/tori/help */ help?: { pr: string; need: string; why: string; at: string }[] }

const MIN = 60_000;
const KEEP = 300;
const RECUR = 3;
/** Cause classes that belong to the playbooks and the prompts, else to the app. */
const CATALYST_CAUSES = new Set(['run-long', 'resting']);


export function createTori(d: ToriDeps) {
  const det = createDetector(d.thresholds);
  const s: Saved = { activity: [], heal: {}, drafts: [], asks: [], seq: 0 };
  if (d.file) { try { Object.assign(s, readJsonFile(d.file) as Partial<Saved>); } catch { /* none yet */ } }
  const track = new Map<string, Track>();
  let open: Finding[] = [];
  let checkedAt: number | undefined;
  let budgetLogged = false;
  const iso = (ms: number) => new Date(ms).toISOString();
  const save = () => { if (d.file) try { writeAtomic(d.file, s); } catch (e) { d.log('driver.failure', { error: e instanceof Error ? e.message : String(e) }); } };
  /** The setting Let Tori fix problems: off by default; off reports and logs only. @req FR:reactor/tori/run.fix */
  const fixing = () => /^(true|1|yes|on)$/i.test((d.values()['tori.fix'] ?? '').trim());
  const maxTurns = () => { const n = Number(d.values()['tori.maxTurnsPerHour']); return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 4; };
  const model = () => (d.values()['tori.model'] ?? '').trim() || 'haiku';
  const maxDay = () => { const n = Number(d.values()['tori.maxTurnsPerDay']); return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 24; };
  const usedNow = () => s.asks.filter((t) => d.now() - t < 60 * MIN).length;
  const usedDay = () => s.asks.filter((t) => d.now() - t < 24 * 60 * MIN).length;
  // @req FR:reactor/tori/ask.cap
  const capped = (): 'hour' | 'day' | undefined => (usedDay() >= maxDay() ? 'day' : usedNow() >= maxTurns() ? 'hour' : undefined);
  const log = (a: Omit<Activity, 'id' | 'at'>) => { s.activity.push({ id: ++s.seq, at: iso(d.now()), ...a }); if (s.activity.length > KEEP) s.activity.splice(0, s.activity.length - KEEP); };

  const heal = (cause: string, patch: Partial<Heal> & { failed?: string }, bump = false) => {
    const h = s.heal[cause] ?? { cause, failed: patch.failed ?? '', remedy: [], outcome: 'open' as const, count: 0, first: iso(d.now()), last: iso(d.now()) };
    s.heal[cause] = { ...h, ...patch, remedy: [...new Set([...h.remedy, ...(patch.remedy ?? [])])], count: h.count + (bump ? 1 : 0), last: iso(d.now()) };
    // A cause that comes back again and again becomes a fix: an anonymized issue, filed after the owner confirms. @req FR:reactor/tori/heal.issue
    const x = s.heal[cause]!;
    if (x.count >= RECUR && !s.drafts.some((q) => q.cause === cause)) {
      const dr: Draft = { id: `heal-${cause}`, cause, repo: CATALYST_CAUSES.has(cause) ? 'catalyst' : 'reactor', title: anonymize(`Tori keeps fixing this: ${said(cause)}`), body: anonymize(`Cause class: ${cause}. Seen ${x.count} times. What failed: ${x.failed}. Remedy that worked: ${x.remedy.join(', ') || 'none yet'}. Suggested fix: Remove the cause so the remedy is not needed.`), count: x.count, status: 'draft', at: iso(d.now()) };
      s.drafts.push(dr);
      log({ kind: 'issue', what: `Drafted a fix: ${said(cause)}`, why: `It came back ${x.count} times.`, evidence: [], result: d.values()['tori.issues.confirm'] === 'false' ? 'filing' : 'waits for your confirm' });
      if (d.values()['tori.issues.confirm'] === 'false') void fileDraft(dr.id);
    }
  };

  const fileDraft = async (id: string): Promise<boolean> => {
    const dr = s.drafts.find((q) => q.id === id);
    if (!dr || dr.status === 'filed') return false;
    const r = await d.tools['file-issue']({ repo: dr.repo, title: dr.title, body: dr.body });
    if (r.ok) { dr.status = 'filed'; log({ kind: 'issue', what: `Filed an issue: ${said(dr.cause)}`, why: `It came back ${dr.count} times.`, evidence: [], result: r.message }); }
    save();
    return r.ok;
  };

  const run = async (f: Finding, calls: Call[], t: Track, why: string) => {
    for (const c of calls) {
      // @req FR:reactor/tori/tools.never
      const fn = (TOOL_NAMES as readonly string[]).includes(c.tool) && c.tool !== 'file-issue' ? d.tools[c.tool as ToolName] : undefined;
      if (!fn) { log({ kind: 'action', what: `${c.tool} ${c.args?.key ?? ''}`.trim(), why, evidence: f.evidence, result: 'refused: not a tool of Tori', fingerprint: f.fingerprint }); continue; }
      let res: { ok: boolean; message: string };
      try { res = await fn(c.args ?? {}); } catch (e) { res = { ok: false, message: e instanceof Error ? e.message : String(e) }; }
      log({ kind: 'action', what: `${c.tool} ${c.args?.key ?? c.args?.id ?? ''}`.trim(), why: c.why ?? why, evidence: f.evidence, result: res.message, ...(f.key ? { key: f.key } : {}), fingerprint: f.fingerprint });
      if (!t.tried.includes(c.tool)) t.tried.push(c.tool);
      heal(t.cause, { remedy: [c.tool], failed: anonymize(f.evidence.join(' ')) });
    }
  };

  const noticeText = (f: Finding) => `${said(f.kind)}. Tori could not fix it. Open her chat to see what she tried.`;

  const api = {
    status() {
      const max = maxTurns();
      // What she left for the owner after the last read: a notice or a filed issue. @req FR:reactor/releases/attention.badge.one
      const unread = s.activity.filter((a) => (a.kind === 'notice' || a.kind === 'issue') && (!s.readAt || a.at > s.readAt)).length;
      const c = capped();
      return { active: d.active(), unread, fixing: fixing(), working: api.fixing(), findings: open.map((f) => ({ ...f })), budget: { max, used: usedNow(), left: Math.max(0, max - usedNow()), day: { max: maxDay(), used: usedDay() } }, turns24h: usedDay(), ...(c ? { capped: c } : {}), ...(!fixing() && s.offer !== 'declined' ? { offer: { text: `Want me to watch for stuck PRs and fix them? Uses AI, only while a sweep runs. At most ${max} checks per hour.` } } : {}), copy: `Uses AI, only while a sweep runs. At most ${max} checks per hour.`, offers: open.filter((f) => f.kind === 'auto-off').map((f) => ({ id: 'start-auto', text: f.evidence[0] ?? '' })), ...(checkedAt !== undefined ? { checkedAt: iso(checkedAt) } : {}) };
    },
    /**
     * A PR agent asks Tori for help: an FYI in her chat, and the first thing she takes up when she is allowed to fix.
     * @req FR:reactor/tori/help
     */
    help(a: { pr: string; need: string; why: string }): { ok: boolean; message: string } {
      const pr = a.pr.trim();
      const need = a.need.trim().slice(0, 200);
      const why = a.why.trim().slice(0, 300);
      if (!/^[\w.-]+\/[\w.-]+#\d+$/.test(pr) || !need) return { ok: false, message: 'Send pr as owner/repo#N and a need.' };
      const list = (s.help ??= []);
      if (list.some((h) => h.pr.toLowerCase() === pr.toLowerCase() && h.need === need)) return { ok: true, message: 'Tori has it already.' };
      list.push({ pr, need, why, at: iso(d.now()) });
      if (list.length > 20) list.splice(0, list.length - 20);
      log({ kind: 'notice', what: `Help asked on ${pr}`, why: need, evidence: why ? [why] : [], result: fixing() ? 'Tori takes it up first' : 'waits for you', key: pr });
      save();
      return { ok: true, message: fixing() ? 'Tori takes it up first.' : 'Tori noted it. Turn on Let Tori fix problems to have her act.' };
    },
    /** The help a PR no longer needs: the PR left the board. */
    helpDone(pr: string) { const before = s.help?.length ?? 0; s.help = (s.help ?? []).filter((h) => h.pr.toLowerCase() !== pr.toLowerCase()); if (s.help.length !== before) save(); },
    /** The owner read her messages. */
    read() { s.readAt = iso(d.now()); save(); },
    /** The PRs Tori works on now, for the cause line of a row. @req FR:reactor/tori/rows.cause */
    fixing(): Record<string, { state: 'fixing' | 'watching'; since: string; what: string }> {
      if (!d.active()) return {};
      const out: Record<string, { state: 'fixing' | 'watching'; since: string; what: string }> = {};
      for (const f of open) { const t = track.get(f.fingerprint); if (!f.key || !t || (fixing() && t.stage === 0)) continue; out[f.key] = { state: fixing() ? 'fixing' : 'watching', since: iso(f.since), what: t.tried.length ? `tried ${t.tried.join(', ')}` : f.evidence[0] ?? f.kind }; }
      return out;
    },
    activity: (limit = 100): Activity[] => [...s.activity].reverse().slice(0, limit),
    /** The recurring causes, ranked by how often they came back. @req FR:reactor/tori/heal.digest */
    healing: (): Heal[] => Object.values(s.heal).sort((a, b) => b.count - a.count),
    drafts: (): Draft[] => s.drafts.map((x) => ({ ...x })),
    /** The answer to the one-time offer; `on` turns the setting on, `not-now` is remembered. @req FR:reactor/tori/run.offer */
    answerOffer(a: 'on' | 'not-now') { if (a === 'on') { d.enable?.(); s.offer = 'accepted'; } else s.offer = 'declined'; save(); },
    /** Starts Auto-sweep after the owner confirmed it in her chat. @req FR:reactor/chat/tori.autosweep */
    startAuto() { d.startAuto?.(); log({ kind: 'action', what: 'Started Auto-sweep', why: 'You confirmed it.', evidence: [], result: 'started' }); save(); },
    confirmDraft: (id: string) => fileDraft(id),
    async tick(): Promise<void> {
      if (!d.active()) return;
      const now = d.now();
      checkedAt = now;
      // Help older than a day is dropped: the PR moved on.
      if (s.help?.length) s.help = s.help.filter((h) => now - Date.parse(h.at) < 24 * 60 * MIN);
      // Help that a PR agent asked for goes first. @req FR:reactor/tori/help
      const helps: Finding[] = (s.help ?? []).map((h) => ({ fingerprint: `help:${h.pr}:${h.need}`, kind: 'help' as const, severity: 'info' as const, key: h.pr, evidence: [h.need, ...(h.why ? [h.why] : [])], since: Date.parse(h.at) || now }));
      const found = [...helps, ...det.check(d.snapshot())];
      open = found;
      const fps = new Set(found.map((f) => f.fingerprint));
      for (const [fp, t] of [...track]) {
        if (fps.has(fp)) continue;
        track.delete(fp);
        log({ kind: 'closed', what: `Solved: ${said(t.cause)}`, why: 'Its cause left the snapshot.', evidence: t.evidence, result: 'closed', fingerprint: fp, ...(t.key ? { key: t.key } : {}) });
        if (t.calls.length) heal(t.cause, { outcome: 'healed' }, true);
      }
      for (const f of found) {
        if (track.has(f.fingerprint)) continue;
        track.set(f.fingerprint, { stage: 0, lastAt: 0, calls: [], tried: [], cause: f.kind, evidence: f.evidence, ...(f.key ? { key: f.key } : {}) });
        // @req FR:reactor/tori/activity.off
        log({ kind: 'finding', what: `${said(f.kind)}${f.key ? `: ${f.key}` : ''}`, why: f.evidence[0] ?? '', evidence: f.evidence, result: fixing() ? 'open' : 'not done', fingerprint: f.fingerprint, ...(f.key ? { key: f.key } : {}) });
        heal(f.kind, { failed: anonymize(f.evidence.join(' ')) });
      }
      // @req FR:reactor/tori/ask.none
      if (!fixing()) { save(); return; }
      const asking: Finding[] = [];
      for (const f of found) {
        if (f.kind === 'auto-off') continue;
        const t = track.get(f.fingerprint)!;
        const wait = 10 * MIN * 2 ** Math.max(0, t.stage - 1);
        if (t.stage === 0) { asking.push(f); continue; }
        if (t.stage >= 5 || now - t.lastAt < wait) continue;
        if (t.stage === 1) { await run(f, t.calls, t, 'The same action once more.'); t.stage = 2; t.lastAt = now; }
        else if (t.stage === 2) asking.push(f);
        else if (t.stage === 3) {
          // @req FR:reactor/tori/tools.issue
          const dr: Draft = { id: `ladder-${f.kind}`, cause: f.kind, repo: CATALYST_CAUSES.has(f.kind) ? 'catalyst' : 'reactor', title: anonymize(`Tori could not fix this: ${said(f.kind)}`), body: anonymize(`Cause class: ${f.kind}. Evidence: ${f.evidence.join(' ')} Tried: ${t.tried.join(', ') || 'nothing'}.`), count: s.heal[f.kind]?.count ?? 1, status: 'draft', at: iso(now) };
          if (!s.drafts.some((q) => q.id === dr.id)) s.drafts.push(dr);
          if (d.values()['tori.issues.confirm'] === 'false') await fileDraft(dr.id); else log({ kind: 'issue', what: `Drafted an issue: ${said(f.kind)}`, why: 'Two actions did not fix it.', evidence: f.evidence, result: 'waits for your confirm', fingerprint: f.fingerprint });
          t.stage = 4; t.lastAt = now;
        } else if (t.stage === 4) {
          d.notify({ fingerprint: f.fingerprint, text: noticeText(f), ...(f.key ? { key: f.key } : {}), ...(t.tried.length ? { tried: t.tried.join(', ') } : {}) });
          log({ kind: 'notice', what: 'Told the owner', why: 'Four steps did not fix it.', evidence: f.evidence, result: 'notified', fingerprint: f.fingerprint });
          heal(t.cause, { outcome: 'escalated' });
          t.stage = 5; t.lastAt = now;
        }
      }
      if (asking.length) {
        const cap = capped();
        if (cap) {
          if (!budgetLogged) { budgetLogged = true; log({ kind: 'budget', what: cap === 'day' ? 'Stopped for today: The daily cap is used' : 'Waiting for the hour budget', why: cap === 'day' ? `${maxDay()} AI turns a day.` : `${maxTurns()} AI turns an hour.`, evidence: [], result: 'stopped acting' }); if (cap === 'day') d.notify({ fingerprint: 'cap-day', text: `Tori used her ${maxDay()} checks for today. She stops acting until tomorrow.` }); }
        } else {
          budgetLogged = false;
          s.asks.push(now);
          s.asks = s.asks.filter((x) => now - x < 24 * 60 * MIN);
          const exclude = [...new Set(asking.flatMap((f) => track.get(f.fingerprint)!.tried))];
          let calls: Call[] = [];
          try { calls = await d.ask({ findings: asking.map((f) => ({ fingerprint: f.fingerprint, kind: f.kind, severity: f.severity, ...(f.key ? { key: f.key } : {}), evidence: f.evidence })), model: model(), exclude, excerpts: [] }); } catch (e) { log({ kind: 'action', what: 'Asked the AI', why: 'A new problem.', evidence: [], result: `failed: ${e instanceof Error ? e.message : String(e)}` }); }
          for (const f of asking) {
            const t = track.get(f.fingerprint)!;
            const mine = calls.filter((c) => !c.args?.key || c.args.key === f.key || asking.length === 1);
            t.calls = mine;
            await run(f, mine, t, 'The AI advised it.');
            t.stage = t.stage === 0 ? 1 : 3;
            t.lastAt = now;
          }
        }
      }
      save();
    },
  };
  return api;
}
export type Tori = ReturnType<typeof createTori>;
