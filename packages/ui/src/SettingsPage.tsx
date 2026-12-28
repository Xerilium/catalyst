/**
 * Settings: one scrolling view of inset grouped cards inside the main window, in place of the board and the pane.
 * Collections hold repos; the Includes of a collection are the owners and repos that feed it. Every value is editable,
 * and every change reaches the board through the policy file.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { StatusIcon } from './statusIcon';
import { Add16Regular, ArrowClockwise16Regular, ArrowDown16Regular, ArrowUp16Regular, Button, ChevronRight16Regular, Delete16Regular, Desktop16Regular, Dismiss16Regular, Emoji16Regular, ErrorCircle16Regular, Folder16Regular, FolderArrowRight16Regular, InfoLabel, Input, Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, MoreHorizontal16Regular, Open16Regular, Rename16Regular, Switch, TextBulletListLtr16Regular, WeatherMoon16Regular, WeatherSunny16Regular } from './genesis';
import { Callout } from './callout';
import { ConfirmPopover } from './confirmPopover';
import type { CatalystView, GoneView, PolicyView, QueueHost } from './host';
import type { Driver } from './driver';
import type { OpenOptions } from './pane';
import { PrimaryToggle } from './toggles';
import { FoldRequest, CatalystHealth, CommandsBlock, Fold, OpenPr, commandsSummary, plainRepos, useAutopilot } from './AgentSettings';
import { IconPicker } from './IconPicker';
import { repoIcon } from './emoji';
import { repoIconOf } from './repoIcon';
import { DEFAULT_COLLECTION_ICON, RepoIcon } from './icons';
import { AccountCard } from './AccountCard';
import { SetupCard } from './SetupDialog';
import { SweepCard } from './SweepCard';
import { AgentsCard } from './AgentsCard';
import { CloudSetupDialog } from './CloudSetup';
import { CloudCheckItem, RunInItem, RunInState, reloadCloud } from './RunInRow';
import { ReactorMark, Ribbons } from './mark';
import { addCollection, addOwner, addRepo, addSource, boardState, buildCollections, collectionIcons, commandRepos, dropSource, editSource, isRead, moveCollection, moveSource, moveToNewCollection, newCollectionName, parseEmoji, parseNames, removeCollection, removeRepo, removeSource, renameCollection, restore, setCollectionIcon, setEmoji, setIncluded, setIncludedMany, setName, snapshot, type CollectionBlock, type RepoLine, type Values } from './policy';
import { detectPlatform } from './platform';
import { S, prs, t } from './strings';
import { readTheme, saveTheme, type Theme } from './theme';
import './settings.css';
import { GroupsGuideProvider, useGuide } from './guide';
import './about.css';
import { errorText } from './errorText';
import { Fail } from './notify';

type Show = 'all' | 'included' | 'excluded';
const SHOWS: [Show, 'sShowAll' | 'sShowIncluded' | 'sShowExcluded'][] = [['all', 'sShowAll'], ['included', 'sShowIncluded'], ['excluded', 'sShowExcluded']];
const TOAST_MS = 8000;
const OPEN = 'reactor.settings.open';
const baseName = (repo: string) => repo.split('/')[1] ?? repo;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Known repos, then every repo with a row: an owner entry brings repos no policy entry names. @req FR:reactor/board-page/settings.repos.board */
const withRowRepos = (l: { repos?: { repo: string; collection?: string }[]; rows: { repo: string; collection?: string }[] }): { repo: string; collection?: string }[] => [...(l.repos ?? []), ...l.rows.map((r) => ({ repo: r.repo, ...(r.collection ? { collection: r.collection } : {}) }))];
const readOpen = (): string[] => { try { const x: unknown = JSON.parse(localStorage.getItem(OPEN) ?? '[]'); return Array.isArray(x) ? x.filter((y): y is string => typeof y === 'string') : []; } catch { return []; } };

interface Toast { text: string; undo?: () => void }
type Save = (patch: Values, text: string) => Promise<void>;
/** The host of Settings: the queue host, and a theme setter when the shell has one. */
type SettingsHost = QueueHost & { setTheme?: (mode: Theme) => void };

/**
 * The Settings view. It takes a host with `policy`, and shows a plain note when the host has none. `search` is the text of the top bar field.
 * @req FR:reactor/board-page/settings.@view
 * @req FR:reactor/board-page/settings.@view.single
 * @req FR:reactor/board-page/settings.input
 * @req FR:reactor/board-page/settings.live
 * @req FR:reactor/board-page/settings.live.toast
 * @req FR:reactor/board-page/settings.live.undo
 * @req FR:reactor/board-page/settings.repos.search
 * @req FR:reactor/board-page/settings.repos.show
 * @req FR:reactor/board-page/settings.layout
 * @req FR:reactor/board-page/settings.layout.keep
 * @req FR:reactor/board-page/settings.order
 */
/** Settings, with the groups guide its Groups balloon opens. @req FR:reactor/board-page/settings.layout.guide */
const NO_FOLDS: string[] = [];
export function SettingsView(props: Parameters<typeof Settings>[0]) {
  return <OpenPr.Provider value={props.onOpenPr}><FoldRequest.Provider value={props.section === 'sweep' ? ['details'] : NO_FOLDS}><GroupsGuideProvider><Settings {...props} /></GroupsGuideProvider></FoldRequest.Provider></OpenPr.Provider>;
}

