/**
 * Agent report records: `{records: {"owner/repo#n": {state, owner?, blocker?: {text, threadUrl?}, nextAction?, headSha?}}}`.
 * A bad record drops the report, not the row.
 */
import type { PrReport } from './schema';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null);
const line = (v: unknown, n = 300): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ').slice(0, n) : undefined);
const GH = /^https:\/\/github\.com\//;

function parseRecord(v: unknown): PrReport | undefined {
  const o = obj(v);
  if (!o || typeof o.state !== 'string') return undefined;
  if (o.headSha !== undefined && (typeof o.headSha !== 'string' || !/^[0-9a-f]{7,40}$/i.test(o.headSha))) return undefined;
  const b = obj(o.blocker);
  const blocker = line(b?.text, 200);
  const nextAction = line(o.nextAction);
  const link = typeof b?.threadUrl === 'string' && GH.test(b.threadUrl) ? b.threadUrl : undefined;
  return {
    state: o.state, owner: typeof o.owner === 'string' ? o.owner : 'none',
    ...(blocker ? { blocker } : {}), ...(nextAction ? { nextAction } : {}),
    ...(o.headSha ? { headSha: (o.headSha as string).toLowerCase() } : {}), ...(link ? { link } : {}),
  };
}

/**
 * Reports by lowercase PR url.
 * @req FR:reactor/queue/mine.state.report
 */
export function parseReports(file: unknown): Map<string, PrReport> {
  const out = new Map<string, PrReport>();
  for (const [k, v] of Object.entries(obj(obj(file)?.records) ?? {})) {
    const m = /^(.+)#(\d+)$/.exec(k);
    const r = parseRecord(v);
    if (m && r) out.set(`https://github.com/${m[1]}/pull/${m[2]}`.toLowerCase(), r);
  }
  return out;
}
