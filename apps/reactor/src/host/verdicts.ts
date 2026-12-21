/**
 * The verdict of an AI review run. Reactor asks for it as one machine-readable line, reads it from the report of the run, and keeps it with the head it reviewed.
 * The board maps it to a subgroup of Needs review or Waiting on others.
 * @req FR:reactor/sweep-driver/review.verdict.parse
 * @req FR:reactor/sweep-driver/review.verdict.store
 */
import { existsSync, readFileSync } from 'node:fs';
import type { PrReport } from '@xerilium/catalyst-queue/schema';
import { writeAtomic } from './actions';
import { reactorPath } from './userdir';

/** The prefix of the line, and the fixed set of the verdicts. */
export const VERDICT_PREFIX = 'REACTOR-VERDICT:';
export const VERDICTS = ['approve', 'request-changes', 'wait', 'escalate', 'publish'] as const;
export type Verdict = (typeof VERDICTS)[number];

/** The words of the prompt that ask for the line. @req FR:reactor/sweep-driver/review.verdict.prompt */
export const verdictInstruction = (): string =>
  `End your report with one final line that holds your verdict, exactly as \`${VERDICT_PREFIX} <${VERDICTS.join(' | ')}>\`. Use publish only when you saved a draft review and did not submit it. Write no other text on that line.`;

const ALIAS: Record<string, Verdict> = { changes: 'request-changes', 'request changes': 'request-changes', request_changes: 'request-changes', 'requested-changes': 'request-changes', approved: 'approve', waiting: 'wait' };

/** The last verdict line of a report: a verdict of the set, `unknown` with the text that was written, or nothing when the report has no line. */
export function parseVerdict(text: string | undefined): { verdict: Verdict } | { verdict: 'unknown'; raw: string } | undefined {
  if (!text) return undefined;
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.toUpperCase().startsWith(VERDICT_PREFIX));
  const last = lines.at(-1);
  if (!last) return undefined;
  const raw = last.slice(VERDICT_PREFIX.length).trim().replace(/[`*]/g, '').trim();
  const word = raw.toLowerCase();
  const v = (VERDICTS as readonly string[]).includes(word) ? (word as Verdict) : ALIAS[word];
  return v ? { verdict: v } : { verdict: 'unknown', raw: raw.slice(0, 120) };
}

interface Stored { verdict: Verdict | 'unknown'; raw?: string; headSha: string; at: string }

export interface Verdicts {
  /** Reads the verdict of a review report and keeps it for the head it reviewed; answers the verdict kept, or nothing. */
  record(key: string, report: string | undefined, headSha: string | undefined): Verdict | 'unknown' | undefined;
  /** The verdicts as reports the board reads. */
  reports(): Map<string, PrReport>;
}

const lc = (k: string) => k.toLowerCase();
/** The board's word for each verdict. `publish` is no verdict for the board: the saved draft review decides. */
const BOARD: Record<Verdict | 'unknown', string> = { approve: 'approve', 'request-changes': 'changes', wait: 'wait', escalate: 'escalate', publish: 'unknown', unknown: 'unknown' };

export function createVerdicts({ file, now = () => new Date() }: { file?: string; now?: () => Date } = {}): Verdicts {
  const items = new Map<string, Stored>();
  if (file && existsSync(file)) {
    try {
      const x = JSON.parse(readFileSync(file, 'utf8')) as { verdicts?: Record<string, Stored> };
      for (const [k, v] of Object.entries(x.verdicts ?? {})) if (v && typeof v.headSha === 'string' && typeof v.verdict === 'string') items.set(lc(k), v);
    } catch { /* no file yet */ }
  }
  const save = () => { if (file) { try { writeAtomic(file, { v: 1, verdicts: Object.fromEntries(items) }); } catch { /* the next change saves again */ } } };
  return {
    record(key, report, headSha) {
      const p = parseVerdict(report);
      if (!p || !headSha) return undefined;
      items.set(lc(key), { verdict: p.verdict, ...('raw' in p ? { raw: p.raw } : {}), headSha: headSha.toLowerCase(), at: now().toISOString() });
      while (items.size > 500) items.delete(items.keys().next().value!);
      save();
      return p.verdict;
    },
    reports() {
      const out = new Map<string, PrReport>();
      for (const [k, v] of items) {
        const url = `https://github.com/${k.slice(0, k.indexOf('#'))}/pull/${k.slice(k.indexOf('#') + 1)}`;
        const ask = v.verdict === 'escalate' ? 'The AI review needs your decision.' : v.verdict === 'unknown' || v.verdict === 'publish' ? `The AI review gave no clear verdict${v.raw ? ` (${v.raw})` : ''}.` : undefined;
        out.set(url, { owner: 'none', state: 'reviewed', verdict: BOARD[v.verdict], headSha: v.headSha, ...(ask ? { ask } : {}) });
      }
      return out;
    },
  };
}

const shared = new Map<string, Verdicts>();
/** The one store of a host process, so the board read and the driver see the same verdicts. */
export function verdictStore(env: NodeJS.ProcessEnv = process.env): Verdicts {
  const file = env.REACTOR_VERDICTS_FILE || reactorPath('verdicts.json');
  let s = shared.get(file);
  if (!s) { s = createVerdicts({ file }); shared.set(file, s); }
  return s;
}