function Settings({ host, driver, onDone, section, search = '', layout = 'layered', onLayout }: { host: SettingsHost; /** The sweep driver, so the Auto-sweep card says why it does not run. */ driver?: Driver; onDone: () => void; /** A section to scroll to once the page has read its values. @req FR:reactor/sweep-driver/gauge.popover.auto */ section?: 'sweep'; /** Opens a pull request inside Reactor, as a board row does. @req FR:reactor/board-page/settings.pr.open */ onOpenPr?: (url: string, o?: OpenOptions) => void; search?: string; layout?: 'layered' | 'flat'; onLayout?: (l: 'layered' | 'flat') => void }) {
  const [view, setView] = useState<PolicyView | null>(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState<Toast | null>(null);
  const [read, setRead] = useState<{ repo: string }[]>([]);
  const [known, setKnown] = useState<{ repo: string; collection?: string }[]>([]);
  const [user, setUser] = useState('');
  const [open, setOpen] = useState<Record<string, number>>({});
  const [opened, setOpened] = useState<string[]>(readOpen);
  const [show, setShow] = useState<Show>('all');
  const [theme, setTheme] = useState<Theme>(readTheme);
  const [first, setFirst] = useState(false);
  const [cat, setCat] = useState<CatalystView | null>(null);
  const [catDone, setCatDone] = useState(false);
  const [rename, setRename] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const done = useRef(onDone);
  done.current = onDone;

  const readQueue = useCallback(() => {
    host.queue().then((l) => { setRead(withRowRepos(l)); setKnown(l.repos ?? []); setUser(l.user ?? ''); setOpen(l.rows.reduce<Record<string, number>>((m, r) => { m[r.repo] = (m[r.repo] ?? 0) + 1; return m; }, {})); }).catch(() => undefined);
  }, [host]);
  useEffect(() => {
    host.policy?.().then(setView).catch((e: unknown) => setError(errorText(e)));
    readQueue();
    return host.subscribe(() => { readQueue(); host.policy?.().then(setView).catch(() => undefined); });
  }, [host, readQueue]);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!section || !view) return;
    document.querySelector(`[data-section="${section}"]`)?.scrollIntoView?.({ block: 'start' });
  }, [section, !!view]);
  // Which repos are Catalyst repos, and the version each runs. @req FR:reactor/board-page/settings.catalyst
  const repoKey = [...new Set(read.map((r) => r.repo))].sort().join(',');
  useEffect(() => {
    if (!host.catalyst || !repoKey) return;
    let live = true;
    host.catalyst(repoKey.split(',')).then((v) => { if (live) { setCat(v); setCatDone(true); } }).catch(() => { if (live) setCatDone(true); });
    return () => { live = false; };
  }, [host, repoKey]);

  // Esc closes Settings when no picker, menu, panel, or field took it. @req FR:reactor/board-page/settings.@view.done @req FR:reactor/board-page/settings.keys
  useEffect(() => {
    const down = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role=menu], [aria-modal=true]')) done.current(); };
    document.addEventListener('keydown', down);
    return () => document.removeEventListener('keydown', down);
  }, []);

  const toggleOpen = (name: string) => setOpened((cur) => {
    const next = cur.includes(name) ? cur.filter((x) => x !== name) : [...cur, name];
    try { localStorage.setItem(OPEN, JSON.stringify(next)); } catch { /* no storage */ }
    return next;
  });
  // A change shows in the status line only, never in the Notifications tray. @req FR:reactor/board-page/settings.live.toast
  const say = (next: Toast) => { clearTimeout(timer.current); setToast(next); timer.current = setTimeout(() => setToast(null), TOAST_MS); };
  /** Saves some keys. Undo saves the whole policy as it was before. */
  const save: Save = async (patch, text) => {
    if (!view || !host.policy || Object.keys(patch).length === 0) return;
    const before = snapshot(view.values);
    setError('');
    try {
      setView(await host.policy(patch));
      say({ text, undo: () => { host.policy!(restore(before)).then((v) => { setView(v); say({ text: S.sToastUndone }); }).catch((e: unknown) => setError(errorText(e))); } });
    } catch (e) { setError(t('sSaveFailed', { message: errorText(e) })); }
  };
  // Autopilot per repo, for the Catalyst repos and the Other repos blocks. @req FR:reactor/board-page/settings.health.autopilot @req FR:reactor/board-page/settings.commands.repos.menu
  const cmdRepos = view ? commandRepos(view.values, known) : [];
  const { handle: ap, dialog: apDialog } = useAutopilot(host, [...read.map((r) => r.repo), ...cmdRepos], { done: (text) => say({ text }), fail: (text) => { setError(text); } });
  /** @req FR:reactor/board-page/settings.appearance */
  const pickTheme = (mode: Theme) => { setTheme(mode); saveTheme(mode); host.setTheme?.(mode); };

  if (!host.policy) return <main className="rx-set" aria-label={S.settingsTitle}><p className="rx-note">{S.sUnavailable}</p></main>;
  const blocks = view ? buildCollections(view, read, open) : [];
  const plain = plainRepos(cat, cmdRepos);
  const none = !!view && !(view.values['queue.owners'] ?? '').trim();
  const word = search.trim().toLowerCase();
  const filtering = word !== '' || show !== 'all';
  const names = view ? Object.fromEntries(parseNames(view.values['queue.names']).map(([k, n]) => [k.toLowerCase(), n])) : {};
  const icons = view ? Object.fromEntries(parseEmoji(view.values['queue.emoji']).map(([k, e]) => [k.toLowerCase(), e])) : {};

  return (
    <main className="rx-set" aria-label={S.settingsTitle}>
      <div className="rx-sc">
        <h2 className="rx-sr">{S.settingsTitle}</h2>
        {/* @req FR:reactor/board-page/settings.hint.none */}
        <p className="rx-sl"><span className="rx-saved" role="status">{toast ? S.sSaved : ''}</span></p>
        {error && <Callout tone="critical" className="rx-serr"><span className="rx-sbt">{error}</span></Callout>}
        {!view ? <p className="rx-note" role="status">{error ? '' : S.sLoading}</p> : (
          <>
            <AccountCard host={host} user={user} onDone={() => done.current()} />
            <SetupCard host={host} />
            {none && (
              <>
                <Label>{S.sFirstLabel}</Label>
                <div className="rx-card rx-first">
                  <h3><InfoLabel info={S.firstHint}>{S.firstTitle}</InfoLabel></h3>
                  <div className="rx-fa"><Button appearance="primary" onClick={() => setFirst(true)}>{S.sFirstOwner}</Button><Button onClick={() => setFirst(true)}>{S.sFirstRepo}</Button></div>
                  {first && <AddField host={host} have={(r) => isRead(view.values, r)} onAdd={(s) => void save(s.includes('/') ? addRepo(view.values, s) : addOwner(view.values, s), t('sToastAddSource', { src: s }))} onClose={() => setFirst(false)} />}
                </div>
              </>
            )}
            <Label>{S.sAppearance}</Label>
            <div className="rx-card">
              <div className="rx-srow"><span className="rx-grow">{S.sTheme}</span><ThemePicker theme={theme} onPick={pickTheme} /></div>
            </div>
            {/* @req FR:reactor/board-page/settings.repos.show @req FR:reactor/board-page/settings.repos.search */}
            <Label aside={(
              <select className="rx-show" aria-label={S.sShow} value={show} onChange={(e) => setShow(e.target.value as Show)}>
                {SHOWS.map(([id, w]) => <option key={id} value={id}>{S[w]}</option>)}
              </select>
            )}>{S.sCollections}</Label>
            <div className="rx-card">
              {blocks.length === 0 && <p className="rx-sl rx-srow">{S.sNoCollections}</p>}
              {blocks.map((b) => (
                <Collection key={b.name} block={b} blocks={blocks} view={view} host={host} save={save} word={word} show={show} filtering={filtering} names={names}
                  open={opened.includes(b.name)} onOpen={() => toggleOpen(b.name)} editing={rename === b.name ? 1 : 0} onEdited={() => setRename(null)} />
              ))}
            </div>
            <div className="rx-newp"><Button appearance="subtle" icon={<Add16Regular />} onClick={() => { const name = newCollectionName(view.values); setRename(name); if (!opened.includes(name)) toggleOpen(name); void save(addCollection(view.values, name), t('sToastNewCollection', { name })); }}>{S.sNewCollection}</Button></div>
            {host.reposGone && <GoneRepos host={host} />}
            {onLayout && (
              <>
                <Label>{S.sBoard}</Label>
                <div className="rx-card">
                  <div className="rx-srow"><span className="rx-grow"><GuideLabel /></span><LayoutPicker layout={layout} onPick={onLayout} /></div>
                </div>
              </>
            )}
            {/* Catalyst repos and Other repos are folds of the Sweep card, not sections. @req FR:reactor/board-page/settings.order */}
            <Label>{S.sSweep}</Label>
            {/* The setup of cloud runs, which a Run in pick of a collection or a repo opens. @req FR:reactor/sweep-driver/cloud.setup */}
            {host.setupCloud && <CloudSetupDialog host={host} onDone={reloadCloud} />}
            <SweepCard host={host} driver={driver} values={view.values} save={save}>
              {host.catalyst && <CatalystHealth host={host} cat={cat} loading={!catDone} names={names} icons={icons} ap={ap}
                groups={blocks.map((b) => ({ name: b.name, ...(collectionIcons(view.values)[b.name] ? { icon: collectionIcons(view.values)[b.name] } : {}), repos: b.repos.map((l) => l.repo) }))} />}
              {/* After Catalyst repos, so "Other" reads in context; it needs the Catalyst answer to know which repos it lists. */}
              {host.catalyst && <Fold id="commands" label={S.sNonCatalyst} show={S.sCommandsShow} hide={S.sCommandsHide} summary={commandsSummary(cat, plain.length, plain.filter((r) => ap.off(r)).length)} testid="commands-summary"><CommandsBlock host={host} values={view.values} save={save} cat={cat} loading={!catDone} repos={cmdRepos} file={view.file} ap={ap} names={names} /></Fold>}
            </SweepCard>
            {host.agents && <><Label>{S.agTitle}</Label><AgentsCard host={host} collections={blocks.map((b) => b.name)} repos={[...new Set(blocks.flatMap((b) => b.repos.map((l) => l.repo)))]} /></>}
            {(host.openLog || host.revealLog) && <><Label>{S.sLog}</Label><LogCard host={host} /></>}
            <About host={host} />
            {apDialog}
          </>
        )}
      </div>
      <div className="rx-toast" role="status" aria-live="polite">
        {toast && <div>{toast.text}{toast.undo && <Button size="small" appearance="transparent" onClick={() => { toast.undo!(); }}>{S.undo}</Button>}</div>}
      </div>
    </main>
  );
}

