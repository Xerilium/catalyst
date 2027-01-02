/**
 * The PR context: one PR comment that Reactor edits in place, with a local cache. It carries what a run learned to the next run of the PR.
 */
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { writeTextAtomic } from '../atomic';
import { dirname, join } from 'node:path';
import type { GitHubWriter } from '@xerilium/catalyst-queue/write';
import { reactorPath } from '../userdir';
import type { PrContext } from './executor';
import { isName } from './worktree';

/** The hidden marker of the context comment. @req FR:reactor/sweep-driver/context.comment */
export const CONTEXT_MARKER = '<!-- reactor-context -->';
/** The prefix of a comment Reactor writes. An older build wrote `🤖 [AI]`; both read as Reactor's. @req FR:reactor/sweep-driver/context.comment.prefix */
export const REACTOR_PREFIX = '⚛️ [Catalyst][Reactor]';
const OPEN_HEAD = `${REACTOR_PREFIX} Notes for this PR.`;
/** What only Reactor reads: hidden in the comment, so people see none of it. @req FR:reactor/sweep-driver/context.comment.data */
const DATA = /<!-- reactor-data (\{.*\}) -->/;
const CLOSED_HEAD = `${REACTOR_PREFIX} Reactor context for this PR. Closed: The PR is merged or closed.`;
// A comment an older build wrote reads as closed too, with the old prefix or the old lowercase word. @req FR:reactor/sweep-driver/context.comment.prefix
const CLOSED_HEADS = [CLOSED_HEAD, `${REACTOR_PREFIX} Reactor context for this PR. Closed: the PR is merged or closed.`, '🤖 [AI] Reactor context for this PR. Closed: The PR is merged or closed.', '🤖 [AI] Reactor context for this PR. Closed: the PR is merged or closed.'];
const isClosed = (body: string) => CLOSED_HEADS.some((h) => body.includes(h));
const SECTIONS = { decisions: 'Decisions', threads: 'Open threads', lastReport: 'Last report', followups: 'Suggested tasks', sessionId: 'Session' } as const;
/** The most items a list keeps, and the longest report kept. */
const MAX_ITEMS = 20;
const MAX_REPORT = 4000;
/** The line that ends the context comment of a cloud run. */
const RUN_LINE = /^\s*reactor-run:\S+\s*$/m;

/** The start of each line of the Suggested tasks section that Reactor writes for a suggested task. @req FR:reactor/followups/report.context */
export const FOLLOWUP_LINE = '[Suggested task ';
/** The start Reactor wrote before the rename; a line with it still counts as ours. */
const LEGACY_LINE = '[Follow-up ';
/** True for a line that Reactor wrote for a suggested task. */
export const isFollowupLine = (x: string): boolean => x.startsWith(FOLLOWUP_LINE) || x.startsWith(LEGACY_LINE);
export const EMPTY_CONTEXT: PrContext = { decisions: [], threads: [], lastReport: '', followups: [] };

/** True when the comment would tell a person something. */
const hasVisible = (c: PrContext): boolean => c.decisions.length + c.threads.length + c.followups.length > 0;
/** The verdict line of a review run is for Reactor, not for people. */
const VERDICT_LINE = /^\s*REACTOR-VERDICT:.*$/gm;

/**
 * The comment text of a context: only the sections with items; the report and the session id ride hidden.
 * @req FR:reactor/sweep-driver/context.comment
 * @req FR:reactor/sweep-driver/context.comment.empty
 */
export function renderContext(c: PrContext): string {
  const section = (title: string, items: string[]) => (items.length ? ['', `### ${title}`, ...items.map((i) => `- ${i}`)] : []);
  const data = { ...(c.lastReport.trim() ? { lastReport: c.lastReport.trim() } : {}), ...(c.sessionId ? { sessionId: c.sessionId } : {}) };
  // `<` and `>` escaped, so no text of a report ends the hidden comment.
  const json = JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
  return [
    CONTEXT_MARKER,
    c.closed ? CLOSED_HEAD : OPEN_HEAD,
    ...section(SECTIONS.decisions, c.decisions),
    ...section(SECTIONS.threads, c.threads),
    ...section(SECTIONS.followups, c.followups),
    ...(json === '{}' ? [] : ['', `<!-- reactor-data ${json} -->`]),
  ].join('\n');
}
/** What a reader of the comment sees. */
const visibleOf = (body: string): string => body.replace(/<!-- reactor-data .*? -->/g, '').replace(/\r/g, '').trim();
const dataOf = (body: string): { lastReport?: string; sessionId?: string } => {
  try { return JSON.parse(DATA.exec(body)?.[1] ?? '{}') as { lastReport?: string; sessionId?: string }; } catch { return {}; }
};

