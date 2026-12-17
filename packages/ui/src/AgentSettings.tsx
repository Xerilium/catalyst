/**
 * The Settings blocks that concern agents and Catalyst: the sweep manager details, the Catalyst repo health, and the commands of each repo that does not use Catalyst.
 * Each block folds behind a row with its own chevron and a one-line summary, inside the Sweep card.
 */
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDownload16Regular, Bot16Regular, Button, CheckmarkCircle16Regular, Circle16Regular, Warning16Regular, ChevronRight16Regular, Combobox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dismiss16Regular, Edit16Regular, Folder16Regular, InfoLabel, Input, Link, MessageBar, MessageBarActions, MessageBarBody, Option, OptionGroup, Play16Regular, ProgressBar, Skeleton, SkeletonItem } from './genesis';
import { COMMAND_STEPS, REPO_COMMANDS_KEY, fallbackCommand, parseRepoCommands, stringifyRepoCommands, type CommandStep } from '@xerilium/catalyst-queue/commands';
import { cleanVersion, isBehind } from '@xerilium/catalyst-queue/versions';
import type { AutopilotView, BranchMode, CatalystPr, CatalystPrFailure, CatalystView, CommandSource, CommandSuggestion, CommandsView, ManagerView, Pm, PmView, QueueHost } from './host';
import type { Values } from './policy';
import { S, t } from './strings';
import { DEFAULT_COLLECTION_ICON, Emo, RepoIcon } from './icons';
import { repoIcon } from './emoji';

type Save = (patch: Values, text: string) => Promise<void>;
const STEP_LABEL: Record<CommandStep, 'sCmdSweep' | 'sCmdReview' | 'sCmdUpdate'> = { sweep: 'sCmdSweep', review: 'sCmdReview', update: 'sCmdUpdate' };
const fail = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** A name with spaces around each `/`. @req FR:reactor/board-page/settings.catalyst.align */
export const spaced = (name: string): string => name.replaceAll(/\s*\/\s*/g, ' / ');
const SUGGESTS = 200;

/** The source headers, in the order they show. */
const SOURCES: [CommandSource, 'sCmdGroupRepo' | 'sCmdGroupUser' | 'sCmdGroupPlugin' | 'sCmdGroupBuiltIn'][] = [['repo', 'sCmdGroupRepo'], ['user', 'sCmdGroupUser'], ['plugin', 'sCmdGroupPlugin'], ['builtin', 'sCmdGroupBuiltIn']];
/** One option: its name, and the platform that has it when Reactor cannot run that platform yet. */
type Item = { name: string; off?: string };
type Groups = { source: CommandSource; label: string; items: Item[] }[];

/**
 * The options of one repo under a header for each source: the repo's own first, then the owner's, the plugins, and the built-ins.
 * A name shows once, under the first source that has it, and the platforms Reactor runs come first, so a name it can run wins; a source with no option has no header.
 * `cannot` maps the id of each platform Reactor cannot run yet to its name.
 * @req FR:reactor/board-page/settings.commands.suggest.source
 * @req FR:reactor/board-page/settings.commands.suggest.platform
 */
export function groupCommands(global: CommandSuggestion[], repo: CommandSuggestion[] = [], cannot: Record<string, string> = {}): Groups {
  const seen = new Set<string>();
  const runs = (c: CommandSuggestion) => !c.platform || !cannot[c.platform];
  const all = [...repo, ...global].sort((a, b) => Number(runs(b)) - Number(runs(a)));
  return SOURCES.map(([source, key]) => ({ source, label: S[key], items: all.filter((c) => c.source === source && !seen.has(c.name) && !!seen.add(c.name)).map((c) => ({ name: c.name, ...(c.platform && cannot[c.platform] ? { off: cannot[c.platform] } : {}) })) })).filter((g) => g.items.length > 0);
}

/**
 * One command field: a combobox of the commands the owner has, under their source, that also takes free text. Leaving the field or picking a command saves.
 * Tab and blur keep the typed text even when an option is highlighted; only Enter or a click picks an option.
 * @req FR:reactor/board-page/settings.commands.suggest.free
 */
function CommandField({ repo, step, saved, place, tip, groups, onSave }: { repo: string; step: CommandStep; saved: string; place: string; tip: string; groups: Groups; onSave: (text: string) => void }) {
  const [text, setText] = useState(saved);
  const now = useRef(saved);
  now.current = text;
  useEffect(() => setText(saved), [saved]);
  const word = text.trim().toLowerCase();
  let left = SUGGESTS;
  const shown = groups.map((g) => { const items = g.items.filter((o) => !word || o.name.toLowerCase().includes(word)).slice(0, Math.max(0, left)); left -= items.length; return { ...g, items }; }).filter((g) => g.items.length > 0);
  return (
    <label className="rx-cmdf" title={tip} onBlur={() => onSave(now.current)}>
      <span className="rx-m">{S[STEP_LABEL[step]]}</span>
      <Combobox freeform size="small" listbox={{ className: 'rx-cmdlb' }} aria-label={`${S[STEP_LABEL[step]]}, ${repo}`} placeholder={place} value={text} selectedOptions={[]}
        onChange={(e) => setText(e.target.value)}
        onOptionSelect={(e, d) => {
          // Fluent picks the highlighted option on Tab; a key other than Enter keeps the typed text.
          if ('key' in e && e.key !== 'Enter') return;
          const v = d.optionValue ?? ''; setText(v); now.current = v; onSave(v);
        }}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.defaultPrevented) onSave(now.current); }}>
        {shown.map((g) => (
          <OptionGroup key={g.source} label={g.label}>
            {g.items.map((o) => <Option key={o.name} value={o.name} text={o.name}>{o.name}{o.off && <span className="rx-otag" title={t('sCmdNoRunnerTip', { platform: o.off })}>{S.sCmdNoRunner}</span>}</Option>)}
          </OptionGroup>
        ))}
      </Combobox>
    </label>
  );
}

/** The state of one install or upgrade run. */
type Run = { state: 'busy' } | { state: 'done'; pr: CatalystPr } | { state: 'open'; pr: { number: number; url: string } } | { state: 'branch'; branch: string } | { state: 'error'; message: string; details?: string };

/**
 * A failure as a run state: the open PR of a leftover branch is the result, and a branch with no PR offers its two ways on.
 * @req FR:reactor/board-page/settings.pr.branch
 */
const failed = (e: unknown): Run => {
  const x = (e ?? {}) as Partial<CatalystPrFailure>;
  if (x.code === 'pr-open' && x.pr) return { state: 'open', pr: x.pr };
  if (x.code === 'branch-exists' && x.branch) return { state: 'branch', branch: x.branch };
  return { state: 'error', message: fail(e), ...(typeof x.details === 'string' && x.details ? { details: x.details } : {}) };
};