/** A section label above a card. */
/**
 * The repos Reactor can no longer see wait here, quietly, with one click to put each back; a repo that moved shows its new name. Hidden when empty.
 * @req FR:reactor/github-connection/read.gone.readd
 */
function GoneRepos({ host }: { host: QueueHost }) {
  const [v, setV] = useState<GoneView>();
  const [err, setErr] = useState('');
  const [ask, setAsk] = useState('');
  useEffect(() => { let live = true; host.reposGone?.().then((x) => { if (live) setV(x); }, () => undefined); return () => { live = false; }; }, [host]);
  if (!v || (!v.gone.length && !v.moved.length)) return null;
  return (
    <section aria-label={S.sGoneTitle} data-testid="gone-repos">
      <Label>{S.sGoneTitle}</Label>
      <div className="rx-card">
        {v.gone.map((g) => (
          <div key={g.repo} className="rx-srow"><span className="rx-grow"><span className="rx-m">{g.repo}</span> <span className="rx-sl">{S.sGoneCause}</span></span>
            <Button size="small" appearance="subtle" aria-label={t('sGoneCheckOne', { repo: g.repo })} onClick={() => { setErr(''); host.repoReadd?.(g.repo).then(setV, (e: unknown) => setErr(errorText(e))); }}>{S.sGoneCheck}</Button>
            <Button size="small" appearance="subtle" aria-label={t('sGoneRemoveOne', { repo: g.repo })} onClick={() => setAsk(g.repo)}>{S.sGoneRemove}</Button></div>
        ))}
        {ask && (
          <ConfirmPopover title={t('sGoneRemoveTitle', { repo: ask })} onCancel={() => setAsk('')} actions={<><Button appearance="primary" onClick={() => { const repo = ask; setAsk(''); setErr(''); host.repoRemove?.(repo).then(setV, (e: unknown) => setErr(errorText(e))); }}>{S.sGoneRemove}</Button><Button onClick={() => setAsk('')}>{S.cancel}</Button></>}>{S.sGoneRemoveBody}</ConfirmPopover>
        )}
        {v.moved.map((m) => <div key={m.from} className="rx-srow"><span className="rx-grow"><span className="rx-m">{m.from}</span> <span className="rx-sl">{t('sGoneNow', { to: m.to })}</span></span></div>)}
        <Fail id="gone-readd" text={err} />
      </div>
    </section>
  );
}