/** The sections of a markdown text, by lower-case heading. A heading is a `#` line, a bold line, or a short line that ends in `:`. */
function sectionsOf(text: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let cur: string[] | undefined;
  for (const line of text.split(/\r?\n/)) {
    const h = /^\s*(?:#{1,6}\s+(.+?)\s*#*\s*|\*\*(.+?):?\*\*:?\s*|([A-Za-z][\w -]{1,30}):\s*)$/.exec(line);
    if (h) { cur = []; out.set((h[1] ?? h[2] ?? h[3]!).replace(/:$/, '').trim().toLowerCase(), cur); continue; }
    cur?.push(line);
  }
  return out;
}
const itemsOf = (lines: string[] | undefined): string[] | undefined => {
  if (!lines) return undefined;
  const items = lines.map((l) => /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ x]\]\s+)?(.+?)\s*$/i.exec(l)?.[1]).filter((x): x is string => !!x && !/^none\.?$/i.test(x));
  return items;
};
const pick = (s: Map<string, string[]>, names: string[]): string[] | undefined => {
  for (const n of names) { const hit = s.get(n); if (hit) return hit; }
  return undefined;
};

/** The context in a comment text. An unreadable section is empty. */
export function parseContext(body: string): PrContext {
  const data = dataOf(body);
  const s = sectionsOf(body.replace(DATA, ''));
  const report = (pick(s, ['last report']) ?? []).join('\n').replace(/^\s*reactor-run:\S+\s*$/m, '').trim();
  const session = /^`?([\w-]{8,})`?$/.exec((pick(s, ['session']) ?? []).map((l) => l.trim()).find(Boolean) ?? '')?.[1];
  return {
    decisions: itemsOf(pick(s, ['decisions'])) ?? [],
    threads: itemsOf(pick(s, ['open threads'])) ?? [],
    // A comment of an older build, or of a cloud run, has the report and the session as sections.
    lastReport: data.lastReport ?? (/^none\.?$/i.test(report) ? '' : report),
    followups: itemsOf(pick(s, ['suggested tasks', 'follow-ups', 'followups', 'follow ups'])) ?? [],
    ...(data.sessionId ?? session ? { sessionId: (data.sessionId ?? session)! } : {}),
    ...(isClosed(body) ? { closed: true } : {}),
  };
}

/** The lists in the final report of an agent; a list the report does not name is undefined. @req FR:reactor/sweep-driver/run.followups */
export function readReport(report: string): { decisions?: string[]; threads?: string[]; followups?: string[] } {
  const s = sectionsOf(report);
  const decisions = itemsOf(pick(s, ['decisions', 'decisions made']));
  const threads = itemsOf(pick(s, ['open threads', 'open questions']));
  const followups = itemsOf(pick(s, ['suggested tasks', 'follow-ups', 'followups', 'follow ups', 'follow-up items', 'next steps']));
  return { ...(decisions ? { decisions } : {}), ...(threads ? { threads } : {}), ...(followups ? { followups } : {}) };
}

/**
 * The context after a run: the new decisions join the old ones, and the threads and suggested tasks the report names replace the old ones.
 * @req FR:reactor/sweep-driver/context.write
 * @req FR:reactor/sweep-driver/run.followups
 */
