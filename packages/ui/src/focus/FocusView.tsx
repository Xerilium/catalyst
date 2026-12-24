/**
 * Focus: the PRs that wait on the owner, one card at a time, in an explained order.
 * @req FR:reactor/focus/enter.@page
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ActionKind, FocusSaved, FocusScope, QueueRow } from '@xerilium/catalyst-queue/schema';
import { focusKey, focusQueue, waitsOnOwner, type FocusCommand, type FocusMode, type FocusSnapshot } from '@xerilium/catalyst-queue/focus';
import { Button, ChevronDown16Regular, ChevronRight16Regular, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, MoreHorizontal16Regular } from '../genesis';
import type { QueueHost } from '../host';
import { Callout } from '../callout';
import { DecisionInterview, type InterviewItem } from '../interview';
import type { Open } from '../links';
import { repoName } from '../board';
import { S, groupTitle, t } from '../strings';
import type { FocusChrome } from './chrome';
import { cardActions, plainAction, type CardAction } from './actions';
import { extraOf, unblocksOf } from './extra';
import { SignpostIcon } from './SignpostIcon';
import './focus.css';

/** How long an action waits before the host gets it. @req FR:reactor/focus/undo.hold */
export const HOLD_MS = 8000;
const MAX_HELD = 5;
/** The time `Add more time` adds to a box. */
const MORE_MINUTES = 15;
const BOXES = [5, 10, 15, 30, 60];
/** The keys of the cheat sheet, with the string that names each. @req FR:reactor/focus/keys.why */
const KEYMAP = [['Enter', 'focusKeyEnter'], ['1-4', 'focusKeyDigits'], ['j / k', 'focusKeyMove'], ['s', 'focusSkip'], ['l', 'focusSnooze'], ['u', 'focusUndo'], ['?', 'focusKeyHelp'], ['Esc', 'focusKeyEsc']] as const;
/** One line of text: the first line, trimmed, with no markup left over. */
const oneLine = (text: string): string => text.split(/\r?\n/).find((l) => l.trim())?.replace(/\s+/g, ' ').trim() ?? '';

interface Held { key: string; row: QueueRow; label: string; kind: ActionKind; timer: ReturnType<typeof setTimeout>; at: number; mins: number }

export interface FocusProps {
  /** The rows in scope: the board's selection, or the group or PRs the owner picked. */
  rows: QueueRow[];
  now: number;
  scope?: string;
  /** The open question of a row as an interview item. */
  item: (r: QueueRow) => InterviewItem | undefined;
  open: Open;
  act: (row: QueueRow, kind: ActionKind) => Promise<unknown> | void;
  /** Loads the PR of the current card in the pane. */
  onShow: (r: QueueRow | undefined) => void;
  onExit: (last?: QueueRow) => void;
  onClearScope?: () => void;
  mode?: FocusMode; boxMinutes?: number;
  /** The walkthrough to continue: the saved state of the same scope. @req FR:reactor/focus/enter.resume.card */
  saved?: FocusSaved;
  /** What the walkthrough covers, saved with it. @req FR:reactor/focus/enter.resume.scope */
  scopeOf?: FocusScope;
  /** Shares what Focus shows with an agent, and takes its commands. @req FR:reactor/focus/agent.read */
  agent?: QueueHost['focus'];
  /** Gets what the top bar and the command bar show while Focus is on. @req FR:reactor/focus/view.header */
  onChrome?: (c: FocusChrome | undefined) => void;
  /** The presence of the agent and its chat, drawn inline in the card. @req FR:reactor/focus/layout.agent */
  renderAgent?: (r: QueueRow) => ReactNode;
  /** Gets the state of the walkthrough each time it changes. @req FR:reactor/focus/enter.resume */
  onSave?: (s: FocusSaved) => void;
  /** Asks the AI of a PR to restate its question as a block. @req FR:reactor/decisions/legacy.confidence */
  onRestate?: (r: QueueRow) => void;
}

