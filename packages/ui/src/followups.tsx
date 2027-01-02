/**
 * Follow-ups on the board: the details field of a PR, the Start and Dismiss buttons, and the Start follow-up option of the Comment box.
 * @req FR:reactor/followups/list
 * @req FR:reactor/followups/own
 */
import { Fail, useNotify, type NoticeInput } from './notify';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FOLLOWUP_KINDS, type Followup, type FollowupKind, type FollowupState } from '@xerilium/catalyst-queue/followups';
import { Button, Checkbox, Link, Select, Textarea } from './genesis';
import type { QueueHost } from './host';
import { linkOpen, type Open } from './links';
import { S, t } from './strings';
import './followups.css';
import { errorText } from './errorText';
import { Disclosure } from './disclosure';

/** The result of an owner follow-up from the Comment box. */
export type StartResult = { ok: true } | { ok: false; message: string; match?: Followup };

/** What the page reads and does about follow-ups. */
export interface FollowupsApi {
  items: Followup[];
  /** True once the list was read. */
  loaded?: boolean;
  /** The follow-ups a PR found or started. */
  forPr(key: string): Followup[];
  /** Starts, dismisses, or edits one; answers the plain cause when it fails. */
  act(id: string, act: 'start' | 'dismiss' | 'edit', body?: { brief?: string }): Promise<string | undefined>;
  /** The Comment box option: the host offers it only with these two. */
  own?: { options(key: string): Promise<{ repos: string[]; catalyst?: string }>; start(i: { key: string; repo: string; kind: string; text: string; anyway?: boolean }): Promise<StartResult> };
  refresh(): void;
}
export const FollowupsContext = createContext<FollowupsApi | undefined>(undefined);

/** How often the list is read again while the page is open. */
const POLL_MS = 5000;
const why = (e: unknown): string => errorText(e);

/** The follow-ups of the host, read on a change of the runs and on a short poll; undefined when the host has none. */
export function useFollowups(host: QueueHost): FollowupsApi | undefined {
  const [items, setItems] = useState<Followup[]>([]);
  const [loaded, setLoaded] = useState(false);
  const has = !!host.followups;
  const notify = useNotify();
  /** The tasks the owner started, with the state each notice last showed. */
  const watched = useRef(new Map<string, string>());
  const refresh = useCallback(() => { void host.followups?.().then((x) => { setItems(x); setLoaded(true); }, () => undefined); }, [host]);
  useEffect(() => {
    if (!has) return;
    refresh();
    const off = host.onRuns?.(refresh);
    const id = setInterval(refresh, POLL_MS);
    return () => { off?.(); clearInterval(id); };
  }, [has, host, refresh]);
  // The notice of a started task follows its state until it ends. @req FR:reactor/followups/start.notify
  useEffect(() => {
    for (const [id, shown] of [...watched.current]) {
      const f = items.find((x) => x.id === id);
      if (!f || f.state === shown || f.state === 'waiting') continue;
      watched.current.set(id, f.state);
      notify?.(taskNotice(f, host.open));
      if (f.state !== 'queued' && f.state !== 'running') watched.current.delete(id);
    }
  }, [items, notify, host]);
  return useMemo<FollowupsApi | undefined>(() => (!has ? undefined : {
    items, loaded, refresh,
    forPr: (key) => items.filter((f) => f.sources.some((s) => s.pr.toLowerCase() === key.toLowerCase())),
    act: async (id, act, body) => {
      const f = act === 'start' ? items.find((x) => x.id === id) : undefined;
      // The click shows at once, before the host answers. @req FR:reactor/followups/start.notify
      if (f) { watched.current.set(id, 'starting'); notify?.({ key: `followup:${id}`, kind: 'info', state: 'working', text: t('fuNotice', { title: shortTitle(f.title), state: S.fuStarting }) }); }
      try { await host.followupAct?.(id, act, body); refresh(); return undefined; } catch (e) {
        if (f) { watched.current.delete(id); notify?.({ key: `followup:${id}`, kind: 'error', text: t('fuNotice', { title: shortTitle(f.title), state: why(e) }) }); }
        refresh(); return why(e);
      }
    },
    ...(host.followupOptions && host.startFollowup ? { own: {
      options: (key: string) => host.followupOptions!(key),
      start: async (i: { key: string; repo: string; kind: string; text: string; anyway?: boolean }) => { try { const r = await host.startFollowup!(i); refresh(); return r; } catch (e) { return { ok: false as const, message: why(e) }; } },
    } } : {}),
  }), [has, items, loaded, host, refresh, notify]);
}