export function mergeReport(old: PrContext, report: string, sessionId?: string): PrContext {
  const r = readReport(report);
  const uniq = (xs: string[]) => [...new Set(xs)].slice(-MAX_ITEMS);
  const sid = sessionId ?? old.sessionId;
  return {
    decisions: uniq([...old.decisions, ...(r.decisions ?? [])]),
    threads: (r.threads ?? old.threads).slice(0, MAX_ITEMS),
    lastReport: report.replace(/^\s*reactor-run:\S+\s*$/m, '').replace(VERDICT_LINE, '').trim().slice(0, MAX_REPORT),
    // The lines Reactor wrote for its suggested tasks stay when the report names its own list. @req FR:reactor/followups/report.context
    followups: [...old.followups.filter((x) => isFollowupLine(x)), ...(r.followups ?? old.followups).filter((x) => !isFollowupLine(x))].slice(0, MAX_ITEMS),
    ...(sid ? { sessionId: sid } : {}),
  };
}

export interface ContextStore {
  /** The context of a PR: the cache, else the comment; undefined when there is none or it is closed. @req FR:reactor/sweep-driver/context.cache */
  load(key: string): Promise<PrContext | undefined>;
  /** Writes the context after a run from the final report, to the comment and the cache. Answers the new context. */
  save(key: string, out: { report: string; sessionId?: string }): Promise<PrContext>;
  /** Deletes the cache and marks the comment closed. Answers true when there was a context. @req FR:reactor/sweep-driver/context.clean */
  close(key: string): Promise<boolean>;
  /** The PRs with a cached context. @req FR:reactor/sweep-driver/context.clean */
  keys(): string[];
  /** Replaces the lines Reactor wrote in the Suggested tasks section; the lines of the agent stay. @req FR:reactor/followups/report.context */
  setFollowups?(key: string, lines: string[]): Promise<void>;
}

type CommentIo = Pick<GitHubWriter, 'findComment' | 'putComment'> & Partial<Pick<GitHubWriter, 'tidyComments'>>;