/**
 * What an install or upgrade is doing or did: the progress text over a full-width bar, the PR link, the choices for a leftover branch, or the failure in short words with the raw output behind Show details.
 * @req FR:reactor/board-page/settings.pr
 * @req FR:reactor/board-page/settings.pr.error
 * @req FR:reactor/board-page/settings.pr.branch
 */
function PrRun({ run, host, busy, done, failure, onRetry, onBranch, className = '', children }: { run?: Run; host: QueueHost; busy: string; done: string; failure: (reason: string) => string; onRetry: () => void; onBranch: (mode: BranchMode) => void; className?: string; /** Shown under the link when done. */ children?: ReactNode }) {
  const [more, setMore] = useState(false);
  const id = useId();
  if (!run) return null;
  const link = (url: string, text: string) => <Link href={url} onClick={(e) => { e.preventDefault(); host.open(url, { external: true }); }}>{text}</Link>;
  if (run.state === 'busy') return <div className={`rx-prun ${className}`} role="status" aria-live="polite"><p className="rx-m rx-progt">{busy}</p><ProgressBar /></div>;
  if (run.state === 'done') return <div className={className}><p className="rx-m" role="status">{done} {link(run.pr.url, S.sInstalledLink)}</p>{children}</div>;
  if (run.state === 'open') return <p className={`rx-m ${className}`} role="status">{S.sBranchPrOpen} {link(run.pr.url, t('sBranchPrLink', { n: run.pr.number }))}</p>;
  if (run.state === 'branch') {
    return (
      <div className={`rx-brn ${className}`}>
        <p className="rx-m" role="status">{t('sBranchNoPr', { branch: run.branch })}</p>
        <span className="rx-pfa"><Button size="small" appearance="primary" onClick={() => onBranch('reuse')}>{S.sBranchOpenPr}</Button><Button size="small" onClick={() => onBranch('new')}>{S.sBranchRestart}</Button></span>
      </div>
    );
  }
  return (
    <div className={`rx-prerr ${className}`}>
      <MessageBar intent="error" role="alert">
        <MessageBarBody>{failure(run.message)}</MessageBarBody>
        <MessageBarActions>
          {run.details && <Button size="small" appearance="transparent" aria-expanded={more} aria-controls={id} onClick={() => setMore(!more)}>{more ? S.sDetailsHide : S.sDetailsShow}</Button>}
          <Button size="small" onClick={onRetry}>{S.sUpgradeRetry}</Button>
        </MessageBarActions>
      </MessageBar>
      {more && run.details && <pre id={id} className="rx-det">{run.details}</pre>}
    </div>
  );
}

/**
 * What the label sync did, under the pull request link: each failed label with its reason, or why it did not run.
 * @req FR:reactor/board-page/settings.health.install.labels
 */
function LabelsNote({ labels }: { labels: CatalystPr['labels'] }) {
  if (!labels) return null;
  if (!labels.applied) return <p className="rx-m rx-vbehind" role="status">{t('sInstallLabelsSkipped', { reason: labels.note ?? '' })}</p>;
  if (labels.failed.length === 0) return <p className="rx-m" role="status">{S.sInstallLabelsDone}</p>;
  return (
    <MessageBar intent="warning" role="status">
      <MessageBarBody>
        {t('sInstallLabelsFailed', { n: labels.failed.length })}
        <ul className="rx-pfl rx-lblf">{labels.failed.map((f) => <li key={f.label} className="rx-pfr"><span className="rx-pfi" aria-hidden><Dismiss16Regular /></span><span><b>{f.label}</b> <span className="rx-m">{f.reason}</span></span></li>)}</ul>
      </MessageBarBody>
    </MessageBar>
  );
}

/** The open folds of the Sweep card, kept across visits. */
const FOLDS = 'reactor.settings.folds';
const readFolds = (): Record<string, boolean> => { try { const x: unknown = JSON.parse(localStorage.getItem(FOLDS) ?? '{}'); return x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, boolean> : {}; } catch { return {}; } };

/**
 * One fold of the Sweep card: a row with its own chevron, its label, and a one-line summary, then its block nested at the shared indent when open.
 * A click anywhere on the row opens or closes it, and the choice is kept.
 * @req FR:reactor/sweep-driver/settings.card.fold
 * @req FR:reactor/board-page/settings.nest
 */
export function Fold({ id, label, title, show, hide, summary, testid, children, open: start = false }: { id: string; label: string; /** The label, with an info icon when it has one. */ title?: ReactNode; show: string; hide: string; summary?: ReactNode; testid?: string; children: ReactNode; /** Open by default. */ open?: boolean }) {
  const [open, setOpen] = useState(() => readFolds()[id] ?? start);
  const toggle = () => setOpen((o) => { const next = !o; try { localStorage.setItem(FOLDS, JSON.stringify({ ...readFolds(), [id]: next })); } catch { /* no storage */ } return next; });
  const body = `rx-fold-${id}`;
  return (
    <section className="rx-sfold" aria-label={label}>
      <div className="rx-srow rx-fold" onClick={(e) => { if (!(e.target as HTMLElement).closest('button:not(.rx-chev2), a, [role=dialog]')) toggle(); }}>
        <button type="button" className="rx-chev2" aria-expanded={open} aria-controls={body} aria-label={open ? hide : show} onClick={(e) => { e.stopPropagation(); toggle(); }}><ChevronRight16Regular aria-hidden /></button>
        <span className="rx-grow">{title ?? label}</span>
        {!open && summary !== undefined && <span className="rx-m rx-fsum" data-testid={testid}>{summary}</span>}
      </div>
      {open && <div id={body} className="rx-kids" role="group" aria-label={label}>{children}</div>}
    </section>
  );
}

/** The repos of the collections that do not use Catalyst, by name. */
export const plainRepos = (cat: CatalystView | null, repos: string[]): string[] => {
  const plain = new Set(cat ? Object.entries(cat.repos).filter(([, v]) => !v.catalyst).map(([r]) => r.toLowerCase()) : []);
  return [...new Set(repos)].filter((r) => plain.has(r.toLowerCase())).sort((a, b) => a.localeCompare(b));
};

/** The count line of the Non-Catalyst repos fold. */
export const commandsSummary = (cat: CatalystView | null, count: number): string => (!cat ? S.sHealthReading : count === 0 ? S.sCommandsNoRepos : count === 1 ? S.sCommandsOneRepo : t('sCommandsRepos', { count }));