function Label({ children, aside }: { children: string; aside?: React.ReactNode }) {
  return <div className="rx-lab"><h3>{children}</h3>{aside}</div>;
}


/** The Theme choice: System, Light, or Dark. */
function ThemePicker({ theme, onPick }: { theme: Theme; onPick: (m: Theme) => void }) {
  return <PrimaryToggle label={S.sTheme} value={theme} onPick={onPick} items={[['system', S.sThemeSystem, <Desktop16Regular />], ['light', S.sThemeLight, <WeatherSunny16Regular />], ['dark', S.sThemeDark, <WeatherMoon16Regular />]] as const} />;
}

/**
 * The Board groups choice: Layered or Flat, as the same segmented control as Theme.
 * @req FR:reactor/board-page/settings.layout
 */
function LayoutPicker({ layout, onPick }: { layout: 'layered' | 'flat'; onPick: (l: 'layered' | 'flat') => void }) {
  return <PrimaryToggle label={S.sLayout} value={layout} onPick={onPick} items={[['layered', S.sLayoutLayered], ['flat', S.sLayoutFlat]] as const} />;
}

/**
 * The Logs section: one quiet row labeled Diagnostics, with its helper in an info tip, and a button that opens the app log in the default app and one that shows the file in the system file manager. It lists no entries.
 * @req FR:reactor/board-page/settings.log
 */
function LogCard({ host }: { host: SettingsHost }) {
  const where = (host.platform ?? detectPlatform()) === 'darwin' ? S.sLogFinder : (host.platform ?? detectPlatform()) === 'win32' ? S.sLogExplorer : S.sLogFolder;
  return (
    <div className="rx-card">
      <div className="rx-srow"><span className="rx-grow"><InfoLabel info={S.sLogInfo}>{S.sLogRow}</InfoLabel></span>
        {host.openLog && <Button size="small" onClick={() => void host.openLog?.()}>{S.sLogOpen}</Button>}
        {host.revealLog && <Button size="small" onClick={() => void host.revealLog?.()}>{t('sLogReveal', { where })}</Button>}
      </div>
    </div>
  );
}

/**
 * The About block: a dark hero card with the lockup, an accent bar, the headline, the line, and the copyright, all on one left edge. It has no section label, no links, and names no file.
 * @req FR:reactor/board-page/settings.about
 * @req FR:reactor/board-page/settings.about.logo
 * @req FR:reactor/board-page/settings.about.ribbons
 * @req FR:reactor/board-page/settings.about.version
 * @req FR:reactor/board-page/settings.about.scale
 * @req FR:reactor/board-page/settings.about.align
 * @req FR:reactor/board-page/settings.about.themed
 * @req FR:reactor/board-page/settings.about.tone
 * @req FR:reactor/board-page/settings.about.oneline
 */
function About({ host }: { host: SettingsHost }) {
  return (
    <section className="rx-about" aria-label={S.sAboutTitle}>
      <div className="rx-acard">
        <Ribbons />
        <div className="rx-lockup">
          <ReactorMark className="rx-mark" />
          <div className="rx-lt">
            <p className="rx-asuite">{S.sAboutSuiteName}</p>
            <div className="rx-arow">
              <p className="rx-aname">{S.title}</p>
              {host.version && <p className="rx-aver">{t('sAboutVersion', { version: host.version })}</p>}
            </div>
          </div>
        </div>
        <p className="rx-ahead">{S.sAboutHeadline}</p>
        <p className="rx-atag">{S.sAboutTagline}</p>
        <p className="rx-acopy">{t('sAboutCopyright', { year: String(new Date().getFullYear()) })}</p>
      </div>
    </section>
  );
}