/** One short line for a title. @req FR:reactor/followups/list.details.brief */
const shortTitle = (s: string): string => (s.length > 80 ? `${s.slice(0, 79).trimEnd()}…` : s);
const taskNotice = (f: Followup, open: QueueHost['open']): NoticeInput => {
  const url = f.url && /^https:\/\//.test(f.url) ? f.url : undefined;
  const end = f.state === 'failed' || f.state === 'not-allowed' || f.state === 'already-open';
  const state = `${stateText(f.state)}${end && f.reason && f.reason !== f.url ? `. ${f.reason}` : ''}`;
  return {
    key: `followup:${f.id}`, text: t('fuNotice', { title: shortTitle(f.title), state }),
    kind: f.state === 'failed' || f.state === 'not-allowed' ? 'error' : f.state === 'done' ? 'done' : 'info',
    ...(f.state === 'queued' ? { state: 'held' as const } : f.state === 'running' ? { state: 'working' as const } : {}),
    ...(url ? { action: { label: S.fuOpenResult, run: () => open(url) } } : {}),
  };
};
const STATE_KEY: Record<FollowupState, Parameters<typeof t>[0]> = { waiting: 'fuStateWaiting', 'not-allowed': 'fuStateNotAllowed', 'already-open': 'fuStateAlreadyOpen', queued: 'fuStateQueued', running: 'fuStateRunning', done: 'fuStateDone', failed: 'fuStateFailed', dismissed: 'fuStateDismissed' };
const KIND_KEY: Record<FollowupKind, Parameters<typeof t>[0]> = { pr: 'fuKindPr', issue: 'fuKindIssue', 'catalyst-fix': 'fuKindCatalystFix' };
/** The state as text, so no state shows by color alone. @req FR:reactor/followups/list.a11y */
export const stateText = (s: FollowupState): string => t(STATE_KEY[s]);
export const kindText = (k: FollowupKind): string => t(KIND_KEY[k]);
/** Who found it: a session report, or the owner. @req FR:reactor/followups/own.source */
export const sourceText = (f: Followup): string => [...new Set(f.sources.map((s) => s.origin))].map((o) => (o === 'owner' ? S.fuSourceOwner : S.fuSourceReport)).join(', ');
/** The PR of a key as a link target. */
export const prUrl = (key: string): string => { const [repo = '', n = ''] = key.split('#'); return `https://github.com/${repo}/pull/${n}`; };

/** The reason shown with a state: the cause of Failed and Not allowed, and the link of Already open and Done. */
function Why({ f, open }: { f: Followup; open: Open }) {
  const link = f.url && /^https:\/\//.test(f.url) ? f.url : undefined;
  return (
    <>
      {link && <span className="rx-fu-why"><Link href={link} {...linkOpen(link, open)}>{link.replace('https://github.com/', '')}</Link></span>}
      {f.reason && f.reason !== f.url && (f.state === 'failed' || f.state === 'not-allowed' || f.state === 'queued') && <span className="rx-fu-why">{f.reason}</span>}
    </>
  );
}

/**
 * One follow-up: repo, kind, title, state, and brief, with Start and Dismiss while it waits, and Try again after it failed.
 * @req FR:reactor/followups/list.details
 * @req FR:reactor/followups/list.start
 * @req FR:reactor/followups/list.dismiss
 * @req FR:reactor/followups/list.edit
 * @req FR:reactor/followups/start.fail
 * @req FR:reactor/followups/start.link
 */
export function FollowupLine({ f, api, open, from }: { f: Followup; api: FollowupsApi; open: Open; /** The source PR link, for the board group. */ from?: ReactNode }) {
  const [editing, setEditing] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const run = async (a: 'start' | 'dismiss' | 'edit', brief?: string) => {
    setBusy(true);
    const e = await api.act(f.id, a, brief === undefined ? undefined : { brief });
    setBusy(false);
    setError(e);
    if (!e && a === 'edit') setEditing(undefined);
  };
  const waits = f.state === 'waiting';
  return (
    <li className="rx-fu" data-state={f.state}>
      <div className="rx-fu-head">
        <span className="rx-fu-title">{shortTitle(f.title)}</span>
        <span className="rx-fu-st">{stateText(f.state)}</span>
        <span className="rx-fu-meta">{f.repo} · {kindText(f.kind)} · {sourceText(f)}</span>
        {from}
      </div>
      <Why f={f} open={open} />
      {/* @req FR:reactor/followups/list.details.brief */}
      {f.brief && editing === undefined && <Disclosure label={S.notifyDetails} className="rx-fu-more"><span className="rx-fu-brief">{f.brief}</span></Disclosure>}
      {editing !== undefined && (
        <div className="rx-fu-edit">
          <Textarea aria-label={S.fuBriefLabel} rows={4} resize="vertical" value={editing} onChange={(_, d) => setEditing(d.value)} />
          <div className="rx-fu-acts"><Button size="small" appearance="primary" disabled={busy} onClick={() => void run('edit', editing)}>{S.fuSaveBrief}</Button><Button size="small" onClick={() => setEditing(undefined)}>{S.fuCancel}</Button></div>
        </div>
      )}
      <Fail id={`followup:${f.id}`} text={error} />
      {editing === undefined && (waits || f.state === 'failed' || f.state === 'not-allowed' || f.state === 'already-open') && (
        <div className="rx-fu-acts">
          {(waits || f.state === 'failed') && <Button size="small" appearance="primary" disabled={busy} onClick={() => void run('start')}>{f.state === 'failed' ? S.fuTryAgain : S.fuStart}</Button>}
          {waits && <Button size="small" disabled={busy} onClick={() => setEditing(f.brief)}>{S.fuEdit}</Button>}
          <Button size="small" appearance="subtle" disabled={busy} onClick={() => void run('dismiss')}>{S.fuDismiss}</Button>
        </div>
      )}
    </li>
  );
}

