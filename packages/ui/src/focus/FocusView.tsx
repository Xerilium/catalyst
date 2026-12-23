/**
 * Focus: the PRs that wait on the owner, one card at a time, in an explained order.
 * @req FR:reactor/focus/enter.@page
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ActionKind, FocusSaved, FocusScope, QueueRow } from '@xerilium/catalyst-queue/schema';
import { focusKey, focusQueue, timeLeft, waitsOnOwner, MAX_PINNED, type FocusCommand, type FocusMode, type FocusSnapshot } from '@xerilium/catalyst-queue/focus';
import { Button, Dismiss16Regular } from '../genesis';
import type { QueueHost } from '../host';
import { Callout } from '../callout';
import { DecisionInterview, type InterviewItem } from '../interview';
import type { Open } from '../links';
import { repoName } from '../board';
import { S, groupTitle, t } from '../strings';
import { cardActions, type CardAction } from './actions';
import './focus.css';

/** How long an action waits before the host gets it. @req FR:reactor/focus/undo.hold */
export const HOLD_MS = 8000;
const MAX_HELD = 5;
/** The time `Add more time` adds to a box. */
const MORE_MINUTES = 15;
const BOXES = [5, 10, 15, 30, 60];
/** The keys of the cheat sheet, with the string that names each. @req FR:reactor/focus/keys.why */
const KEYMAP = [['Enter', 'focusKeyEnter'], ['1-4', 'focusKeyDigits'], ['j / k', 'focusKeyMove'], ['s', 'focusSkip'], ['l', 'focusLater'], ['o', 'focusOpen'], ['u', 'focusUndo'], ['p', 'focusPin'], ['w', 'focusKeyWhy'], ['?', 'focusKeyHelp'], ['Esc', 'focusKeyEsc']] as const;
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
  /** Gets the state of the walkthrough each time it changes. @req FR:reactor/focus/enter.resume */
  onSave?: (s: FocusSaved) => void;
  /** Asks the AI of a PR to restate its question as a block. @req FR:reactor/decisions/legacy.confidence */
  onRestate?: (r: QueueRow) => void;
}