/** The tri-state switch of a collection: on, off, or mixed. */
function Tri({ state, label, onClick }: { state: 'on' | 'off' | 'mixed'; label: string; onClick: () => void }) {
  return <button type="button" role="switch" className="rx-tri" data-state={state} aria-checked={state === 'mixed' ? 'mixed' : state === 'on'} aria-label={label} title={label} onClick={onClick}><i /></button>;
}

/**
 * Text that edits in place: click it, F2, or Enter; `Enter` or leaving the field saves, `Esc` cancels, empty text reverts.
 * @req FR:reactor/board-page/settings.structure.name
 * @req FR:reactor/board-page/settings.repos.name
 * @req FR:reactor/board-page/settings.includes.edit
 */
function Editable({ value, label, buttonLabel, onCommit, startKey = 0, className, allowEmpty, onStart }: { value: string; label: string; buttonLabel: string; onCommit: (v: string) => void; startKey?: number; className?: string; allowEmpty?: boolean; onStart?: () => void }) {
  const [on, setOn] = useState(false);
  const [text, setText] = useState(value);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (startKey > 0) { setText(value); setOn(true); } }, [startKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const begin = () => { setText(value); setOn(true); onStart?.(); };
  const finish = (commit: boolean) => { setOn(false); const next = text.trim(); if (commit && next !== value && (next !== '' || allowEmpty)) onCommit(next); else setText(value); setTimeout(() => btn.current?.focus(), 0); };
  if (!on) return <button ref={btn} type="button" className={`rx-ed ${className ?? ''}`} aria-label={buttonLabel} title={buttonLabel} onClick={begin} onKeyDown={(e) => { if (e.key === 'F2') { e.preventDefault(); begin(); } }}>{value}</button>;
  return (
    <Input autoFocus size="small" className="rx-edi" aria-label={label} value={text} onChange={(_, d) => setText(d.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => { if (on) finish(true); }}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); } }} />
  );
}

/** The name a repo shows: the saved display name, else the repo name. */
const displayName = (repo: string, names: Record<string, string>) => names[repo.toLowerCase()] ?? baseName(repo);

/**
 * One collection: a header of chevron, icon, name, count, repo emoji, Show on board, and a menu; and its repos when it is open.
 * A click anywhere on the header opens or closes it. The repos sort when the collection opens or the view changes (shown first, then open count, then name), never while it is open.
 * @req FR:reactor/board-page/settings.structure
 * @req FR:reactor/board-page/settings.structure.name
 * @req FR:reactor/board-page/settings.structure.collapse
 * @req FR:reactor/board-page/settings.structure.row
 * @req FR:reactor/board-page/settings.structure.strip
 * @req FR:reactor/board-page/settings.structure.icon
 * @req FR:reactor/board-page/settings.structure.show
 * @req FR:reactor/board-page/settings.structure.order
 * @req FR:reactor/board-page/settings.structure.strip
 * @req FR:reactor/board-page/settings.align
 * @req FR:reactor/board-page/settings.structure.remove
 * @req FR:reactor/board-page/settings.repos.order
 * @req FR:reactor/board-page/settings.edit
 */
