/**
 * The doctor: Reactor finds the cause of a failure of its own, so a person is never the first to look.
 * Step 1 knows a few signatures and fixes them by rule. Step 2 asks one read-only AI session about the rest, and applies a fix only from a fixed set.
 * @req FR:reactor/sweep-driver/doctor
 */
import { readJsonFile } from '../atomic';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { redact } from './errors';
import { writeAtomic } from '../actions';
import { checkCommand } from './guard';
import { shortRefusal, type Refusal } from './runner';
import { DOCTOR_WINDOW_MS } from '../limits';
export { DOCTOR_WINDOW_MS };

/** The tools a fix may allow: file tools and shell in the folder of a run. Never a pattern of the deny list. @req FR:reactor/sweep-driver/doctor.fix.set */
export const ALLOWABLE: readonly string[] = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash'];
/** The fixes a verdict may ask for. @req FR:reactor/sweep-driver/doctor.fix.set */
export const FIXES = ['allow', 'effort', 'retry', 'clear-cooldown', 'reread-board', 'none'] as const;
export type Fix = (typeof FIXES)[number];
export const EFFORTS_UP = ['medium', 'high', 'xhigh', 'max'] as const;

/** What the doctor changed for this install; the next runs read it. @req FR:reactor/sweep-driver/doctor.known */
export interface Runtime { allow: string[]; bypass: boolean; effort?: string }

export interface Failure {
  key: string;
  /** What failed: a refusal, a stall, a loop, a crash. */
  kind: 'refused' | 'stall' | 'loop' | 'crash' | 'prep';
  refused?: Refusal[];
  error?: string;
  /** The run log the notice opens. */
  runId?: string;
}

export interface Verdict { cause: string; evidence: string[]; fix: { kind: Fix; tool?: string; value?: string }; question?: string }

export interface DiagnoseResult {
  signature: string;
  /** `fixed`: a known or verdict fix applied. `ask`: a person must answer one question. `bound`: this signature was seen this hour. */
  action: 'fixed' | 'ask' | 'bound' | 'busy' | 'none';
  cause: string;
  question?: string;
  /** The bug report of an unknown or repeating failure. @req FR:reactor/sweep-driver/doctor.report */
  report?: string;
  /** The fix that was applied, for the History entry and the next step. */
  applied?: { kind: Fix; text: string };
}

export interface DoctorDeps {
  file?: string;
  now: () => number;
  log: (event: string, fields: Record<string, unknown>) => void;
  /** One History entry for each action of the doctor. @req FR:reactor/sweep-driver/doctor.history */
  record: (text: string, key: string, ok: boolean) => void;
  /** Starts the read-only session and answers its final report. */
  ask?: (prompt: string, signal?: AbortSignal) => Promise<string | undefined>;
  /** Fixes that change the driver: a retry, a cooldown, a board read. */
  apply?: { retry?: (key: string) => void; clear?: (key: string) => void; reread?: () => void };
}

export interface Doctor {
  runtime(): Runtime;
  diagnose(f: Failure, signal?: AbortSignal): Promise<DiagnoseResult>;
}

/** The signature of a failure: its kind, and for a refusal the tool and the class of its path. */
export function signatureOf(f: Failure): string {
  if (f.kind !== 'refused') return `${f.kind}:${(f.error ?? '').replace(/\d+/g, '#').slice(0, 60)}`;
  const r = f.refused?.[0];
  if (!r) return 'refused:unknown';
  const t = r.target ?? '';
  const where = /(^|\/)\.claude\//.test(t) ? '.claude' : /(^|\/)\.xe\//.test(t) ? '.xe' : r.command ? 'command' : 'path';
  return `refused:${r.tool}:${where}${r.guard ? ':guard' : ''}`;
}

/** Parses the verdict line of the doctor session. */
export function parseVerdict(text: string | undefined): Verdict | undefined {
  const m = /REACTOR-VERDICT-JSON:\s*(\{.*\})\s*$/m.exec(text ?? '');
  if (!m) return undefined;
  try {
    const v = JSON.parse(m[1]!) as Partial<Verdict>;
    if (typeof v.cause !== 'string' || !v.fix || typeof v.fix.kind !== 'string') return undefined;
    return { cause: v.cause, evidence: Array.isArray(v.evidence) ? v.evidence.map(String).slice(0, 5) : [], fix: v.fix as Verdict['fix'], ...(typeof v.question === 'string' ? { question: v.question } : {}) };
  } catch { return undefined; }
}