/** `owner/repo#n` as its parts, or undefined for a key that could walk out of the cache folder. */
export function partsOf(key: string): { owner: string; repo: string; n: number } | undefined {
  const m = /^([^/#]+)\/([^/#]+)#(\d+)$/.exec(key);
  return m && isName(m[1]!) && isName(m[2]!) ? { owner: m[1]!, repo: m[2]!, n: Number(m[3]) } : undefined;
}

/**
 * @req FR:reactor/sweep-driver/context.comment
 * @req FR:reactor/sweep-driver/context.write
 * @req FR:reactor/sweep-driver/context.cache
 * @req FR:reactor/sweep-driver/context.clean
 */
export function createContextStore({
  writer, mine = () => true, dir = () => reactorPath('context'),
  read = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8') : undefined), write = (f: string, text: string) => { writeTextAtomic(f, text); }, remove = (f: string) => rmSync(f, { force: true }), list = (d: string) => { try { return readdirSync(d); } catch { return []; } },
}: {
  writer: () => Promise<CommentIo>;
  /** Whether the owner authored the PR: only then does it get a comment. @req FR:reactor/sweep-driver/context.comment.mine */
  mine?: (key: string) => boolean;
  dir?: () => string;
  read?: (f: string) => string | undefined;
  write?: (f: string, text: string) => void;
  remove?: (f: string) => void;
  list?: (d: string) => string[];
}): ContextStore {
  const cacheOf = (p: { owner: string; repo: string; n: number }) => join(dir(), p.owner, p.repo, `${p.n}.md`);
  const fromComment = async (p: { owner: string; repo: string; n: number }) => (await (await writer()).findComment(`${p.owner}/${p.repo}`, p.n, CONTEXT_MARKER))?.body;
  const current = async (key: string): Promise<PrContext | undefined> => {
    const p = partsOf(key);
    if (!p) return undefined;
    let body = read(cacheOf(p));
    if (body === undefined) {
      body = await fromComment(p);
      if (body !== undefined && !isClosed(body)) { try { write(cacheOf(p), body); } catch { /* the comment stays the source */ } }
    }
    return body === undefined ? undefined : parseContext(body);
  };
  // One write of a PR at a time, so two never both add a comment. @req FR:reactor/sweep-driver/context.write.once
  const turns = new Map<string, Promise<unknown>>();
  const inTurn = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const next = (turns.get(key) ?? Promise.resolve()).then(fn, fn);
    turns.set(key, next.catch(() => undefined));
    return next;
  };
  /** Posts to the PR only for a PR of the owner, and adds a comment only when it would say something. */
  const post = async (key: string, p: { owner: string; repo: string; n: number }, c: PrContext, body: string, cloud: boolean): Promise<void> => {
    const w = await writer();
    // A PR of another author gets no new notes; extra ones from before are still hidden.
    if (!mine(key)) { await w.tidyComments?.(`${p.owner}/${p.repo}`, p.n, CONTEXT_MARKER); return; }
    if (!hasVisible(c) && !cloud && !(await w.findComment(`${p.owner}/${p.repo}`, p.n, CONTEXT_MARKER))) return;
    // A hidden report is new text after every run, and each edit made a repo bot act. A cloud run reads the hidden part, so it is always written. @req FR:reactor/sweep-driver/context.write.visible
    const held = cloud ? undefined : (await w.findComment(`${p.owner}/${p.repo}`, p.n, CONTEXT_MARKER))?.body;
    if (held !== undefined && visibleOf(held) === visibleOf(body)) { await w.tidyComments?.(`${p.owner}/${p.repo}`, p.n, CONTEXT_MARKER); return; }
    await w.putComment(`${p.owner}/${p.repo}`, p.n, CONTEXT_MARKER, body);
  };
  return {
    keys() {
      return list(dir()).flatMap((o) => list(join(dir(), o)).flatMap((r) => list(join(dir(), o, r)).flatMap((n) => (/^\d+\.md$/.test(n) ? [`${o}/${r}#${n.slice(0, -3)}`] : [])))).filter((k) => !!partsOf(k));
    },
    async load(key) {
      const c = await current(key);
      return c && !c.closed ? c : undefined;
    },
    save: (key, out) => inTurn(key, async () => {
      const p = partsOf(key);
      if (!p) throw new Error(`Not a PR key: ${key}`);
      const old = read(cacheOf(p)) ?? (await fromComment(p).catch(() => undefined));
      const next = mergeReport(old !== undefined ? parseContext(old) : EMPTY_CONTEXT, out.report, out.sessionId);
      // The run line of a cloud run stays last: the cloud executor finds its result by it. @req FR:reactor/sweep-driver/cloud.track
      const line = RUN_LINE.exec(out.report)?.[0] ?? (old !== undefined ? RUN_LINE.exec(old)?.[0] : undefined);
      const body = `${renderContext(next)}${line ? `\n\n${line.trim()}` : ''}`;
      try { write(cacheOf(p), body); } catch { /* the comment stays the source */ }
      await post(key, p, next, body, !!line);
      return next;
    }),
    setFollowups: (key, lines) => inTurn(key, async () => {
      const p = partsOf(key);
      if (!p) return;
      const old = read(cacheOf(p)) ?? (await fromComment(p).catch(() => undefined));
      const c = old !== undefined ? parseContext(old) : EMPTY_CONTEXT;
      if (c.closed) return;
      const ours = (x: string) => isFollowupLine(x);
      const next = { ...c, followups: [...c.followups.filter((x) => !ours(x)), ...lines].slice(0, MAX_ITEMS) };
      const line = old !== undefined ? RUN_LINE.exec(old)?.[0] : undefined;
      const body = `${renderContext(next)}${line ? `\n\n${line.trim()}` : ''}`;
      try { write(cacheOf(p), body); } catch { /* the comment stays the source */ }
      await post(key, p, next, body, !!line);
    }),
    async close(key) {
      const p = partsOf(key);
      if (!p) return false;
      const cached = read(cacheOf(p));
      remove(cacheOf(p));
      const w = await writer();
      const body = await w.findComment(`${p.owner}/${p.repo}`, p.n, CONTEXT_MARKER).then((c) => c?.body);
      if (body === undefined) return cached !== undefined;
      const c = parseContext(body);
      if (!c.closed) await w.putComment(`${p.owner}/${p.repo}`, p.n, CONTEXT_MARKER, renderContext({ ...c, closed: true }));
      return !c.closed || cached !== undefined;
    },
  };
}