function Collection({ block, blocks, view, host, save, word, show, filtering, names, open, onOpen, editing, onEdited }: { block: CollectionBlock; blocks: CollectionBlock[]; view: PolicyView; host: SettingsHost; save: Save; word: string; show: Show; filtering: boolean; names: Record<string, string>; open: boolean; onOpen: () => void; editing: number; onEdited: () => void }) {
  const [nameKey, setNameKey] = useState(0);
  const [iconKey, setIconKey] = useState(0);
  const [rules, setRules] = useState(false);
  const v = view.values;
  const nameHit = word !== '' && block.name.toLowerCase().includes(word);
  const filtered = block.repos.filter((l) => (show === 'all' || (show === 'included' ? l.included : !l.included)) && (!word || nameHit || l.repo.toLowerCase().includes(word) || (names[l.repo.toLowerCase()] ?? '').toLowerCase().includes(word)));
  const expanded = open || (word !== '' && filtered.length > 0);

  // The order is taken when the collection opens, the view changes, a repo comes or goes, or the counts first arrive; a switch or a rename moves nothing until then.
  const namesRef = useRef(names);
  namesRef.current = names;
  const sort = () => [...block.repos].sort((a, b) => Number(b.included) - Number(a.included) || b.open - a.open
    || displayName(a.repo, namesRef.current).toLowerCase().localeCompare(displayName(b.repo, namesRef.current).toLowerCase())).map((l) => l.repo);
  const [order, setOrder] = useState<string[]>(sort);
  const sig = block.repos.map((l) => l.repo).join('|');
  const counted = block.repos.some((l) => l.open > 0);
  useEffect(() => { setOrder(sort()); }, [expanded, show, word, sig, counted]); // eslint-disable-line react-hooks/exhaustive-deps
  // Closing a collection closes its Includes. @req FR:reactor/board-page/settings.structure.row
  useEffect(() => { if (!expanded) setRules(false); }, [expanded]);

  if (filtering && filtered.length === 0 && !(nameHit && show === 'all')) return null;
  const rank = (r: string) => { const i = order.indexOf(r); return i < 0 ? order.length : i; };
  const shown = [...filtered].sort((a, b) => rank(a.repo) - rank(b.repo));
  const explicit = block.explicit;
  const named = blocks.filter((b) => b.explicit);
  const at = named.findIndex((b) => b.name === block.name);
  const icon = collectionIcons(v)[block.name];
  const state = boardState(block);
  const strip = [...block.repos].sort((a, b) => rank(a.repo) - rank(b.repo)).slice(0, 6).map((l) => ({ repo: l.repo, icon: l.emoji ?? repoIconOf(l.repo), off: !l.included }));
  const others = blocks.filter((b) => b.name !== block.name);
  const edit = () => { if (!expanded) onOpen(); setRules(true); };
  return (
    <section className="rx-proj" aria-label={block.name} data-collection={block.name} data-open={expanded || undefined}>
      <div className="rx-srow rx-ph" onClick={(e) => { if (!(e.target as HTMLElement).closest('button:not(.rx-chev2), input, [role=switch], [role=menuitem]')) onOpen(); }}>
        <button type="button" className="rx-chev2" aria-expanded={expanded} aria-label={t(expanded ? 'sCollapse' : 'sExpand', { name: block.name })}><ChevronRight16Regular /></button>
        <IconPicker repo={block.name} value={icon} auto={DEFAULT_COLLECTION_ICON} openKey={iconKey} onPick={(e) => save(setCollectionIcon(v, block.name, e), t('sToastIcon', { repo: block.name }))} />
        <Editable className="rx-pn" value={block.name} label={t('sCollectionName', { name: block.name })} buttonLabel={t('sCollectionRename', { name: block.name })} startKey={nameKey + editing}
          onCommit={(to) => { onEdited(); void save(renameCollection(v, block.name, to), t('sToastRenameCollection', { name: block.name, to })); }} />
        {/* @req FR:reactor/board-page/settings.structure.count */}
        <span className="rx-m">{(() => { const n = block.repos.filter((l) => l.included).length; return block.repos.length === 1 ? t('sRepoCountOfOne', { n }) : t('sRepoCountOf', { n, total: block.repos.length }); })()}</span>
        {host.preflight && <RunInState host={host} values={v} scope="collection" name={block.name} repos={block.repos.map((l) => l.repo)} />}
        <span className="rx-grow rx-strip" aria-hidden>{strip.map((x) => <span key={x.repo} className="rx-sc1" data-off={x.off || undefined}><RepoIcon value={x.icon} /></span>)}</span>
        <Tri state={state} label={t('sShowOnBoard', { name: block.name })} onClick={() => void save(setIncludedMany(v, block.repos.map((l) => l.repo), state !== 'on'), t(state === 'on' ? 'sToastHidden' : 'sToastShown', { name: block.name }))} />
        <Menu>
          <MenuTrigger disableButtonEnhancement><Button size="small" appearance="subtle" className="rx-mb" icon={<MoreHorizontal16Regular />} aria-label={t('sMoreFor', { name: block.name })} /></MenuTrigger>
          <MenuPopover>
            <MenuList>
              <MenuItem icon={<Rename16Regular />} onClick={() => setNameKey((k) => k + 1)}>{S.sRename}</MenuItem>
              <MenuItem icon={<Emoji16Regular />} onClick={() => setIconKey((k) => k + 1)}>{S.sChangeIcon}</MenuItem>
              {explicit && <MenuItem icon={<ArrowUp16Regular />} disabled={at <= 0} onClick={() => void save(moveCollection(v, block.name, -1), t('sToastMove', { name: block.name }))}>{S.sMoveUpItem}</MenuItem>}
              {explicit && <MenuItem icon={<ArrowDown16Regular />} disabled={at < 0 || at >= named.length - 1} onClick={() => void save(moveCollection(v, block.name, 1), t('sToastMove', { name: block.name }))}>{S.sMoveDownItem}</MenuItem>}
              <MenuItem icon={<TextBulletListLtr16Regular />} onClick={edit}>{S.sIncludesEdit}</MenuItem>
              {host.preflight && <RunInItem values={v} save={save} scope="collection" name={block.name} repos={block.repos.map((l) => l.repo)} />}
              <MenuDivider />
              {explicit
                ? <MenuItem icon={<Delete16Regular />} onClick={() => void save(removeCollection(v, block.name), t('sToastRemoveCollection', { name: block.name }))}>{S.sDeleteCollection}</MenuItem>
                : <MenuItem icon={<Delete16Regular />} disabled={block.sources.length === 0} onClick={() => void save(block.sources.reduce<Values>((p, s) => ({ ...p, ...dropSource({ ...v, ...p }, s) }), {}), t('sToastRemoveOwner', { name: block.name }))}>{S.sRemove}</MenuItem>}
            </MenuList>
          </MenuPopover>
        </Menu>
      </div>
      {rules && expanded && <Includes block={block} values={v} save={save} host={host} onClose={() => setRules(false)} />}
      {expanded && (
        <div className="rx-kids">
          {shown.map((l) => <RepoRow key={l.repo} line={l} values={v} names={names} save={save} host={host} from={block.name} others={others} />)}
          {shown.length === 0 && <p className="rx-sl rx-srow">{block.sources.length ? S.sNoRepos : S.sIncludesEmpty}</p>}
        </div>
      )}
    </section>
  );
}