export const doctorPrompt = (f: Failure, dir: string): string => [
  'You are the Reactor doctor. Find why this run of Reactor failed. You may only read: The logs, runs.json, the run transcript, and the config in this folder. Change nothing.',
  `Failure: ${f.kind} on ${f.key}. ${f.error ?? ''}`,
  ...(f.refused?.length ? [`Blocked steps: ${f.refused.slice(0, 3).map(shortRefusal).join('; ')}`] : []),
  `Look in ${dir}: logs/reactor.log, runs.json, and the transcript of run ${f.runId ?? 'unknown'}.`,
  'End your answer with one line: REACTOR-VERDICT-JSON: {"cause":"one plain sentence","evidence":["log line"],"fix":{"kind":"allow|effort|retry|clear-cooldown|reread-board|none","tool":"Edit|Write|MultiEdit|NotebookEdit|Bash","value":"medium|high|xhigh|max"},"question":"one precise question, only when fix.kind is none"}',
].join('\n');

const scrub = (t: string): string => (redact(t) ?? '').replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>').replace(/([\\/](?:Users|home)[\\/])[^\\/\s"']+/g, '$1<user>');

/** A short bug report the owner may copy; it stays on this machine. @req FR:reactor/sweep-driver/doctor.report */
export function bugReport(f: Failure, cause: string, evidence: string[], fix: string): string {
  return scrub([
    'Reactor bug report',
    `Failure: ${f.kind} on ${f.key}`,
    `Cause: ${cause}`,
    ...(f.error && f.error !== cause ? [`Error: ${f.error}`] : []),
    ...(evidence.length ? ['Evidence:', ...evidence.map((e) => `- ${e}`)] : []),
    `Suggested fix: ${fix}`,
  ].join('\n')).slice(0, 4000);
}