const word = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function FocusView({ rows, now, scope, item, open, act, onShow, onExit, onClearScope, mode: mode0 = 'all', boxMinutes: box0, saved, scopeOf, onSave, agent, onRestate }: FocusProps) {
  const [mode, setMode] = useState<FocusMode>(mode0);
  const [boxMinutes, setBox] = useState<number | undefined>(box0);
  const [done, setDone] = useState<string[]>(saved?.done ?? []);
  const [skipped, setSkipped] = useState<string[]>(saved?.skipped ?? []);
  const [snoozed, setSnoozed] = useState<string[]>(saved?.snoozed ?? []);
  const [pinned, setPinned] = useState<string[]>(saved?.pinned ?? []);
  const [used, setUsed] = useState(saved?.usedMin ?? 0);
  const [held, setHeld] = useState<Held[]>([]);
  const [msg, setMsg] = useState('');
  const [why, setWhy] = useState(false);
  const [help, setHelp] = useState(false);
  const [upOpen, setUpOpen] = useState(false);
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
    const keys = focusQueue(rows, opts).map((c) => c.key);
    // A saved card that no longer waits on the owner drops out, so the walk continues at the next card. @req FR:reactor/focus/enter.resume.stale
    return { keys, at: Math.max(0, saved?.current ? keys.indexOf(saved.current) : -1) };
  });
  const [order, setOrder] = useState<string[]>(init.keys);
  const [cur, setCur] = useState(init.at);
  const live = useMemo(() => focusQueue(rows, opts), [rows, mode, boxMinutes, pinned, skipped, done, snoozed, used]); // eslint-disable-line react-hooks/exhaustive-deps
  for (const r of rows) seen.current.set(focusKey(r), r);
  const byKey = new Map(live.map((c) => [c.key, c] as const));
  const fresh = live.filter((c) => !order.includes(c.key) && !done.includes(c.key));
  const rebuild = (o: typeof opts) => { const q = focusQueue(rows, o); setOrder(q.map((c) => c.key)); return q; };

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
  const skip = () => { if (!key) return; const s = [...skipped, key]; setSkipped(s); advance({ skipped: s }); };
  const later = () => { if (!row || !key) return; const s = [...snoozed, key]; setSnoozed(s); hold(row, 'snooze', 'Later'); };
  const move = (d: number) => setCur((c) => Math.max(0, Math.min(order.length - 1, c + d)));
  const run = (a: CardAction) => {
    if (!row) return;
    if (a.run === 'review') { open(row.url, { external: true }); return; }
    if (a.run === 'answer') return;
    hold(row, a.kind!, a.label);
  };
  const pin = () => { if (!key) return; const p = pinned.includes(key) ? pinned.filter((x) => x !== key) : [...pinned, key].slice(-MAX_PINNED); setPinned(p); rebuild({ ...opts, pinned: p }); setCur(0); };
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
  const extras = [{ id: 'skip', label: S.focusSkip }, { id: 'later', label: S.focusLater }, { id: 'open', label: S.focusOpen }, { id: 'pin', label: S.focusPin }, { id: 'undo', label: S.focusUndo }];
  const snapshot = (): FocusSnapshot => ({
    on: true, position: Math.min(done.length + cur + 1, order.length + done.length), total: order.length + done.length, minutesLeft: timeLeft(live.filter((c) => !skipped.includes(c.key)), 0), mode,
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
    else if (c.type === 'later') later();
    else if (c.type === 'next') move(1);
    else if (c.type === 'prev') move(-1);
    else if (c.type === 'undo') undo();
    else if (c.type === 'pin') pin();
    else if (c.type === 'exit') { sendNow(); onExit(row); }
    else if (c.type === 'run') {
      const id = c.action ?? primary?.id;
      if (id === 'skip') skip(); else if (id === 'later') later(); else if (id === 'undo') undo(); else if (id === 'pin') pin();
      else if (id === 'open' && row) open(row.url, { external: true });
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
      if (e.key === 'Escape') { e.preventDefault(); if (help) { setHelp(false); return; } if (why) { setWhy(false); return; } sendNow(); onExit(row); return; }
      if (el?.closest('.rx-iv') && /^([1-9]|Enter|Arrow.*)$/.test(e.key)) return;
      // A focused button runs its own click on Enter.
      if (e.key === 'Enter' && el?.tagName === 'BUTTON') return;
      const k = e.key;
      if (k === 'Enter' && primary) { e.preventDefault(); run(primary); }
      else if (/^[1-4]$/.test(k)) { const a = all[Number(k) - 1]; if (a) { e.preventDefault(); run(a); } }
      else if (k === 'j' || k === 'ArrowRight') move(1);
      else if (k === 'k' || k === 'ArrowLeft') move(-1);
      else if (k === 's') skip();
      else if (k === 'l') later();
      else if (k === 'o' && row) open(row.url, { external: true });
      else if (k === 'u') undo();
      else if (k === 'p') pin();
      else if (k === 'w') setWhy((w) => !w);
      else if (k === '?') setHelp((h) => !h);
    };
    document.addEventListener('keydown', down);
    return () => document.removeEventListener('keydown', down);
  });

  const counts = useMemo(() => ({ all: focusQueue(rows, { ...opts, mode: 'all' }).length, quick: focusQueue(rows, { ...opts, mode: 'quick' }).length, ...Object.fromEntries(BOXES.map((m) => [`box${m}`, focusQueue(rows, { ...opts, mode: 'box', boxMinutes: m }).length])) } as Record<string, number>), [rows, pinned, skipped, done, snoozed, used]); // eslint-disable-line react-hooks/exhaustive-deps
  const left = timeLeft(live.filter((c) => !skipped.includes(c.key)), 0);
  const total = order.length + done.length;
  const waiting = rows.some(waitsOnOwner);
  const empty = !waiting && order.length === 0;
  const finished = !card && !gone && !row;
  const more = mode === 'box' && finished && focusQueue(rows, { ...opts, mode: 'all' }).length > 0;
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

  return (
    <div className="rx-focus" ref={root} role="region" aria-label={S.focusTitle} data-testid="focus-view">
      <header className="rx-fo-h">
        <h2>{S.focusTitle}</h2>
        <span className="rx-fo-prog" role="status" data-testid="focus-progress">{finished ? '' : t('focusProgress', { n: Math.min(done.length + cur + 1, total), total, m: left })}</span>
        {fresh.length > 0 && <Button size="small" appearance="secondary" className="rx-fo-new" data-testid="focus-new" onClick={fold}>{t('focusNew', { n: fresh.length })}</Button>}
        <span className="rx-fo-sp" />
        {scope && <span className="rx-fo-scope">{scope}{onClearScope && <Button size="small" appearance="subtle" data-testid="focus-scope-clear" onClick={onClearScope}>{S.focusClear}</Button>}</span>}
        <select className="rx-fo-mode" data-testid="focus-scope" aria-label={S.focusScopeLabel} value={choice} onChange={(e) => pick(e.target.value)}>
          <option value="all">{S.focusAll} · {counts.all}</option>
          <option value="quick">{S.focusQuick} · {counts.quick}</option>
          {BOXES.map((m) => <option key={m} value={`box${m}`}>{t('focusBox', { m })} · {counts[`box${m}`]}</option>)}
        </select>
        <Button size="small" appearance="subtle" className="rx-fo-hb" data-testid="focus-help" aria-label={S.focusHelp} aria-expanded={help} aria-keyshortcuts="?" onClick={() => setHelp(!help)}>?</Button>
        <Button size="small" appearance="subtle" className="rx-fo-hb" data-testid="focus-exit" icon={<Dismiss16Regular />} aria-label={S.focusExit} title={S.focusExit} aria-keyshortcuts="Escape" onClick={() => { sendNow(); onExit(row); }} />
      </header>
      {help && (
        <div className="rx-fo-sheet" role="dialog" aria-label={S.focusSheet} data-testid="focus-sheet">
          <dl>{KEYMAP.map(([k, w]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{S[w]}</dd></div>)}</dl>
          <Button size="small" appearance="subtle" data-testid="focus-startover" onClick={() => { startOver(); setHelp(false); }}>{S.focusStartOver}</Button>
        </div>
      )}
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
          {more && <Button appearance="primary" data-testid="focus-more-time" onClick={moreTime}>{S.focusMore}</Button>}
          <Button appearance={more ? 'secondary' : 'primary'} data-testid="focus-again" onClick={() => { setSkipped([]); const q2 = focusQueue(rows, { ...opts, skipped: [] }); setOrder(q2.map((c) => c.key)); setCur(0); }}>{S.focusAgain}</Button>
          <Button appearance="secondary" data-testid="focus-back" onClick={() => onExit()}>{S.focusBack}</Button>
        </div>
      )}
      {row && (
        <article className="rx-fo-card" aria-label={row.detail?.subject ?? row.title} data-testid="focus-card" data-pr={key}>
          <h3 data-testid="focus-title">{row.detail?.subject ?? row.title}</h3>
          <p className="rx-fo-meta" data-testid="focus-ref">{repoName(row.repo)} #{row.number} · {groupName}</p>
          {gone && <Callout tone="warn"><span className="rx-sbt">{S.focusChanged}</span></Callout>}
          {card && <button type="button" className="rx-fo-why" data-testid="focus-why" title={S.focusWhyTip} aria-expanded={why} aria-keyshortcuts="w" onClick={() => setWhy(!why)}>{card.why}</button>}
          {why && card && <p className="rx-fo-whyd" role="note">{t('focusWhyDetail', { tier: card.tier, unblock: card.unblock, minutes: card.minutes })}</p>}
          <p className="rx-fo-rec" data-testid="focus-rec" title={row.detail?.verdict ?? row.detail?.why}>{oneLine(row.detail?.verdict ?? row.detail?.why ?? S.focusNoRec)}</p>
          {q && <DecisionInterview inline items={[q]} open={open} onClose={() => { hold(row, 'done', 'Answered'); }} onSkip={skip} {...(onRestate ? { onRestate: () => onRestate(row) } : {})} />}
          <div className="rx-fo-acts">
            {primary && primary.run !== 'answer' && <Button appearance="primary" size="large" data-primary data-testid="focus-primary" aria-keyshortcuts="Enter" onClick={() => run(primary)}>{primary.label}{hint('Enter')}</Button>}
          </div>
          {alternatives.length > 0 && (
            <div className="rx-fo-alt" role="group" aria-label={S.focusMoreActions}>
              {alternatives.map((a, i) => <Button key={a.id} size="small" appearance="subtle" data-testid={`focus-alt-${a.id}`} aria-keyshortcuts={String(i + 2)} onClick={() => run(a)}>{a.label}{hint(String(i + 2))}</Button>)}
            </div>
          )}
          <div className="rx-fo-more">
            <Button size="small" appearance="subtle" data-testid="focus-skip" aria-keyshortcuts="s" onClick={skip}>{S.focusSkip}{hint('s')}</Button>
            <Button size="small" appearance="subtle" data-testid="focus-later" aria-keyshortcuts="l" onClick={later}>{S.focusLater}{hint('l')}</Button>
            <Button size="small" appearance="subtle" data-testid="focus-open" aria-keyshortcuts="o" onClick={() => open(row.url, { external: true })}>{S.focusOpen}{hint('o')}</Button>
            <Button size="small" appearance="subtle" data-testid="focus-pin" aria-keyshortcuts="p" onClick={pin}>{pinned.includes(key!) ? S.focusUnpin : S.focusPin}{hint('p')}</Button>
            <Button size="small" appearance="subtle" data-testid="focus-undo" aria-keyshortcuts="u" disabled={!held.length} onClick={undo}>{S.focusUndo}{hint('u')}</Button>
          </div>
        </article>
      )}
      {row && order.length - cur - 1 > 0 && (
        <div className="rx-fo-up">
          <button type="button" className="rx-fo-upb" data-testid="focus-upnext" aria-expanded={upOpen} onClick={() => setUpOpen(!upOpen)}>{t('focusUpNext', { n: order.length - cur - 1 })}</button>
          {upOpen && (
            <ol className="rx-fo-next" aria-label={S.focusNext}>
              {order.slice(cur + 1, cur + 6).map((k) => { const c = byKey.get(k); return c ? <li key={k}><b>{c.row.detail?.subject ?? c.row.title}</b> <span>{c.why}</span></li> : null; })}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}