/**
 * The Non-Catalyst repos block: a Sweep, Review, and Update field for each repo in a collection that does not use Catalyst. An empty field runs the built-in guidance.
 * The suggestions come from every agent platform found, under a header for each source, and each repo says which local clone its own commands come from.
 * Install and Autopilot live in the Catalyst repo health block, so this block holds the commands only.
 * @req FR:reactor/board-page/settings.commands.repos
 * @req FR:reactor/board-page/settings.commands.fallback
 * @req FR:reactor/board-page/settings.commands.hint
 * @req FR:reactor/board-page/settings.commands.none
 * @req FR:reactor/board-page/settings.commands.suggest
 * @req FR:reactor/board-page/settings.commands.suggest.source
 * @req FR:reactor/board-page/settings.commands.suggest.platform
 * @req FR:reactor/board-page/settings.commands.suggest.clone
 * @req FR:reactor/board-page/settings.nest
 */
export function CommandsBlock({ host, values, save, cat, loading, repos, file = '' }: { host: QueueHost; values: Values; save: Save; cat: CatalystView | null; loading: boolean; /** The repos that the policy names in a collection and that show on the board. */ repos: string[]; /** The config file, for the fix when no clone is found. */ file?: string }) {
  const saved = parseRepoCommands(values[REPO_COMMANDS_KEY]);
  const [found, setFound] = useState<CommandsView | null>(null);
  const others = plainRepos(cat, repos);
  const key = others.join(',');
  useEffect(() => { let live = true; host.commands?.(key ? key.split(',') : []).then((c) => { if (live) setFound(c); }).catch(() => undefined); return () => { live = false; }; }, [host, key]);
  const edit = (repo: string, step: CommandStep, text: string) => {
    const now = parseRepoCommands(values[REPO_COMMANDS_KEY]);
    const k = repo.toLowerCase();
    const next = { ...now, [k]: { ...now[k], [step]: text.trim() } };
    const out = stringifyRepoCommands(next);
    if (out !== (values[REPO_COMMANDS_KEY] ?? '')) void save({ [REPO_COMMANDS_KEY]: out }, t('sToastCommand', { name: `${repo} ${S[STEP_LABEL[step]]}` }));
  };
  const cannot = Object.fromEntries((found?.platforms ?? []).filter((p) => !p.runs).map((p) => [p.id, p.name]));
  const platforms = new Intl.ListFormat('en', { type: 'conjunction' }).format((found?.platforms ?? []).map((p) => p.name));
  return (
    <>
      {/* One short line across the full width; the full words sit in the tooltip. @req FR:reactor/board-page/settings.commands.hint */}
      <div className="rx-srow rx-cmdh"><span className="rx-grow rx-m"><InfoLabel info={S.sCommandsTip}>{S.sCommandsHint}</InfoLabel></span></div>
      {found && found.platforms.length > 0 && <p className="rx-srow rx-m rx-cmdp" data-testid="commands-source">{t('sCmdSource', { platforms })}</p>}
      {!cat && <p className="rx-note rx-srow" role="status">{loading ? S.sCommandsLoading : S.sCommandsNone}</p>}
      {cat && others.length === 0 && <p className="rx-note rx-srow">{S.sCommandsNone}</p>}
      {others.map((repo) => {
        const mine = found?.repos[repo];
        const groups = groupCommands(found?.commands ?? [], mine?.commands, cannot);
        return (
          <div className="rx-cmdrepo" key={repo} role="group" aria-label={repo}>
            <div className="rx-cmdhead"><div className="rx-cmdname" title={repo}>{repo}</div></div>
            {mine && (mine.path
              ? <p className="rx-m rx-inst" data-testid="commands-clone">{t('sCmdClone', { path: mine.path })}</p>
              : <p className="rx-vbehind rx-inst" data-testid="commands-clone">{mine.clone ? t('sCmdNoClone', { repo, path: mine.clone }) : t('sCmdNoCloneSet', { repo, file: file || '~/.xe/config/reactor.json' })}</p>)}
            {COMMAND_STEPS.map((step) => {
              const own = saved[repo.toLowerCase()]?.[step] ?? '';
              const tip = step === 'sweep' ? S.sCmdSweepFallback : fallbackCommand(step).replaceAll('{repo}', repo);
              return <CommandField key={step} repo={repo} step={step} saved={own} place={S.sCmdPlaceholder} tip={tip} groups={groups} onSave={(text) => edit(repo, step, text)} />;
            })}
          </div>
        );
      })}
    </>
  );
}

/** The sweep manager as the Details fold reads it: the view, the reason Start is off, and its actions. */
export interface ManagerState { view: ManagerView | null; error: string; busy: boolean; blocker: string; editing: boolean; start: () => Promise<void>; change: () => Promise<void>; setFolder: (path: string) => void; stopEdit: () => void; reveal: () => void; unpin: () => void }

/**
 * Reads the sweep manager again when its folder or its pin changes, and starts it, asking only before the first start.
 * @req FR:reactor/board-page/settings.manager
 * @req FR:reactor/board-page/settings.manager.start
 */
export function useManager(host: QueueHost, values: Values, save: Save): ManagerState | null {
  const [view, setView] = useState<ManagerView | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  // Start needs Claude Code installed and signed in; without it the button is off and says why. @req FR:reactor/sweep-driver/audit.disabled
  const [blocker, setBlocker] = useState('');
  useEffect(() => {
    let live = true;
    host.preflight?.().then((p) => { const c = p.checks.find((x) => (x.id === 'claude' || x.id === 'auth') && !x.ok); if (live) setBlocker(c ? t('sManagerBlocked', { reason: c.id === 'claude' ? S.pfClaudeFail : S.pfAuthFail }) : ''); }).catch(() => undefined);
    return () => { live = false; };
  }, [host]);
  const load = useCallback(() => { host.manager?.().then((v) => { setView(v); setError(''); }).catch((e: unknown) => setError(fail(e))); }, [host]);
  // The settings changed, so the folder or the pin may have too.
  useEffect(() => { load(); }, [load, values['queue.agent.manager.repo'], values['queue.agent.manager.session']]);
  if (!host.manager) return null;
  const setFolder = (path: string) => { setEditing(false); if (path !== (values['queue.agent.manager.repo'] ?? '')) void save({ 'queue.agent.manager.repo': path }, S.sToastManager); };
  return {
    view, error, busy, blocker, editing,
    start: async () => {
      if (!view || !host.startManager) return;
      // Only a first start asks: nothing is pinned yet. @req FR:reactor/board-page/settings.manager.start
      if (!view.pinned) {
        const ask = { message: S.sManagerDialog, detail: t('sManagerDetail', { folder: view.folder }), confirm: S.sManagerGo, cancel: S.sManagerCancel };
        const ok = host.confirm ? await host.confirm(ask) : (globalThis.confirm?.(`${ask.message}\n${ask.detail}`) ?? false);
        if (!ok) return;
      }
      setBusy(true);
      try { setView(await host.startManager()); setError(''); } catch (e) { setError(fail(e)); } finally { setBusy(false); }
    },
    change: async () => {
      if (!host.pickFolder) { setEditing((e) => !e); return; }
      try { const p = await host.pickFolder(); if (p) setFolder(p); } catch (e) { setError(fail(e)); }
    },
    setFolder,
    stopEdit: () => setEditing(false),
    reveal: () => { host.revealManager?.().catch((e: unknown) => setError(fail(e))); },
    unpin: () => void save({ 'queue.agent.manager.session': '' }, S.sToastManager),
  };
}