const word = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function FocusView({ rows, now, scope, item, open, act, onShow, onExit, onClearScope, mode: mode0 = 'all', boxMinutes: box0, saved, scopeOf, onSave, agent, onChrome, renderAgent, onRestate }: FocusProps) {
  const [mode, setMode] = useState<FocusMode>(mode0);
  const [boxMinutes, setBox] = useState<number | undefined>(box0);
  const [done, setDone] = useState<string[]>(saved?.done ?? []);
  const [skipped, setSkipped] = useState<string[]>(saved?.skipped ?? []);
  const [snoozed, setSnoozed] = useState<string[]>(saved?.snoozed ?? []);
  const [pinned, setPinned] = useState<string[]>(saved?.pinned ?? []);
  const [used, setUsed] = useState(saved?.usedMin ?? 0);
  const [held, setHeld] = useState<Held[]>([]);
  const [msg, setMsg] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);
  const [unOpen, setUnOpen] = useState(false);
  const [help, setHelp] = useState(false);
  const startedAt = useRef(saved?.startedAt ?? new Date(now).toISOString());
  const spentBase = useRef(saved?.spentMs ?? 0);
  const since = useRef(Date.now());
  const [spent, setSpent] = useState(spentBase.current);
  const root = useRef<HTMLDivElement>(null);
  const heldRef = useRef<Held[]>([]);
  heldRef.current = held;
  const seen = useRef(new Map<string, QueueRow>());
  const saveRef = useRef(onSave);
  saveRef.current = onSave;

  // The order is built here and when the owner moves on, never behind them. @req FR:reactor/focus/order.stable
  const opts = { now, mode, ...(boxMinutes ? { boxMinutes } : {}), pinned, skipped, done, snoozed, usedMin: used };
  const [init] = useState(() => {
    const keys = focusQueue(rows, opts).map((c) => c.key).filter((k) => !(saved?.skipped ?? []).includes(k));
    // A saved card that no longer waits on the owner drops out, so the walk continues at the next card. @req FR:reactor/focus/enter.resume.stale
    return { keys, at: Math.max(0, saved?.current ? keys.indexOf(saved.current) : -1) };
  });
  const [order, setOrder] = useState<string[]>(init.keys);
  const [cur, setCur] = useState(init.at);
  const live = useMemo(() => focusQueue(rows, opts), [rows, mode, boxMinutes, pinned, skipped, done, snoozed, used]); // eslint-disable-line react-hooks/exhaustive-deps
  for (const r of rows) seen.current.set(focusKey(r), r);
  const byKey = new Map(live.map((c) => [c.key, c] as const));
  const fresh = live.filter((c) => !order.includes(c.key) && !done.includes(c.key));
  const rebuild = (o: typeof opts) => { const q = focusQueue(rows, o).filter((c) => !(o.skipped ?? []).includes(c.key)); setOrder(q.map((c) => c.key)); return q; };

  const key = order[cur];
  const card = key ? byKey.get(key) : undefined;
  const row = key ? byKey.get(key)?.row ?? seen.current.get(key) : undefined;
  const gone = !!key && !byKey.has(key) && !done.includes(key);
  useEffect(() => { onShow(row); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const id = setInterval(() => setSpent(spentBase.current + Date.now() - since.current), 1000); return () => clearInterval(id); }, []);
  // The keyboard focus moves to the primary button of a new card. @req FR:reactor/focus/a11y.focus
  useEffect(() => { root.current?.querySelector<HTMLElement>('[data-primary]')?.focus(); }, [key, mode, boxMinutes]);
  // Held actions go out when Focus ends. @req FR:reactor/focus/undo.hold.send
  useEffect(() => () => { for (const h of heldRef.current) { clearTimeout(h.timer); void act(h.row, h.kind); } }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const advance = (extra: Partial<typeof opts> = {}) => {
    const q = rebuild({ ...opts, ...extra });
    setCur(0);
    return q;
  };
  const hold = (r: QueueRow, kind: ActionKind, label: string) => {
    const k = focusKey(r);
    // A snooze moves the PR out of the walkthrough, but costs no effort of the owner.
    const mins = kind === 'snooze' ? 0 : byKey.get(k)?.minutes ?? 0;
    const send = () => { setHeld((h) => h.filter((x) => x.key !== k)); Promise.resolve(act(r, kind)).catch((e) => { setDone((d) => d.filter((x) => x !== k)); setUsed((u) => Math.max(0, u - mins)); setMsg(String(e instanceof Error ? e.message : e)); }); };
    const timer = setTimeout(send, HOLD_MS);
    setHeld((h) => [...h.slice(-(MAX_HELD - 1)), { key: k, row: r, label, kind, timer, at: Date.now(), mins }]);
    const nextDone = [...done, k];
    setDone(nextDone);
    setUsed(used + mins);
    setMsg('');
    advance({ done: nextDone, usedMin: used + mins });
  };
  const undo = () => {
    const h = heldRef.current.at(-1);
    if (!h) return;
    clearTimeout(h.timer);
    setHeld((x) => x.filter((y) => y !== h));
    const d = done.filter((x) => x !== h.key);
    setDone(d);
    setUsed(Math.max(0, used - h.mins));
    setSnoozed((s) => s.filter((x) => x !== h.key));
    const q = focusQueue(rows, { ...opts, done: d, usedMin: Math.max(0, used - h.mins) });
    setOrder([h.key, ...q.map((c) => c.key).filter((k) => k !== h.key)]);
    setCur(0);
  };
  const sendNow = () => { const all = heldRef.current; heldRef.current = []; for (const h of all) { clearTimeout(h.timer); void act(h.row, h.kind); } setHeld([]); };
  /** The card leaves this pass: the walk goes on, and the end of the queue shows the summary. @req FR:reactor/focus/layout.skip.end */
  const skip = () => { if (!key) return; setSkipped([...skipped, key]); setCur(cur + 1); };
  const snooze = () => { if (!row || !key) return; const s = [...snoozed, key]; setSnoozed(s); hold(row, 'snooze', S.focusSnooze); };
  const move = (d: number) => setCur((c) => Math.max(0, Math.min(order.length - 1, c + d)));
  const run = (a: CardAction) => {
    if (!row) return;
    if (a.run === 'review') { open(row.url, { external: true }); return; }
    if (a.run === 'answer') return;
    hold(row, a.kind!, a.label);
  };
  /** Folds the added PRs in at their scored place; the card on screen stays. @req FR:reactor/focus/queue.live.fold */
  const fold = () => { const q = focusQueue(rows, opts).map((c) => c.key); setOrder(key ? [key, ...q.filter((k) => k !== key)] : q); setCur(0); };
  /** @req FR:reactor/focus/enter.resume.clear */
  const startOver = () => {
    const o = { now, mode, ...(boxMinutes ? { boxMinutes } : {}) };
    setSkipped([]); setSnoozed([]); setDone([]); setPinned([]); setUsed(0); setMsg('');
    spentBase.current = 0; since.current = Date.now(); setSpent(0); startedAt.current = new Date(now).toISOString();
    setOrder(focusQueue(rows, o).map((c) => c.key));
    setCur(0);
  };
  /** @req FR:reactor/focus/batch.box.over */
  const moreTime = () => { const m = (boxMinutes ?? 0) + MORE_MINUTES; setBox(m); setOrder(focusQueue(rows, { ...opts, boxMinutes: m }).map((c) => c.key)); setCur(0); };

  const q = key ? item(row!) : undefined;
  const { primary, alternatives } = row ? cardActions(row, !!q) : { primary: undefined, alternatives: [] };
  const all = [primary, ...alternatives].filter((a): a is CardAction => !!a);

  /** What an agent reads: the same card and actions the owner sees. @req FR:reactor/focus/agent.read.card */
  const extras = [{ id: 'skip', label: S.focusSkip }, { id: 'snooze', label: S.focusSnooze }, { id: 'undo', label: S.focusUndo }];
  const snapshot = (): FocusSnapshot => ({
    on: true, position: Math.min(done.length + cur + 1, order.length + done.length), total: order.length + done.length, minutesLeft: left, mode,
    queue: order.map((k) => byKey.get(k)).filter((c): c is NonNullable<typeof c> => !!c).map((c) => ({ pr: c.key, title: c.row.detail?.subject ?? c.row.title, why: c.why, minutes: c.minutes })),
    ...(row && key ? { current: { pr: key, title: row.detail?.subject ?? row.title, why: card?.why ?? '', recommendation: oneLine(row.detail?.verdict ?? row.detail?.why ?? S.focusNoRec), ...(primary && primary.run !== 'answer' ? { primary: { id: primary.id, label: primary.label } } : {}), alternatives: [...alternatives.map((a) => ({ id: a.id, label: a.label })), ...extras], ...(q ? { question: true } : {}) } } : {}),
  });
  const sig = useRef('');
  useEffect(() => {
    if (!agent) return;
    const snap = finished || empty ? { on: false } : snapshot();
    const j = JSON.stringify(snap);
    if (j !== sig.current) { sig.current = j; agent.publish(snap as FocusSnapshot); }
  });
  useEffect(() => () => { agent?.publish({ on: false }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /** A command of an agent runs the path of the control it names. @req FR:reactor/focus/agent.act.same */
  const cmdRef = useRef<(c: FocusCommand) => void>(() => undefined);
  cmdRef.current = (c) => {
    if (c.type === 'skip') skip();
    else if (c.type === 'later') snooze();
    else if (c.type === 'next') move(1);
    else if (c.type === 'prev') move(-1);
    else if (c.type === 'undo') undo();
    else if (c.type === 'exit') { sendNow(); onExit(row); }
    else if (c.type === 'run') {
      const id = c.action ?? primary?.id;
      if (id === 'skip') skip(); else if (id === 'later' || id === 'snooze') snooze(); else if (id === 'undo') undo();
      else { const a = all.find((x) => x.id === id); if (a) run(a); }
    } else if (c.type === 'answer') {
      const box = root.current?.querySelector('.rx-iv');
      if (!box) return;
      if (c.option) box.querySelectorAll<HTMLInputElement>('.rx-dq-opts input')[c.option - 1]?.click();
      if (c.button) [...box.querySelectorAll<HTMLButtonElement>('footer button')].find((b) => b.textContent?.trim().toLowerCase() === c.button!.toLowerCase())?.click();
    }
  };
  useEffect(() => agent?.onCommand((c) => cmdRef.current(c)), [agent]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable)) return;
      // Esc closes the popover first, then leaves. @req FR:reactor/focus/keys.exit
      if (e.key === 'Escape') { e.preventDefault(); if (help) { setHelp(false); return; } sendNow(); onExit(row); return; }
      if (el?.closest('.rx-iv') && /^([1-9]|Enter|Arrow.*)$/.test(e.key)) return;
      // A focused button runs its own click on Enter.
      if (e.key === 'Enter' && el?.tagName === 'BUTTON') return;
      const k = e.key;
      if (k === 'Enter' && primary) { e.preventDefault(); run(primary); }
      else if (/^[1-4]$/.test(k)) { const a = all[Number(k) - 1]; if (a) { e.preventDefault(); run(a); } }
      else if (k === 'j' || k === 'ArrowRight') move(1);
      else if (k === 'k' || k === 'ArrowLeft') move(-1);
      else if (k === 's') skip();
      else if (k === 'l') snooze();
      else if (k === 'u') undo();
      else if (k === '?') setHelp((h) => !h);
    };
    document.addEventListener('keydown', down);
    return () => document.removeEventListener('keydown', down);
  });

  const counts = useMemo(() => ({ all: focusQueue(rows, { ...opts, mode: 'all' }).length, quick: focusQueue(rows, { ...opts, mode: 'quick' }).length, ...Object.fromEntries(BOXES.map((m) => [`box${m}`, focusQueue(rows, { ...opts, mode: 'box', boxMinutes: m }).length])) } as Record<string, number>), [rows, pinned, skipped, done, snoozed, used]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The current card and the cards after it. @req FR:reactor/focus/view.header.sum */
  const left = order.slice(cur).reduce((n, k) => n + (byKey.get(k)?.minutes ?? 0), 0);
  const total = order.length + done.length;
  const waiting = rows.some(waitsOnOwner);
  const empty = !waiting && order.length === 0;
  const finished = !card && !gone && !row;
  const moreTimeOn = mode === 'box' && finished && focusQueue(rows, { ...opts, mode: 'all' }).length > 0;
  const doneMin = Math.round(spent / 60000);

  // The walkthrough is saved at each change; a finished one starts clean next time. @req FR:reactor/focus/enter.resume
  useEffect(() => {
    const at = new Date(now).toISOString();
    const choice = { mode, ...(boxMinutes ? { boxMinutes } : {}) };
    if (finished || empty) saveRef.current?.({ on: false, ...choice, skipped: [], snoozed: [], done: [], pinned: [], usedMin: 0, startedAt: at, spentMs: 0, savedAt: at });
    else saveRef.current?.({ on: true, ...(scopeOf ? { scope: scopeOf } : {}), ...choice, ...(key ? { current: key } : {}), skipped, snoozed, done, pinned, usedMin: used, startedAt: startedAt.current, spentMs: spentBase.current + Date.now() - since.current, savedAt: at });
  }, [key, mode, boxMinutes, skipped, snoozed, done, pinned, used, finished, empty]); // eslint-disable-line react-hooks/exhaustive-deps
  // A closing page sends the held actions at once. @req FR:reactor/focus/undo.hold.send
  useEffect(() => { const bye = () => sendNow(); window.addEventListener('pagehide', bye); return () => window.removeEventListener('pagehide', bye); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const g = row ? (row.detail?.pinned && row.detail.pinnedFrom ? row.detail.pinnedFrom : row.group) : undefined;
  const groupName = g ? groupTitle(g) : '';
  const hint = (k: string) => <kbd aria-hidden>{k}</kbd>;
  const choice = mode === 'box' ? `box${boxMinutes}` : mode;
  const pick = (v: string) => { const m = v === 'all' ? 'all' : v === 'quick' ? 'quick' : 'box'; setMode(m); setBox(m === 'box' ? Number(v.slice(3)) : undefined); rebuild({ ...opts, mode: m, ...(m === 'box' ? { boxMinutes: Number(v.slice(3)) } : {}) }); setCur(0); };

  /** Only the options that change the set show. @req FR:reactor/focus/view.commands.show */
  const filterOptions = useMemo(() => {
    const label = (v: string) => (v === 'all' ? S.focusShowAll : v === 'quick' ? S.focusQuick : t('focusBox', { m: Number(v.slice(3)) }));
    const out: { value: string; label: string }[] = [{ value: 'all', label: `${label('all')} · ${counts.all}` }];
    const seenN = new Set([counts.all ?? 0]);
    for (const v of ['quick', ...BOXES.map((m) => `box${m}`)]) {
      const n = counts[v] ?? 0;
      if (v === choice || (n > 0 && !seenN.has(n))) { out.push({ value: v, label: `${label(v)} · ${n}` }); seenN.add(n); }
    }
    return out;
  }, [counts, choice]);
  const hasProgress = done.length + skipped.length + snoozed.length > 0;
  const api = useRef({ pick, startOver, exit: () => { sendNow(); onExit(row); }, keys: () => setHelp(true) });
  api.current = { pick, startOver, exit: () => { sendNow(); onExit(row); }, keys: () => setHelp(true) };
  const chromeSig = JSON.stringify([finished ? total : Math.min(done.length + cur + 1, total), total, finished ? 0 : left, choice, filterOptions, hasProgress]);
  useEffect(() => {
    onChrome?.({ n: finished ? total : Math.min(done.length + cur + 1, total), m: total, minutes: finished ? 0 : left, filter: { value: choice, options: filterOptions, pick: (v) => api.current.pick(v) }, ...(hasProgress ? { startOver: () => api.current.startOver() } : {}), keys: () => api.current.keys(), exit: () => api.current.exit() });
  }, [chromeSig]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onChrome?.(undefined), []); // eslint-disable-line react-hooks/exhaustive-deps

  const extra = row ? extraOf(row) : {};
  const unblocks = row ? unblocksOf(row, rows) : [];
  const more = (extra.moreContext ?? '').trim();
  const rec = row ? oneLine(row.detail?.verdict ?? row.detail?.why ?? '') : '';
  const secondary = alternatives[0];
  const overflow = [...alternatives.slice(1)];

  return (
    <div className="rx-focus" ref={root} role="region" aria-label={S.focusTitle} data-testid="focus-view">
      {help && (
        <div className="rx-fo-sheet" role="dialog" aria-label={S.focusSheet} data-testid="focus-sheet">
          <dl>{KEYMAP.map(([k, w]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{S[w]}</dd></div>)}</dl>
          <Button size="small" appearance="secondary" data-testid="focus-sheet-close" onClick={() => setHelp(false)}>{S.focusSheetClose}</Button>
        </div>
      )}
      {fresh.length > 0 && <Button size="small" appearance="secondary" className="rx-fo-new" data-testid="focus-new" onClick={fold}>{t('focusNew', { n: fresh.length })}</Button>}
      <p className="rx-fo-live" role="status" aria-live="polite">{row ? t('focusLive', { title: row.detail?.subject ?? row.title, why: card?.why ?? '', n: done.length + cur + 1, total }) : ''}</p>
      {held.map((h) => (
        <Callout key={h.key} tone="info" className="rx-fo-held">
          <span className="rx-sbt">{t('focusHeld', { action: h.label, pr: `${repoName(h.row.repo)} ${h.row.number}`, s: Math.round(HOLD_MS / 1000) })}</span>
          <Button size="small" appearance="secondary" data-testid="focus-held-undo" onClick={undo}>{S.focusUndo}</Button>
          <Button size="small" appearance="subtle" data-testid="focus-send-now" onClick={sendNow}>{S.focusSendNow}</Button>
        </Callout>
      ))}
      {msg && <Callout tone="critical"><span className="rx-sbt">{msg}</span></Callout>}
      {empty && done.length === 0 && <div className="rx-fo-empty" data-testid="focus-empty"><h3>{S.focusClear2}</h3><Button appearance="primary" onClick={() => onExit()}>{S.focusBack}</Button></div>}
      {(finished && !(empty && done.length === 0)) && (
        <div className="rx-fo-sum" role="status" data-testid="focus-summary">
          <h3>{S.focusSummary}</h3>
          <ul>
            <li>{word(done.length - snoozed.length, S.focusDone1, S.focusDoneN)}</li>
            <li>{word(skipped.length, S.focusSkipped1, S.focusSkippedN)}</li>
            <li>{word(snoozed.length, S.focusSnoozed1, S.focusSnoozedN)}</li>
            <li>{t('focusSpent', { m: Math.max(1, doneMin) })}</li>
            <li>{t('focusSaved', { m: Math.max(0, used - doneMin) })}</li>
          </ul>
          {moreTimeOn && <Button appearance="primary" data-testid="focus-more-time" onClick={moreTime}>{S.focusMore}</Button>}
          <Button appearance={moreTimeOn ? 'secondary' : 'primary'} data-testid="focus-again" onClick={() => { setSkipped([]); const q2 = focusQueue(rows, { ...opts, skipped: [] }); setOrder(q2.map((c) => c.key)); setCur(0); }}>{S.focusAgain}</Button>
          <Button appearance="secondary" data-testid="focus-back" onClick={() => onExit()}>{S.focusBack}</Button>
        </div>
      )}
      {row && (
        <article className="rx-fo-card" aria-label={row.detail?.subject ?? row.title} data-testid="focus-card" data-pr={key}>
          <div className="rx-fo-refline">
            <span className="rx-fo-ref" data-testid="focus-ref">{repoName(row.repo)} #{row.number}</span>
            {(extra.labels ?? []).map((l) => <span key={l.name} className="rx-fo-lbl" data-testid="focus-label" {...(l.color ? { style: { '--rx-lbl': `#${l.color.replace('#', '')}` } as React.CSSProperties } : {})}>{l.name}</span>)}
            {row.detail?.milestone && <span className="rx-fo-ms" data-testid="focus-milestone"><SignpostIcon />{row.detail.milestone.name}</span>}
          </div>
          <h2 className="rx-fo-title" data-testid="focus-title">{row.detail?.subject ?? row.title}</h2>
          <div className="rx-fo-ctx" data-testid="focus-context">
            <p className="rx-fo-why" data-testid="focus-why">{[groupName, card?.why].filter(Boolean).join(' · ')}</p>
            {gone && <Callout tone="warn"><span className="rx-sbt">{S.focusChanged}</span></Callout>}
            {unblocks.length > 0 && (
              <div className="rx-fo-unb">
                <button type="button" className="rx-fo-tg" data-testid="focus-unblocks" aria-expanded={unOpen} onClick={() => setUnOpen(!unOpen)}><span>{unblocks.length === 1 ? S.focusUnblocks1 : t('focusUnblocksN', { n: unblocks.length })}</span>{unOpen ? <ChevronDown16Regular aria-hidden /> : <ChevronRight16Regular aria-hidden />}</button>
                {unOpen && <ul aria-label={S.focusUnblocksList}>{unblocks.map((u) => <li key={`${u.repo}#${u.number}`} title={`#${u.number} ${u.title}`}>#{u.number} {u.title}</li>)}</ul>}
              </div>
            )}
          </div>
          <section className="rx-fo-q" aria-label={S.focusQuestion}>
            {q
              ? <DecisionInterview inline items={[q]} open={open} onClose={() => { hold(row, 'done', 'Answered'); }} onSkip={skip} {...(onRestate ? { onRestate: () => onRestate(row) } : {})} />
              : primary && (
                <>
                  <h3 data-testid="focus-ask">{extra.doNext || plainAction(primary)}</h3>
                  {rec && <p className="rx-fo-rec" data-testid="focus-rec" title={row.detail?.verdict ?? row.detail?.why}>{rec}</p>}
                </>
              )}
          </section>
          {more && (
            <div className="rx-fo-moreb">
              <button type="button" className="rx-fo-tg" data-testid="focus-more" aria-expanded={moreOpen} onClick={() => setMoreOpen(!moreOpen)}><span>{S.focusMoreContext}</span>{moreOpen ? <ChevronDown16Regular aria-hidden /> : <ChevronRight16Regular aria-hidden />}</button>
              {moreOpen && <p className="rx-fo-moret" data-testid="focus-more-text">{more}</p>}
            </div>
          )}
          <div className="rx-fo-acts" role="group" aria-label={S.focusActions}>
            {primary && !q && <Button appearance="primary" size="large" data-primary data-testid="focus-primary" aria-keyshortcuts="Enter" onClick={() => run(primary)}>{primary.label}{hint('Enter')}</Button>}
            {secondary && !q && <Button appearance="secondary" data-testid={`focus-alt-${secondary.id}`} aria-keyshortcuts="2" onClick={() => run(secondary)}>{secondary.label}{hint('2')}</Button>}
            <Menu>
              <MenuTrigger disableButtonEnhancement><Button appearance="subtle" data-testid="focus-overflow" icon={<MoreHorizontal16Regular />} aria-label={S.focusMoreActions} title={S.focusMoreActions} /></MenuTrigger>
              <MenuPopover className="rx-menu"><MenuList>
                {!q && overflow.map((x) => <MenuItem key={x.id} data-testid={`focus-alt-${x.id}`} onClick={() => run(x)}>{x.label}</MenuItem>)}
                <MenuItem data-testid="focus-snooze" onClick={snooze}>{S.focusSnoozeMonday}</MenuItem>
              </MenuList></MenuPopover>
            </Menu>
            <Button appearance="secondary" className="rx-fo-skip" data-testid="focus-skip" aria-keyshortcuts="s" onClick={skip}>{S.focusSkip}{hint('s')}</Button>
          </div>
          {renderAgent && <div className="rx-fo-agent" data-testid="focus-agent">{renderAgent(row)}</div>}
        </article>
      )}
    </div>
  );
}