export function createDoctor(d: DoctorDeps): Doctor {
  const state: Runtime & { seen: Record<string, number>; fixed: Record<string, number> } = { allow: [], bypass: false, seen: {}, fixed: {} };
  if (d.file) {
    try {
      const x = readJsonFile(d.file) as Partial<typeof state>;
      state.allow = Array.isArray(x.allow) ? x.allow.filter((t) => ALLOWABLE.includes(t)) : [];
      // The doctor never turns the bypass on by itself. @req FR:reactor/sweep-driver/doctor.nobypass
      state.bypass = false;
      if (typeof x.effort === 'string' && (EFFORTS_UP as readonly string[]).includes(x.effort)) state.effort = x.effort;
      state.seen = x.seen ?? {};
      state.fixed = x.fixed ?? {};
    } catch { /* no file yet */ }
  }
  const save = () => { if (d.file) { try { writeAtomic(d.file, { v: 1, ...state }); } catch (e) { d.log('driver.failure', { error: e instanceof Error ? e.message : String(e) }); } } };
  let busy = false;

  const writeReport = (f: Failure, sig: string, cause: string, evidence: string[], fix: string): string => {
    const text = bugReport(f, cause, evidence, fix);
    if (d.file) {
      try {
        const dir = join(dirname(d.file), 'reports');
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        writeFileSync(join(dir, `${sig.replace(/[^\w.-]+/g, '_').slice(0, 80)}.md`), text, { mode: 0o600 });
      } catch (e) { d.log('driver.failure', { error: e instanceof Error ? e.message : String(e) }); }
    }
    return text;
  };

  /** Step 1: a refusal of a tool in the folder of a run is a known class. @req FR:reactor/sweep-driver/doctor.known */
  const known = (f: Failure, sig: string): DiagnoseResult | undefined => {
    if (f.kind !== 'refused' || !f.refused?.length) return undefined;
    // A step the deny list forbids is never allowed, and no fix exists. @req FR:reactor/sweep-driver/doctor.never
    const forbidden = f.refused.find((r) => r.guard || (r.command && checkCommand(r.command, () => undefined)));
    if (forbidden) return { signature: sig, action: 'none', cause: `The AI session kept trying a step Reactor never allows (${shortRefusal(forbidden)}).` };
    const tools = [...new Set(f.refused.map((r) => r.tool))];
    if (!tools.every((t) => ALLOWABLE.includes(t))) return undefined;
    for (const t of tools) if (!state.allow.includes(t)) state.allow.push(t);
    state.fixed[sig] = d.now();
    save();
    const text = `allowed \`${tools.join(', ')}\` in the folder of a run after ${f.refused.length} ${f.refused.length === 1 ? 'refusal' : 'refusals'}`;
    return { signature: sig, action: 'fixed', cause: `A tool was refused in the folder of a run (${shortRefusal(f.refused[0]!)}).`, applied: { kind: 'allow', text } };
  };

  /** A verdict fix is applied only when it is in the fixed set, and never changes the deny list. @req FR:reactor/sweep-driver/doctor.fix.set */
  const applyVerdict = (f: Failure, sig: string, v: Verdict): DiagnoseResult => {
    const k = v.fix.kind;
    if (!(FIXES as readonly string[]).includes(k)) return { signature: sig, action: 'ask', cause: v.cause, question: 'The failure check wants a change Reactor does not allow. What should happen?' };
    if (k === 'allow') {
      if (!v.fix.tool || !ALLOWABLE.includes(v.fix.tool)) return { signature: sig, action: 'ask', cause: v.cause, question: 'The failure check wants a tool that Reactor never allows. What should the AI session do instead?' };
      if (!state.allow.includes(v.fix.tool)) state.allow.push(v.fix.tool);
      state.fixed[sig] = d.now();
      save();
      return { signature: sig, action: 'fixed', cause: v.cause, applied: { kind: 'allow', text: `allowed \`${v.fix.tool}\` in the folder of a run` } };
    }
    if (k === 'effort') {
      if (!v.fix.value || !(EFFORTS_UP as readonly string[]).includes(v.fix.value)) return { signature: sig, action: 'ask', cause: v.cause, question: 'The failure check wants an effort level Reactor does not know. Which level should it use?' };
      state.effort = v.fix.value;
      state.fixed[sig] = d.now();
      save();
      return { signature: sig, action: 'fixed', cause: v.cause, applied: { kind: 'effort', text: `raised the effort to ${v.fix.value}` } };
    }
    if (k === 'retry') { d.apply?.retry?.(f.key); return { signature: sig, action: 'fixed', cause: v.cause, applied: { kind: 'retry', text: 'queued the work again' } }; }
    if (k === 'clear-cooldown') { d.apply?.clear?.(f.key); return { signature: sig, action: 'fixed', cause: v.cause, applied: { kind: 'clear-cooldown', text: 'cleared the wait of the work' } }; }
    if (k === 'reread-board') { d.apply?.reread?.(); return { signature: sig, action: 'fixed', cause: v.cause, applied: { kind: 'reread-board', text: 'read the board again' } }; }
    return { signature: sig, action: 'ask', cause: v.cause, question: v.question ?? 'What should Reactor do next?' };
  };

  return {
    runtime: () => ({ allow: [...state.allow], bypass: state.bypass, ...(state.effort ? { effort: state.effort } : {}) }),
    async diagnose(f, signal) {
      const sig = signatureOf(f);
      const at = d.now();
      // A fix that was applied and the same signature again: the fix did not help, so a person is told. @req FR:reactor/sweep-driver/doctor.escalate
      const prior = state.fixed[sig];
      if (prior !== undefined && at - prior < DOCTOR_WINDOW_MS && f.kind !== 'refused') {
        d.log('driver.doctor', { signature: sig, action: 'escalate', result: 'the fix did not help', key: f.key });
        const cause = f.error ?? 'The work failed again after the fix.';
        return { signature: sig, action: 'ask', cause, report: writeReport(f, sig, cause, ['The same failure came back after a fix.'], 'A change in Reactor or in the repo.') };
      }
      const hit = known(f, sig);
      if (hit) {
        d.log('driver.doctor', { signature: sig, action: hit.applied?.text ?? 'ask', result: hit.action, key: f.key, step: 1 });
        d.record(hit.applied ? `Failure check: ${hit.applied.text}` : `Failure check: ${hit.cause}`, f.key, hit.action === 'fixed');
        return hit;
      }
      // Step 2: one session for each signature in an hour, one at a time. @req FR:reactor/sweep-driver/doctor.bound
      const last = state.seen[sig];
      if (last !== undefined && at - last < DOCTOR_WINDOW_MS) {
        d.log('driver.doctor', { signature: sig, action: 'bound', result: 'seen this hour', key: f.key });
        return { signature: sig, action: 'bound', cause: f.error ?? 'The work failed.' };
      }
      if (busy || !d.ask) return { signature: sig, action: busy ? 'busy' : 'ask', cause: f.error ?? 'The work failed.', ...(busy ? {} : { question: 'Reactor cannot find the cause by itself. What should it do?' }) };
      busy = true;
      state.seen[sig] = at;
      save();
      try {
        const report = await d.ask(doctorPrompt(f, d.file ? d.file.replace(/[\\/][^\\/]*$/, '') : ''), signal);
        const v = parseVerdict(report);
        if (!v) { d.log('driver.doctor', { signature: sig, action: 'ask', result: 'no verdict', key: f.key, step: 2 }); const cause = f.error ?? 'The work failed.'; return { signature: sig, action: 'ask', cause, report: writeReport(f, sig, cause, [], 'Unknown. The failure check found no cause.') }; }
        const out = applyVerdict(f, sig, v);
        d.log('driver.doctor', { signature: sig, action: out.applied?.text ?? 'ask', result: out.action, key: f.key, step: 2, evidence: v.evidence });
        d.record(out.applied ? `Failure check: ${out.applied.text}` : `Failure check: ${out.cause}`, f.key, out.action === 'fixed');
        const fix = out.applied?.text ?? v.question ?? `${v.fix.kind}${v.fix.tool ? ` ${v.fix.tool}` : ''}`;
        const full = { ...out, report: writeReport(f, sig, v.cause, v.evidence, fix) };
        return out.action === 'ask' && v.question ? { ...full, question: v.question } : full;
      } finally { busy = false; }
    },
  };
}