/** True while the manager has a live session. */
export const managerLive = (m: ManagerState | null): boolean => m?.view?.status === 'running' || m?.view?.status === 'idle';

/** The one-line summary of the Details fold: the manager's state. */
export const managerSummary = (m: ManagerState | null): string => (!m?.view ? '' : t('sManagerSummary', { status: { running: S.sManagerRunning, idle: S.sManagerIdle, 'not-found': S.sManagerNone }[m.view.status] }));

/**
 * The sweep manager rows of the Details fold: its session name with a status chip while it runs or a Start button when it does not, then the working folder as a link with a pencil, and the pinned session.
 * @req FR:reactor/board-page/settings.manager
 * @req FR:reactor/board-page/settings.manager.folder
 * @req FR:reactor/board-page/settings.manager.start
 * @req FR:reactor/sweep-driver/settings.card.details
 */
export function ManagerDetails({ m, host }: { m: ManagerState; host: QueueHost }) {
  const { view } = m;
  const live = managerLive(m);
  const status = view ? { running: S.sManagerRunning, idle: S.sManagerIdle, 'not-found': '' }[view.status] : '';
  return (
    <>
      <div className="rx-srow rx-mrow">
        <span className="rx-grow rx-mname">
          <span className="rx-wn"><Emo text={view?.sessionName ?? S.sManagerName} /></span>
          {view && <span className="rx-m">{live && view.session ? t('sManagerSession', { id: view.session.slice(0, 8) }) : S.sManagerNone}</span>}
        </span>
        {view && live && <span className="rx-mst" data-status={view.status} role="status"><i aria-hidden />{status}</span>}
        {view && !live && <Button size="small" icon={<Play16Regular />} disabled={m.busy || !host.startManager || !!m.blocker} title={m.blocker || undefined} onClick={() => void m.start()}>{S.sManagerStart}</Button>}
      </div>
      {view && !live && m.blocker && <p className="rx-srow rx-m rx-err" role="status">{m.blocker}</p>}
      <div className="rx-srow">
        <span className="rx-grow">{S.sManagerFolder}</span>
        {view && (m.editing
          ? <Input size="small" className="rx-pathin" aria-label={S.sManagerFolderLabel} autoFocus key={view.folder} defaultValue={view.folder}
              onBlur={(e) => { const v = e.currentTarget.value.trim(); m.setFolder(!v || v === view.defaultFolder ? '' : v); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') { e.stopPropagation(); m.stopEdit(); } }} />
          : <Link as="button" className="rx-path rx-pathlink" title={S.sManagerOpen} onClick={m.reveal}><Folder16Regular aria-hidden /> <bdi>{view.folder}</bdi></Link>)}
        <Button size="small" appearance="subtle" icon={<Edit16Regular />} aria-label={S.sManagerEdit} title={S.sManagerEdit} onClick={() => void m.change()} />
        {view && view.folder !== view.defaultFolder && <Button size="small" appearance="subtle" onClick={() => m.setFolder('')}>{S.sManagerDefault}</Button>}
      </div>
      {view?.pinned && live && (
        <div className="rx-srow">
          <span className="rx-grow">{S.sManagerPinned}</span>
          <code className="rx-path">{view.pinned.slice(0, 8)}</code>
          <Button size="small" appearance="subtle" onClick={m.unpin}>{S.sManagerUnpin}</Button>
        </div>
      )}
      {m.error && <p className="rx-srow rx-err" role="alert">{m.error}</p>}
    </>
  );
}

const PLATFORM_LABEL = { claude: 'sInstallPlatformClaude', cursor: 'sInstallPlatformCursor', copilot: 'sInstallPlatformCopilot', other: 'sInstallPlatformOther' } as const;
const PM_LABEL: Record<Pm, 'sPmNpm' | 'sPmPnpm' | 'sPmYarn' | 'sPmBun'> = { npm: 'sPmNpm', pnpm: 'sPmPnpm', yarn: 'sPmYarn', bun: 'sPmBun' };

/**
 * A ref for the main action of a confirm dialog that takes the focus once the dialog is in place.
 * The focus trap shows a dialog to assistive technology only once the focus is inside it.
 */
function useFirstFocus() {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => { const id = requestAnimationFrame(() => ref.current?.focus()); return () => cancelAnimationFrame(id); }, []);
  return ref;
}

/**
 * The package manager pick of an install or an upgrade: npm until the host answers, then the one it found, with where it came from.
 * @req FR:reactor/board-page/settings.health.install.pm
 */
function PmField({ host, repo, pm, onPm }: { host?: QueueHost; repo: string; pm: Pm; onPm: (pm: Pm) => void }) {
  const [from, setFrom] = useState<PmView['from'] | null>(null);
  const touched = useRef(false);
  useEffect(() => {
    let live = true;
    if (!host?.catalystPm) { setFrom('default'); return; }
    host.catalystPm(repo).then((v) => { if (!live) return; setFrom(v.from); if (!touched.current) onPm(v.pm); }).catch(() => { if (live) setFrom('default'); });
    return () => { live = false; };
  }, [host, repo]); // eslint-disable-line react-hooks/exhaustive-deps
  const where = from === 'repo' ? S.sPmFromRepo : from === 'owner' ? t('sPmFromOwner', { owner: repo.split('/')[0] ?? repo }) : from === 'default' ? S.sPmDefault : '';
  return (
    <fieldset className="rx-instp" aria-describedby={where ? `rx-pmh-${repo}` : undefined}>
      <legend>{S.sPm}</legend>
      <div className="rx-pmr">
        {(Object.keys(PM_LABEL) as Pm[]).map((p) => (
          <label key={p} className="rx-instl"><input type="radio" name={`rx-pm-${repo}`} value={p} checked={pm === p} onChange={() => { touched.current = true; onPm(p); }} /> {S[PM_LABEL[p]]}</label>
        ))}
      </div>
      <p id={`rx-pmh-${repo}`} className="rx-m rx-lblh0" role="status">{where}</p>
    </fieldset>
  );
}

/**
 * The confirm dialog of an install: what Reactor does, the platforms `catalyst init` sets up (Claude Code by default), the package manager, and whether to apply the recommended labels (on by default). Nothing runs until the owner confirms.
 * @req FR:reactor/board-page/settings.health.install
 * @req FR:reactor/board-page/settings.health.install.labels
 * @req FR:reactor/board-page/settings.health.install.pm
 * @req FR:reactor/app/host.install.inputs
 */
function InstallDialog({ host, repo, onGo, onCancel }: { host?: QueueHost; repo: string; onGo: (platform: string[], labels: boolean, pm: Pm) => void; onCancel: () => void }) {
  const [picked, setPicked] = useState<string[]>(['claude']);
  const [labels, setLabels] = useState(true);
  const [pm, setPm] = useState<Pm>('npm');
  const go = useFirstFocus();
  return (
    <Dialog open modalType="alert" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface aria-label={t('sInstallTitle', { repo })}>
        <DialogBody>
          <DialogTitle>{t('sInstallTitle', { repo })}</DialogTitle>
          <DialogContent>
            <p className="rx-m" style={{ whiteSpace: 'pre-line' }}>{S.sInstallDetail}</p>
            <fieldset className="rx-instp">
              <legend>{S.sInstallPlatforms}</legend>
              {(Object.keys(PLATFORM_LABEL) as (keyof typeof PLATFORM_LABEL)[]).map((p) => (
                <label key={p} className="rx-instl"><input type="checkbox" checked={picked.includes(p)} onChange={(e) => setPicked((c) => (e.target.checked ? [...c, p] : c.filter((x) => x !== p)))} /> {S[PLATFORM_LABEL[p]]}</label>
              ))}
            </fieldset>
            {picked.length === 0 && <p className="rx-err" role="alert">{S.sInstallNeedOne}</p>}
            <PmField host={host} repo={repo} pm={pm} onPm={setPm} />
            <div className="rx-instp">
              <label className="rx-instl"><input type="checkbox" checked={labels} aria-describedby="rx-lblh" onChange={(e) => setLabels(e.target.checked)} /> {S.sInstallLabels}</label>
              <p id="rx-lblh" className="rx-m rx-lblh">{S.sInstallLabelsHint}</p>
            </div>
          </DialogContent>
          <DialogActions>
            <Button ref={go} appearance="primary" disabled={picked.length === 0} onClick={() => onGo(picked, labels, pm)}>{S.sInstallGo}</Button>
            <Button onClick={onCancel}>{S.sInstallCancel}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/**
 * The confirm dialog of an upgrade: what Reactor does and the pull request title. The host upgrades with the package manager of the repo's
 * lock file, so the dialog offers no pick; it names that package manager when the repo has a lock file.
 * Nothing runs until the owner confirms.
 * @req FR:reactor/board-page/settings.catalyst.upgrade
 * @req FR:reactor/board-page/settings.catalyst.upgrade.pm
 */
function UpgradeDialog({ host, repo, name, version, onGo, onCancel }: { host?: QueueHost; repo: string; name: string; version: string; onGo: () => void; onCancel: () => void }) {
  const [pm, setPm] = useState<Pm | null>(null);
  useEffect(() => {
    let live = true;
    host?.catalystPm?.(repo).then((v) => { if (live && v.from === 'repo') setPm(v.pm); }).catch(() => undefined);
    return () => { live = false; };
  }, [host, repo]);
  const go = useFirstFocus();
  return (
    <Dialog open modalType="alert" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface aria-label={t('sUpgradeTitle', { repo: name, version })}>
        <DialogBody>
          <DialogTitle>{t('sUpgradeTitle', { repo: name, version })}</DialogTitle>
          <DialogContent>
            <p className="rx-m" style={{ whiteSpace: 'pre-line' }}>{t('sUpgradeDetail', { version })}</p>
            {pm && <p className="rx-instp rx-m">{S.sPm}: <span className="rx-pmv">{S[PM_LABEL[pm]]}</span></p>}
          </DialogContent>
          <DialogActions>
            <Button ref={go} appearance="primary" onClick={onGo}>{S.sUpgradeGo}</Button>
            <Button onClick={onCancel}>{S.sInstallCancel}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/** A collection of the Settings list, in its order: its name, its icon, and its repos. */
export interface CatalystGroup { name: string; icon?: string; repos: string[] }

/**
 * The confirm dialog of Upgrade all: each out-of-date repo with a check box, all checked. Nothing runs until the owner confirms. Each repo upgrades with the package manager of its lock file.
 * @req FR:reactor/board-page/settings.catalyst.all.pick
 */
function UpgradeAllDialog({ repos, version, onGo, onCancel }: { repos: { repo: string; name: string }[]; version: string; onGo: (repos: string[]) => void; onCancel: () => void }) {
  const [picked, setPicked] = useState<string[]>(repos.map((r) => r.repo));
  const go = useFirstFocus();
  const title = t('sUpgradeAllTitle', { version, n: repos.length });
  return (
    <Dialog open modalType="alert" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface aria-label={title}>
        <DialogBody>
          <DialogTitle>{title}</DialogTitle>
          <DialogContent>
            <p className="rx-m" style={{ whiteSpace: 'pre-line' }}>{S.sUpgradeAllDetail}</p>
            <fieldset className="rx-instp">
              <legend>{S.sUpgradeAllPick}</legend>
              {repos.map((r) => <label key={r.repo} className="rx-instl"><input type="checkbox" checked={picked.includes(r.repo)} onChange={(e) => setPicked((c) => (e.target.checked ? [...c, r.repo] : c.filter((x) => x !== r.repo)))} /> {r.name}</label>)}
            </fieldset>
            {picked.length === 0 && <p className="rx-err" role="alert">{S.sUpgradeAllNone}</p>}
          </DialogContent>
          <DialogActions>
            <Button ref={go} appearance="primary" disabled={picked.length === 0} onClick={() => onGo(repos.map((r) => r.repo).filter((r) => picked.includes(r)))}>{S.sUpgradeGo}</Button>
            <Button onClick={onCancel}>{S.sInstallCancel}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/** One Catalyst repo row as the block lists it. */
type CatRow = { repo: string; version?: string; behind: boolean; name: string; group: number };

/** The height of the open health block the last time it showed its rows, so it keeps that size while it reads. @req FR:reactor/board-page/settings.health.size */
const HEALTH_H = 'reactor.settings.health.height';
const SKELETON_ROWS = 4;

/**
 * Placeholder rows of the health block while it reads, as tall as the block was the last time it showed.
 * Genesis has no loading component yet, so the Fluent skeleton stands in.
 * @req FR:reactor/board-page/settings.health.size
 */
function HealthSkeleton() {
  const h = Number(localStorage.getItem(HEALTH_H)) || 0;
  const rows = Math.max(SKELETON_ROWS, Math.ceil(h / 44));
  return (
    <Skeleton className="rx-hskel" aria-label={S.sHealthReading} style={h ? { minHeight: `${h}px` } : undefined}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="rx-srow rx-hsk" data-level={i % 3 === 0 ? 1 : 2}>
          <SkeletonItem shape="square" size={16} className="rx-hski" />
          <SkeletonItem size={12} className="rx-hskt" style={{ width: `${[44, 30, 36, 26][i % 4]}%` }} />
        </div>
      ))}
    </Skeleton>
  );
}

/**
 * The Catalyst repo health block of the Sweep card, folded by default behind a summary of what needs the owner.
 * Inside: the Catalyst versions in two groups (Needs upgrade, open; Up to date, folded), the repos not using Catalyst with Install…, and the repos without the Autopilot label with Enable Autopilot….
 * Rows sort by collection, in the order of the Collections list, then by friendly name, under a header for each collection; a repo row starts at the left edge of the collection name.
 * The block keeps its size while it reads.
 * @req FR:reactor/board-page/settings.health
 * @req FR:reactor/board-page/settings.health.size
 * @req FR:reactor/board-page/settings.health.autopilot
 * @req FR:reactor/board-page/settings.health.install
 * @req FR:reactor/board-page/settings.health.install.labels
 * @req FR:reactor/board-page/settings.catalyst
 * @req FR:reactor/board-page/settings.catalyst.dev
 * @req FR:reactor/board-page/settings.catalyst.align
 * @req FR:reactor/board-page/settings.catalyst.quiet
 * @req FR:reactor/board-page/settings.catalyst.reactor
 * @req FR:reactor/board-page/settings.catalyst.group
 * @req FR:reactor/board-page/settings.catalyst.upgrade
 * @req FR:reactor/board-page/settings.catalyst.upgrade.off
 * @req FR:reactor/board-page/settings.nest
 * @req FR:reactor/board-page/settings.nest.group
 * @req FR:reactor/app/host.catalyst.latest
 */
export function CatalystHealth({ host, cat, loading, names = {}, icons = {}, groups = [], plain = [], ap, apRepos = [] }: { host?: QueueHost; cat: CatalystView | null; loading: boolean; /** Friendly repo names by lower-case `owner/repo`. */ names?: Record<string, string>; /** The icon the owner chose for each repo, by lower-case `owner/repo`. */ icons?: Record<string, string>; /** The collections in the order of the Settings list. */ groups?: CatalystGroup[]; /** The repos of the collections that do not use Catalyst. */ plain?: string[]; /** Autopilot per repo. */ ap?: AutopilotHandle; /** The repos whose Autopilot label is checked. */ apRepos?: string[] }) {
  const [open, setOpen] = useState({ needs: true, ok: false, install: true, ap: true });
  const [runs, setRuns] = useState<Record<string, Run>>({});
  const [asking, setAsking] = useState<string | null>(null);
  const [installing, setInstalling] = useState<string | null>(null);
  const [all, setAll] = useState<'ask' | 'busy' | { ok: number; n: number; failed: string[] } | null>(null);
  // The inputs of the last install of each repo, so a leftover-branch choice runs with the same ones.
  const last = useRef<Record<string, { platform: string[]; labels: boolean; pm: Pm }>>({});
  const body = useRef<HTMLDivElement>(null);
  // Upgrade and Install need the same tools. @req FR:reactor/board-page/settings.catalyst.upgrade.off @req FR:reactor/app/host.install.can
  const [can, setCan] = useState<{ ok: boolean; reason?: string }>({ ok: true });
  useEffect(() => { let live = true; if (host?.upgradeCatalyst || host?.installCatalyst) host.canInstallCatalyst?.().then((c) => { if (live) setCan(c); }).catch(() => undefined); return () => { live = false; }; }, [host]);
  const reading = loading || !cat || (ap ? !ap.ready : false);
  // The block keeps the height it had with its rows, so the next read reserves it. @req FR:reactor/board-page/settings.health.size
  useLayoutEffect(() => { if (!reading && body.current) { try { localStorage.setItem(HEALTH_H, String(Math.round(body.current.getBoundingClientRect().height))); } catch { /* no storage */ } } });

  const base = cat ? cleanVersion(cat.current) ?? cat.current : '';
  const groupOf = (repo: string) => { const i = groups.findIndex((g) => g.repos.some((r) => r.toLowerCase() === repo.toLowerCase())); return i < 0 ? groups.length : i; };
  const nameOf = (repo: string) => spaced(names[repo.toLowerCase()] ?? repo);
  const byGroup = (a: { group: number; name: string }, b: { group: number; name: string }) => a.group - b.group || a.name.localeCompare(b.name);
  const all_: CatRow[] = cat ? Object.entries(cat.repos).filter(([, v]) => v.catalyst).map(([repo, v]) => ({ repo, ...(v.version ? { version: v.version } : {}), behind: isBehind(v.version, cat.current), name: nameOf(repo), group: groupOf(repo) })).sort(byGroup) : [];
  const behind = all_.filter((r) => r.behind);
  const current = all_.filter((r) => !r.behind);
  const bare = plain.map((repo) => ({ repo, name: nameOf(repo), group: groupOf(repo) })).sort(byGroup);
  const noAp = ap?.can ? [...new Set(apRepos)].filter((r) => ap.off(r)).map((repo) => ({ repo, name: nameOf(repo), group: groupOf(repo) })).sort(byGroup) : [];

  /** One upgrade; true when it opened a PR or found one open. */
  const upgrade = async (repo: string, o: { branch?: BranchMode } = {}): Promise<boolean> => {
    if (!host?.upgradeCatalyst) return false;
    setAsking(null);
    setRuns((m) => ({ ...m, [repo]: { state: 'busy' } }));
    try { const pr = await host.upgradeCatalyst({ repo, version: base, ...(o.branch ? { branch: o.branch } : {}) }); setRuns((m) => ({ ...m, [repo]: { state: 'done', pr } })); return true; }
    catch (e) { const run = failed(e); setRuns((m) => ({ ...m, [repo]: run })); return run.state === 'open'; }
  };
  /**
   * Upgrade all: the picked repos one at a time, past any failure, then a count and the repos that failed.
   * @req FR:reactor/board-page/settings.catalyst.all.run
   * @req FR:reactor/board-page/settings.catalyst.all.end
   */
  const upgradeAll = async (repos: string[]) => {
    setAll('busy');
    const bad: string[] = [];
    for (const repo of repos) if (!(await upgrade(repo))) bad.push(repo);
    setAll({ ok: repos.length - bad.length, n: repos.length, failed: bad });
  };
  /** One install, with the inputs of the confirm dialog. @req FR:reactor/board-page/settings.health.install */
  const install = async (repo: string, i: { platform: string[]; labels: boolean; pm: Pm }, branch?: BranchMode) => {
    if (!host?.installCatalyst) return;
    setInstalling(null);
    last.current[repo] = i;
    setRuns((m) => ({ ...m, [repo]: { state: 'busy' } }));
    try { const pr = await host.installCatalyst({ repo, platform: i.platform, setup: 'auto', labels: i.labels, pm: i.pm, ...(branch ? { branch } : {}) }); setRuns((m) => ({ ...m, [repo]: { state: 'done', pr } })); }
    catch (e) { setRuns((m) => ({ ...m, [repo]: failed(e) })); }
  };
  const canUpgrade = !!host?.upgradeCatalyst && /^\d+\.\d+\.\d+$/.test(base);
  const settled = (repo: string) => { const st = runs[repo]; return st?.state === 'done' || st?.state === 'open'; };
  const head = (g: number, i: number, list: { group: number }[]) => (i === 0 || list[i - 1]!.group !== g) && (
    <div className="rx-srow rx-catg" role="heading" aria-level={4}><span className="rx-cati" aria-hidden><RepoIcon value={groups[g] ? (groups[g]!.icon ?? DEFAULT_COLLECTION_ICON) : DEFAULT_COLLECTION_ICON} /></span><span className="rx-grow">{groups[g]?.name ?? S.sCatalystGroupOther}</span></div>
  );
  const versions = (list: CatRow[]) => list.map((r, i) => {
    const st = runs[r.repo];
    return (
      <Fragment key={r.repo}>
        {head(r.group, i, list)}
        <div className="rx-srow rx-catr">
          <span className="rx-cati" aria-hidden><RepoIcon value={icons[r.repo.toLowerCase()] ?? repoIcon(r.repo)} /></span>
          <span className="rx-grow" title={r.repo}>{r.name}</span>
          {r.version && <span className="rx-m rx-mono">{r.version}</span>}
          <span className="rx-vst" data-tone={r.behind ? 'warn' : r.version ? 'ok' : undefined}>
            {r.behind ? <Warning16Regular aria-hidden /> : r.version ? <CheckmarkCircle16Regular aria-hidden /> : <Circle16Regular aria-hidden />}
            {r.behind ? t('sCatalystRepoLatest', { current: base }) : r.version ? S.sCatalystUpToDate : S.sCatalystNoVersion}
          </span>
          {r.behind && canUpgrade && !settled(r.repo) && <Button size="small" appearance="outline" disabledFocusable={!can.ok || st?.state === 'busy'} title={can.ok ? undefined : can.reason} onClick={() => setAsking(r.repo)}>{S.sUpgrade}</Button>}
        </div>
        {asking === r.repo && <UpgradeDialog host={host} repo={r.repo} name={spaced(r.repo)} version={base} onGo={() => void upgrade(r.repo)} onCancel={() => setAsking(null)} />}
        {host && <PrRun run={st} host={host} className="rx-catn" busy={t('sUpgrading', { repo: r.name })} done={t('sUpgraded', { repo: r.name })} failure={(reason) => t('sUpgradeFailed', { repo: r.name, reason })} onRetry={() => setAsking(r.repo)} onBranch={(mode) => void upgrade(r.repo, { branch: mode })} />}
      </Fragment>
    );
  });
  const installs = bare.map((r, i) => {
    const st = runs[r.repo];
    return (
      <Fragment key={r.repo}>
        {head(r.group, i, bare)}
        <div className="rx-srow rx-catr" role="group" aria-label={r.repo}>
          <span className="rx-cati" aria-hidden><RepoIcon value={icons[r.repo.toLowerCase()] ?? repoIcon(r.repo)} /></span>
          <span className="rx-grow" title={r.repo}>{r.name}</span>
          {host?.installCatalyst && !settled(r.repo) && <Button size="small" appearance="outline" icon={<ArrowDownload16Regular />} disabledFocusable={!can.ok || st?.state === 'busy'} title={can.ok ? undefined : can.reason} onClick={() => setInstalling(r.repo)}>{S.sHealthInstallGo}</Button>}
        </div>
        {installing === r.repo && <InstallDialog host={host} repo={r.repo} onGo={(platform, labels, pm) => void install(r.repo, { platform, labels, pm })} onCancel={() => setInstalling(null)} />}
        {host && <PrRun run={st} host={host} className="rx-catn" busy={t('sInstalling', { repo: r.repo })} done={t('sInstalled', { repo: r.repo })} failure={(reason) => t('sInstallFailed', { repo: r.repo, reason })}
          onRetry={() => setInstalling(r.repo)} onBranch={(mode) => void install(r.repo, last.current[r.repo] ?? { platform: ['claude'], labels: true, pm: 'npm' }, mode)}>
          {st?.state === 'done' && <LabelsNote labels={st.pr.labels} />}
        </PrRun>}
      </Fragment>
    );
  });
  const autopilots = noAp.map((r, i) => (
    <Fragment key={r.repo}>
      {head(r.group, i, noAp)}
      <div className="rx-srow rx-catr">
        <span className="rx-cati" aria-hidden><RepoIcon value={icons[r.repo.toLowerCase()] ?? repoIcon(r.repo)} /></span>
        <span className="rx-grow" title={r.repo}>{r.name}</span>
        <Button size="small" appearance="outline" icon={<Bot16Regular />} disabled={ap!.busy(r.repo)} onClick={() => ap!.ask(r.repo)}>{S.sHealthAutopilotGo}</Button>
      </div>
    </Fragment>
  ));
  const section = (key: keyof typeof open, label: string, n: number, rows: ReactNode, extra?: ReactNode, title?: ReactNode) => n > 0 && (
    <section className="rx-catset" aria-label={label}>
      <div className="rx-srow rx-fold rx-catf" onClick={(e) => { if (!(e.target as HTMLElement).closest('button:not(.rx-chev2), .rx-infol')) setOpen((o) => ({ ...o, [key]: !o[key] })); }}>
        <button type="button" className="rx-chev2" aria-expanded={open[key]} aria-label={t(open[key] ? 'sCatalystGroupHide' : 'sCatalystGroupShow', { group: label })} onClick={(e) => { e.stopPropagation(); setOpen((o) => ({ ...o, [key]: !o[key] })); }}><ChevronRight16Regular aria-hidden /></button>
        <span className="rx-grow" data-behind={(key === 'needs') || undefined}>{title ?? label}</span>
        <span className="rx-m rx-cnt">{n}</span>
        {extra}
      </div>
      {key === 'needs' && all && typeof all === 'object' && <p className="rx-srow rx-m rx-allend" role="status">{[t(all.n === 1 ? 'sUpgradeAllEndOne' : 'sUpgradeAllEnd', { ok: all.ok, n: all.n }), all.failed.length ? t('sUpgradeAllFailed', { repos: all.failed.map((r) => all_.find((x) => x.repo === r)?.name ?? r).join(', ') }) : ''].filter(Boolean).join(' ')}</p>}
      {key === 'needs' && all === 'ask' && <UpgradeAllDialog repos={behind.map((r) => ({ repo: r.repo, name: spaced(r.repo) }))} version={base} onGo={(repos) => void upgradeAll(repos)} onCancel={() => setAll(null)} />}
      {open[key] && <div className="rx-hsub" role="group" aria-label={label}>{rows}</div>}
    </section>
  );
  const parts = [behind.length === 1 ? S.sHealthUpgradeOne : behind.length ? t('sHealthUpgrade', { n: behind.length }) : '', bare.length === 1 ? S.sHealthNoCatalystOne : bare.length ? t('sHealthNoCatalyst', { n: bare.length }) : '', noAp.length === 1 ? S.sHealthNoAutopilotOne : noAp.length ? t('sHealthNoAutopilot', { n: noAp.length }) : ''].filter(Boolean);
  const summary = reading ? S.sHealthReading : parts.length ? <span className="rx-vbehind">{parts.join(' · ')}</span> : S.sHealthOk;
  return (
    <Fold id="health" label={S.sHealth} show={S.sHealthShow} hide={S.sHealthHide} summary={summary} testid="health-summary">
      {reading ? (cat || loading ? <HealthSkeleton /> : <p className="rx-note rx-srow" role="status">{S.sCatalystNone}</p>) : (
        <div ref={body} className="rx-health rx-cat">
          {/* One line for the tools both Upgrade and Install need, named for the action the block offers. @req FR:reactor/board-page/settings.catalyst.upgrade.off @req FR:reactor/app/host.install.can */}
          {!can.ok && (canUpgrade && behind.length > 0 ? <p className="rx-m rx-srow rx-vbehind" role="status" data-testid="upgrade-off">{t('sUpgradeOff', { reason: can.reason ?? '' })}</p>
            : host?.installCatalyst && bare.length > 0 ? <p className="rx-m rx-srow rx-vbehind" role="status" data-testid="upgrade-off">{t('sInstallOff', { reason: can.reason ?? '' })}</p> : null)}
          {all_.length === 0 && bare.length === 0 && noAp.length === 0 && <p className="rx-note rx-srow" role="status">{S.sCatalystNone}</p>}
          {section('needs', S.sCatalystNeeds, behind.length, versions(behind), canUpgrade && can.ok && behind.length > 1 && <Button size="small" appearance="outline" disabled={all === 'busy'} onClick={(e) => { e.stopPropagation(); setAll('ask'); }}>{S.sUpgradeAll}</Button>)}
          {section('ok', S.sCatalystUpToDate, current.length, versions(current))}
          {section('install', S.sHealthInstall, bare.length, installs)}
          {section('ap', S.sHealthAutopilot, noAp.length, autopilots, undefined, <InfoLabel info={S.sEnableAutopilotTip}>{S.sHealthAutopilot}</InfoLabel>)}
          {cat?.reactor && <p className="rx-srow rx-vbehind" role="status">{t('sCatalystReactor', { version: cat.reactor.latest })}</p>}
        </div>
      )}
    </Fold>
  );
}

/** What Settings knows of Autopilot per repo, and the step that adds the label. */
export interface AutopilotHandle {
  /** True when the repo does not have the Autopilot label. */
  off: (repo: string) => boolean;
  /** True when the host can add the label. */
  can: boolean;
  /** True once the host answered, or when it cannot tell. */
  ready: boolean;
  /** True while the label is being added to the repo. */
  busy: (repo: string) => boolean;
  /** Opens the confirm dialog for the repo. */
  ask: (repo: string) => void;
}

/**
 * Autopilot per repo for Settings: one host call for the repos shown, the confirm dialog, and the add step.
 * A host that cannot tell marks no repo.
 * @req FR:reactor/board-page/settings.health.autopilot
 * @req FR:reactor/board-page/settings.autopilot.enable.confirm
 * @req FR:reactor/board-page/settings.autopilot.enable.done
 */
export function useAutopilot(host: QueueHost, repos: string[], say: { done: (text: string) => void; fail: (text: string) => void }): { handle: AutopilotHandle; dialog: ReactNode } {
  const key = [...new Set(repos)].sort().join(',');
  const [view, setView] = useState<AutopilotView | null>(null);
  const [asked, setAsked] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState<string[]>([]);
  useEffect(() => {
    if (!host.autopilot || !key) return;
    let live = true;
    host.autopilot(key.split(',')).then((v) => { if (live) setView(v); }).catch(() => undefined).finally(() => { if (live) setAsked(true); });
    return () => { live = false; };
  }, [host, key]);
  const missing = new Set((view?.missing ?? []).map((r) => r.toLowerCase()));
  const enable = async (repo: string) => {
    setAsking(null);
    if (!host.enableAutopilot) return;
    setBusy((b) => [...b, repo]);
    try {
      await host.enableAutopilot(repo);
      setView((v) => v && { ...v, missing: v.missing.filter((r) => r.toLowerCase() !== repo.toLowerCase()) });
      say.done(t('sEnableAutopilotDone', { repo }));
    } catch (e) { say.fail(t('sEnableAutopilotFailed', { repo, reason: fail(e) })); }
    finally { setBusy((b) => b.filter((r) => r !== repo)); }
  };
  return {
    handle: { off: (repo) => missing.has(repo.toLowerCase()), can: !!host.enableAutopilot && !!view, ready: !host.autopilot || !key || asked || !!view, busy: (repo) => busy.includes(repo), ask: setAsking },
    dialog: asking && view ? <EnableAutopilotDialog repo={asking} label={view.label} onGo={() => void enable(asking)} onCancel={() => setAsking(null)} /> : null,
  };
}

/**
 * The confirm dialog of Enable Autopilot: the name, color, and description of the label it adds. Nothing changes until the owner confirms.
 * @req FR:reactor/board-page/settings.autopilot.enable.confirm
 */
function EnableAutopilotDialog({ repo, label, onGo, onCancel }: { repo: string; label: AutopilotView['label']; onGo: () => void; onCancel: () => void }) {
  const go = useFirstFocus();
  return (
    <Dialog open modalType="alert" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface aria-label={t('sEnableAutopilotTitle', { repo })}>
        <DialogBody>
          <DialogTitle>{t('sEnableAutopilotTitle', { repo })}</DialogTitle>
          <DialogContent>
            <p className="rx-m">{S.sEnableAutopilotDetail}</p>
            <dl className="rx-apl">
              <dt>{S.sEnableAutopilotName}</dt><dd><b>{label.name}</b></dd>
              <dt>{S.sEnableAutopilotColor}</dt><dd><span className="rx-apsw" aria-hidden style={{ background: `#${label.color}` }} /> #{label.color}</dd>
              <dt>{S.sEnableAutopilotDescription}</dt><dd>{label.description}</dd>
            </dl>
          </DialogContent>
          <DialogActions>
            <Button ref={go} appearance="primary" onClick={onGo}>{S.sEnableAutopilotGo}</Button>
            <Button onClick={onCancel}>{S.sInstallCancel}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
