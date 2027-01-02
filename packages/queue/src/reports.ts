/**
 * Agent report records: `{records: {"owner/repo#n": {state, owner?, blocker?: {text, threadUrl?}, nextAction?, headSha?}}}`.
 * A bad record drops the report, not the row.
 */
import type { PrReport } from './schema';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null);
const line = (v: unknown, n = 300): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ').slice(0, n) : undefined);
const GH = /^https:\/\/github\.com\//;

const KEY = /^[^/\s#]+\/[^/\s#]+#\d+$/;
const firstWords = (t: string, n: number) => t.trim().split(/\s+/).slice(0, n).join(' ');

/**
 * Ask tags: `{"owner/repo#n": "tag"}`, each cut to three words, keyed in lowercase.
 * @req FR:reactor/queue/rows.tag.file
 */
export function parseTags(file: unknown): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(obj(file) ?? {})) if (KEY.test(k) && typeof v === 'string' && v.trim()) out.set(k.toLowerCase(), firstWords(v, 3));
  return out;
}

function parseRecord(v: unknown): PrReport | undefined {
  const o = obj(v);
  if (!o || typeof o.state !== 'string') return undefined;
  if (o.headSha !== undefined && (typeof o.headSha !== 'string' || !/^[0-9a-f]{7,40}$/i.test(o.headSha))) return undefined;
  const b = obj(o.blocker);
  const blocker = line(b?.text, 200);
  const nextAction = line(o.nextAction);
  const link = typeof b?.threadUrl === 'string' && GH.test(b.threadUrl) ? b.threadUrl : undefined;
  const strs = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.map((x) => line(x, 200)).filter((x): x is string => !!x) : undefined);
  const text = (k: string, n = 300) => { const v = line(o[k], n); return v ? { [k]: v } : {}; };
  // A step stays whole, with its sub-bullet lines, up to 1200 characters. @req FR:reactor/queue/groups.live.steps
  const stepList = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.flatMap((x) => (typeof x === 'string' && x.trim() ? [x.trim().split(/\r?\n/).map((l) => l.replace(/[ \t]+/g, ' ').trimEnd()).filter(Boolean).join('\n').slice(0, 1200)] : [])) : undefined);
  const lists = (k: string) => { const v = k === 'steps' ? stepList(o[k]) : strs(o[k]); return v?.length ? { [k]: v } : {}; };
  const srv = typeof o.server === 'string' && GH.test(o.server) || typeof o.server === 'string' && /^https?:\/\//.test(o.server) ? { server: o.server } : {};
  const sessions = Array.isArray(o.sessions)
    ? o.sessions.flatMap((x): { url: string; title?: string; archived?: boolean }[] => { const e = obj(x); const title = line(e?.title, 120); return typeof e?.url === 'string' && /^https:\/\//.test(e.url) ? [{ url: e.url, ...(title ? { title } : {}), ...(e.archived === true ? { archived: true } : {}) }] : []; })
    : [];
  return {
    ...(sessions.length ? { sessions } : {}),
    ...text('verdict', 40), ...text('why'), ...text('context'), ...text('problem'), ...text('proposal'), ...text('ask'), ...text('eta', 40), ...text('holder', 60), ...(typeof o.group === 'number' ? { group: String(o.group) } : text('group', 30)), ...text('tag', 60),
    ...lists('items'), ...lists('steps'), ...srv, ...(o.answered === true ? { answered: true } : {}),
    state: o.state, owner: typeof o.owner === 'string' ? o.owner : 'none',
    ...(blocker ? { blocker } : {}), ...(nextAction ? { nextAction } : {}),
    ...(o.headSha ? { headSha: (o.headSha as string).toLowerCase() } : {}), ...(link ? { link } : {}),
  };
}

/**
 * Reports by lowercase PR url.
 * @req FR:reactor/queue/mine.state.report
 * @req FR:reactor/queue/rows.agent.source
 * @req FR:reactor/queue/overlay.input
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