/** The `Follow-ups` field of the details of a PR. @req FR:reactor/followups/list.details */
export function FollowupsField({ items, open }: { items: Followup[]; open: Open }) {
  const api = useContext(FollowupsContext);
  if (!api || !items.length) return null;
  return <ul className="rx-fus">{items.map((f) => <FollowupLine key={f.id} f={f} api={api} open={open} />)}</ul>;
}

/**
 * The Start follow-up option of the Comment box: a repo picker and a kind picker, with the comment as the brief and no approval click.
 * @req FR:reactor/followups/own.option
 * @req FR:reactor/followups/own.option.repos
 * @req FR:reactor/followups/own.option.kind
 * @req FR:reactor/followups/own.option.empty
 * @req FR:reactor/followups/own.dedupe
 * @req FR:reactor/followups/own.post.fail
 */
export function StartFollowup({ pr, text, onStarted }: { pr: string; text: string; onStarted: () => void }) {
  const api = useContext(FollowupsContext);
  const [on, setOn] = useState(false);
  const [opts, setOpts] = useState<{ repos: string[]; catalyst?: string }>();
  const [repo, setRepo] = useState('');
  const [kind, setKind] = useState<FollowupKind>('pr');
  const [error, setError] = useState<string | undefined>();
  const [match, setMatch] = useState<Followup | undefined>();
  const [busy, setBusy] = useState(false);
  const own = api?.own;
  useEffect(() => { if (on && own && !opts) void own.options(pr).then(setOpts, (e: unknown) => setError(why(e))); }, [on, own, opts, pr]);
  if (!own) return null;
  const isCatalyst = !!opts?.catalyst && repo.toLowerCase() === opts.catalyst.toLowerCase();
  // catalyst-fix is for the Catalyst repo only; `pr` comes first.
  const kinds = FOLLOWUP_KINDS.filter((k) => k !== 'catalyst-fix' || isCatalyst);
  const hold = !text.trim() ? S.fuHoldEmpty : !repo ? S.fuHoldRepo : undefined;
  const go = async (anyway = false) => {
    setBusy(true); setError(undefined);
    const r = await own.start({ key: pr, repo, kind, text, ...(anyway ? { anyway: true } : {}) });
    setBusy(false);
    if (r.ok) { setMatch(undefined); onStarted(); return; }
    if (r.match) setMatch(r.match); else { setMatch(undefined); setError(r.message); }
  };
  return (
    <div className="rx-fuo">
      <Checkbox label={S.fuOption} checked={on} onChange={(_, d) => setOn(!!d.checked)} title={S.fuOptionHint} />
      {on && (
        <>
          <div className="rx-fuo-pick">
            <Select aria-label={S.fuRepo} value={repo} onChange={(_, d) => { setRepo(d.value); if (kind === 'catalyst-fix' && d.value.toLowerCase() !== opts?.catalyst?.toLowerCase()) setKind('pr'); setMatch(undefined); }}>
              <option value="">{S.fuRepo}</option>
              {(opts?.repos ?? []).map((r) => <option key={r} value={r}>{r}</option>)}
            </Select>
            <Select aria-label={S.fuKind} value={kind} onChange={(_, d) => setKind(d.value as FollowupKind)}>
              {kinds.map((k) => <option key={k} value={k}>{k}</option>)}
            </Select>
            <Button size="small" appearance="primary" disabled={!!hold || busy} onClick={() => void go()}>{S.fuOption}</Button>
          </div>
          {hold && <span className="rx-fuo-note">{hold}</span>}
          {match && (
            <div className="rx-fuo-note" role="alert">
              {t('fuMatch', { title: match.title, state: stateText(match.state) })}
              <div className="rx-fu-acts"><Button size="small" disabled={busy} onClick={() => void go(true)}>{S.fuStartAnyway}</Button><Button size="small" appearance="subtle" onClick={() => setMatch(undefined)}>{S.fuCancel}</Button></div>
            </div>
          )}
          <Fail id="followup-own" text={error} />
        </>
      )}
    </div>
  );
}