/**
 * The Includes of a collection: the owners, repos, and wildcard entries that feed it. One field adds, a click edits, a button removes.
 * @req FR:reactor/board-page/settings.includes
 * @req FR:reactor/board-page/settings.includes.add
 * @req FR:reactor/board-page/settings.includes.wildcard
 * @req FR:reactor/board-page/settings.includes.duplicate
 * @req FR:reactor/board-page/settings.includes.edit
 * @req FR:reactor/board-page/settings.includes.close
 * @req FR:reactor/board-page/settings.includes.remove
 */
function Includes({ block, values, save, host, onClose }: { block: CollectionBlock; values: Values; save: Save; host: SettingsHost; onClose: () => void }) {
  const [dup, setDup] = useState('');
  const has = (tok: string) => block.sources.some((s) => same(s, tok));
  return (
    <div className="rx-rules" role="group" aria-label={S.sIncludes} onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
      <div className="rx-rh">
        <h4><InfoLabel info={S.sIncludesHint}>{S.sIncludes}</InfoLabel></h4>
        <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label={S.sIncludesClose} title={S.sIncludesClose} onClick={onClose} />
      </div>
      <AddField host={host} compact have={has} duplicate={S.sIncludesDuplicate} label={S.sIncludesAdd} placeholder={S.sIncludesPlaceholder} addLabel={S.sIncludesAddButton}
        onAdd={(tok) => { setDup(''); void save(addSource(values, block.name, tok), t('sToastRuleAdd', { rule: tok, name: block.name })); }} />
      <ul className="rx-ents">
        {block.sources.map((s) => (
          <li key={s} className="rx-ent">
            <Editable value={s} label={t('sIncludeEntryName', { rule: s })} buttonLabel={t('sIncludeEntry', { rule: s })} onStart={() => setDup('')}
              onCommit={(to) => { if (block.sources.some((x) => same(x, to) && !same(x, s))) { setDup(s); return; } setDup(''); void save(editSource(values, block.name, s, to), t('sToastRuleEdit', { from: s, to, name: block.name })); }} />
            {dup === s && <span className="rx-err" role="alert"><StatusIcon tone="critical" />{S.sIncludesDuplicate}</span>}
            <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label={t('sRemoveRule', { rule: s })} onClick={() => void save(removeSource(values, block.name, s), t('sToastRuleRemove', { rule: s, name: block.name }))} />
          </li>
        ))}
        {block.sources.length === 0 && <li className="rx-hint">{S.sIncludesEmpty}</li>}
      </ul>
    </div>
  );
}

/**
 * One repo: icon, editable name, `owner/repo`, open count, Include, and a menu, each in its own column. Autopilot lives in the Catalyst repos and Other repos blocks, not here.
 * @req FR:reactor/board-page/settings.repos
 * @req FR:reactor/board-page/settings.repos.columns
 * @req FR:reactor/board-page/settings.repos.name
 * @req FR:reactor/board-page/settings.repos.include
 * @req FR:reactor/board-page/settings.health.autopilot
 * @req FR:reactor/board-page/settings.repos.count
 * @req FR:reactor/board-page/settings.repos.remove
 * @req FR:reactor/board-page/settings.repos.remove.owner
 * @req FR:reactor/board-page/settings.structure.move
 * @req FR:reactor/board-page/settings.menus
 */
function RepoRow({ line: l, values, names, save, host, from, others }: { line: RepoLine; values: Values; names: Record<string, string>; save: Save; host: SettingsHost; from: string; others: CollectionBlock[] }) {
  const [nameKey, setNameKey] = useState(0);
  const [iconKey, setIconKey] = useState(0);
  const name = displayName(l.repo, names);
  const auto = repoIcon(l.repo);
  return (
    <div className="rx-srow rx-rr" data-off={!l.included || undefined}>
      <IconPicker repo={l.repo} value={l.emoji} auto={auto} openKey={iconKey} onPick={(e) => save(setEmoji(values, l.repo, e), e ? t('sToastIcon', { repo: name }) : t('sToastIconDefault', { repo: name }))} />
      <div className="rx-c1">
        <Editable value={name} allowEmpty label={t('sRepoName', { repo: l.repo })} buttonLabel={t('sRepoRename', { repo: l.repo })} startKey={nameKey}
          onCommit={(to) => void save(setName(values, l.repo, to || null), to ? t('sToastName', { repo: baseName(l.repo), name: to }) : t('sToastNameAuto', { repo: baseName(l.repo) }))} />
        {/* The place shows only when it differs from the collection. @req FR:reactor/sweep-driver/cloud.settings.scope */}
        {host.preflight && <RunInState host={host} values={values} scope="repo" name={l.repo} collection={from} />}
      </div>
      <span className="rx-m rx-c2" title={l.repo}>{l.repo}</span>
      <span className="rx-m rx-c3">{l.open > 0 ? t('sOpenCount', { n: l.open }) : ''}</span>
      <Switch checked={l.included} aria-label={`${S.sInclude} ${l.repo}`} className="rx-sw"
        onChange={(_, d) => void save(setIncluded(values, l.repo, d.checked), d.checked ? t('sToastIncluded', { repo: name }) : t('sToastExcluded', { repo: name, prs: prs(l.open) }))} />
      <Menu>
        <MenuTrigger disableButtonEnhancement><Button size="small" appearance="subtle" className="rx-mb" icon={<MoreHorizontal16Regular />} aria-label={t('sMoreFor', { name: l.repo })} /></MenuTrigger>
        <MenuPopover>
          <MenuList>
            <MenuItem icon={<Rename16Regular />} onClick={() => setNameKey((k) => k + 1)}>{S.sRename}</MenuItem>
            <MenuItem icon={<Emoji16Regular />} onClick={() => setIconKey((k) => k + 1)}>{S.sChangeIcon}</MenuItem>
            <Menu>
              <MenuTrigger disableButtonEnhancement><MenuItem icon={<FolderArrowRight16Regular />}>{S.sMoveToCollection}</MenuItem></MenuTrigger>
              <MenuPopover>
                <MenuList>
                  {others.map((b) => <MenuItem key={b.name} icon={<Folder16Regular />} onClick={() => void save(moveSource(values, l.repo, from, b.name), t('sToastMoveSource', { src: name, collection: b.name }))}>{b.name}</MenuItem>)}
                  <MenuDivider />
                  <MenuItem icon={<Add16Regular />} onClick={() => void save(moveToNewCollection(values, l.repo, from), t('sToastMoveSource', { src: name, collection: S.sNewCollection }))}>{S.sNewCollectionItem}</MenuItem>
                </MenuList>
              </MenuPopover>
            </Menu>
            {host.preflight && <RunInItem values={values} save={save} scope="repo" name={l.repo} />}
            {host.preflight && <CloudCheckItem host={host} repo={l.repo} />}
            <MenuItem icon={<Open16Regular />} onClick={() => host.open(`https://github.com/${l.repo}`, { external: true })}>{S.sOpenOnGitHub}</MenuItem>
            <MenuDivider />
            <MenuItem icon={<Delete16Regular />} disabled={!l.byHand} onClick={() => { const patch = removeRepo(values, l.repo); if (patch) void save(patch, t('sToastRemoveRepo', { repo: name })); }}>{l.byHand ? S.sRemove : S.sRemoveAccount}</MenuItem>
          </MenuList>
        </MenuPopover>
      </Menu>
    </div>
  );
}

/**
 * The add field: one input that searches GitHub, or takes an owner, an `owner/repo`, or a wildcard. Each result has an Add button.
 * An entry that is already there shows the `duplicate` text under the field and saves nothing.
 * @req FR:reactor/board-page/settings.repos.add
 * @req FR:reactor/board-page/settings.includes.add
 * @req FR:reactor/board-page/settings.includes.duplicate
 */
function AddField({ host, have, onAdd, onClose, compact, duplicate = S.sAdded, label = S.sAddSourceLabel, placeholder = S.sAddSourceLabel, addLabel = S.sAddButton }: { host: QueueHost; have: (entry: string) => boolean; onAdd: (src: string) => void; onClose?: () => void; compact?: boolean; duplicate?: string; label?: string; placeholder?: string; addLabel?: string }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<string[] | null>(null);
  const [dup, setDup] = useState(false);
  const word = q.trim();
  const typed = /^[\w.*-]+(\/[\w.*-]+)?$/.test(word) ? word : null;
  const searchable = word.length >= 2 && !word.includes('*') && !word.includes('/') && !!host.searchRepos;
  useEffect(() => {
    if (!searchable) { setFound(null); return; }
    setFound(null);
    let live = true;
    const id = setTimeout(() => { host.searchRepos!(word).then((r) => { if (live) setFound(r); }).catch(() => { if (live) setFound([]); }); }, 250);
    return () => { live = false; clearTimeout(id); };
  }, [word, searchable, host]);
  const results = [...(typed ? [typed] : []), ...(found ?? [])].filter((r, i, all) => all.findIndex((x) => same(x, r)) === i);
  const pick = (r: string) => { if (have(r)) { setDup(true); return; } setDup(false); onAdd(r); setQ(''); };
  return (
    <div className={compact ? 'rx-addp rx-inl' : 'rx-addp'} onKeyDown={(e) => { if (e.key === 'Escape' && !compact && onClose) { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
      <div className="rx-ai">
        <Input autoFocus aria-label={label} aria-invalid={dup || undefined} placeholder={placeholder} value={q} className={dup ? 'rx-bad' : undefined}
          onChange={(_, d) => { setQ(d.value); setDup(false); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && typed) { e.preventDefault(); pick(typed); } }} />
        {!compact && onClose && <Button appearance="subtle" aria-label={S.keysClose} icon={<Dismiss16Regular />} onClick={onClose} />}
      </div>
      {dup && <span className="rx-err" role="alert"><StatusIcon tone="critical" />{duplicate}</span>}
      <ul className="rx-res">
        {searchable && found === null && <li className="rx-m" role="status"><ArrowClockwise16Regular /> {S.sAddRepoSearching}</li>}
        {searchable && found?.length === 0 && !typed && <li className="rx-m">{S.sAddRepoNone}</li>}
        {results.map((r) => (
          <li key={r}><span>{r}</span>{!r.includes('/') && !r.includes('*') && <span className="rx-m">{S.sAddOwnerHint}</span>}
            {have(r) ? <span className="rx-m rx-pad">{S.sAdded}</span> : <Button size="small" aria-label={`${addLabel} ${r}`} onClick={() => pick(r)}>{S.sAddButton}</Button>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The Groups label: its balloon says what Layered and Flat do, and links to the groups guide.
 * @req FR:reactor/board-page/settings.layout
 * @req FR:reactor/board-page/settings.layout.guide
 */
function GuideLabel() {
  const guide = useGuide();
  return <InfoLabel info={S.sLayoutHint} {...(guide ? { more: { label: S.gGuideOpen, onClick: () => guide() } } : {})}>{S.sLayout}</InfoLabel>;
}
