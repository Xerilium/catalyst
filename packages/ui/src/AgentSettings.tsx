/**
 * The Settings cards that concern agents and Catalyst: the sweep manager, the commands of each repo that does not use Catalyst, and the Catalyst versions.
 */
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownload16Regular, Bot24Regular, Button, CheckmarkCircle16Regular, Circle16Regular, Warning16Regular, ChevronRight16Regular, Combobox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dismiss16Regular, Edit16Regular, Folder16Regular, Input, Link, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, MessageBar, MessageBarActions, MessageBarBody, MoreHorizontal16Regular, Option, OptionGroup, Play16Regular, ProgressBar } from './genesis';
import { COMMAND_STEPS, REPO_COMMANDS_KEY, fallbackCommand, parseRepoCommands, stringifyRepoCommands, type CommandStep } from '@xerilium/catalyst-queue/commands';
import { cleanVersion, isBehind } from '@xerilium/catalyst-queue/versions';
import type { CatalystPr, CatalystView, CommandSource, CommandSuggestion, CommandsView, ManagerView, QueueHost } from './host';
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
type Groups = { source: CommandSource; label: string; names: string[] }[];

/**
 * The options of one repo under a header for each source: the repo's own first, then the owner's, the plugins, and the built-ins.
 * A name shows once, under the first source that has it; a source with no option has no header.
 * @req FR:reactor/board-page/settings.commands.suggest.source
 */
export function groupCommands(global: CommandSuggestion[], repo: CommandSuggestion[] = []): Groups {
  const seen = new Set<string>();
  const all = [...repo, ...global];
  return SOURCES.map(([source, key]) => ({ source, label: S[key], names: all.filter((c) => c.source === source && !seen.has(c.name) && !!seen.add(c.name)).map((c) => c.name) })).filter((g) => g.names.length > 0);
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
  const shown = groups.map((g) => { const names = g.names.filter((o) => !word || o.toLowerCase().includes(word)).slice(0, Math.max(0, left)); left -= names.length; return { ...g, names }; }).filter((g) => g.names.length > 0);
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
        {shown.map((g) => <OptionGroup key={g.source} label={g.label}>{g.names.map((o) => <Option key={o} value={o}>{o}</Option>)}</OptionGroup>)}
      </Combobox>
    </label>
  );
}

type Install = { state: 'busy' } | { state: 'done'; pr: CatalystPr } | { state: 'error'; message: string };

/**
 * What the label sync did, under the pull request link: each failed label with its reason, or why it did not run.
 * @req FR:reactor/board-page/settings.commands.install.labels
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

/**
 * The commands for other repos, as a folded block of the Sweep card: a fold row with a count, and when open a Sweep, Review, and Update field for each repo in a collection that does not use Catalyst. An empty field runs the built-in guidance.
 * The suggestions come from the agent platform that runs sweeps, under a header for each source, and each repo says which local clone its own commands come from.
 * Each repo has a menu with Install Catalyst…, which opens a pull request after the owner confirms.
 * @req FR:reactor/board-page/settings.commands.repos
 * @req FR:reactor/board-page/settings.commands.fallback
 * @req FR:reactor/board-page/settings.commands.hint
 * @req FR:reactor/board-page/settings.commands.none
 * @req FR:reactor/board-page/settings.commands.suggest
 * @req FR:reactor/board-page/settings.commands.suggest.source
 * @req FR:reactor/board-page/settings.commands.suggest.platform
 * @req FR:reactor/board-page/settings.commands.suggest.clone
 * @req FR:reactor/board-page/settings.commands.install
 * @req FR:reactor/board-page/settings.commands.install.labels
 */
export function CommandsCard({ host, values, save, cat, loading, repos, file = '' }: { host: QueueHost; values: Values; save: Save; cat: CatalystView | null; loading: boolean; /** The repos that the policy names in a collection and that show on the board. */ repos: string[]; /** The config file, for the fix when no clone is found. */ file?: string }) {
  const saved = parseRepoCommands(values[REPO_COMMANDS_KEY]);
  const [found, setFound] = useState<CommandsView | null>(null);
  const [installs, setInstalls] = useState<Record<string, Install>>({});
  const plain = new Set(cat ? Object.entries(cat.repos).filter(([, v]) => !v.catalyst).map(([r]) => r.toLowerCase()) : []);
  const others = [...new Set(repos)].filter((r) => plain.has(r.toLowerCase())).sort((a, b) => a.localeCompare(b));
  const key = others.join(',');
  useEffect(() => { let live = true; host.commands?.(key ? key.split(',') : []).then((c) => { if (live) setFound(c); }).catch(() => undefined); return () => { live = false; }; }, [host, key]);
  const edit = (repo: string, step: CommandStep, text: string) => {
    const now = parseRepoCommands(values[REPO_COMMANDS_KEY]);
    const k = repo.toLowerCase();
    const next = { ...now, [k]: { ...now[k], [step]: text.trim() } };
    const out = stringifyRepoCommands(next);
    if (out !== (values[REPO_COMMANDS_KEY] ?? '')) void save({ [REPO_COMMANDS_KEY]: out }, t('sToastCommand', { name: `${repo} ${S[STEP_LABEL[step]]}` }));
  };
  // Install needs Git, Node.js, and the GitHub CLI; the menu item is off with the reason when one is missing. @req FR:reactor/app/host.install.can
  const [can, setCan] = useState<{ ok: boolean; reason?: string }>({ ok: true });
  useEffect(() => { let live = true; host.canInstallCatalyst?.().then((c) => { if (live) setCan(c); }).catch(() => undefined); return () => { live = false; }; }, [host]);
  const [asking, setAsking] = useState<string | null>(null);
  const install = async (repo: string, platform: string[], labels: boolean) => {
    if (!host.installCatalyst) return;
    setAsking(null);
    setInstalls((m) => ({ ...m, [repo]: { state: 'busy' } }));
    try { const pr = await host.installCatalyst({ repo, platform, setup: 'auto', labels }); setInstalls((m) => ({ ...m, [repo]: { state: 'done', pr } })); }
    catch (e) { setInstalls((m) => ({ ...m, [repo]: { state: 'error', message: fail(e) } })); }
  };
  const [fold, setFold] = useState(false);
  const count = others.length;
  const summary = !cat ? '' : count === 0 ? S.sCommandsNoRepos : count === 1 ? S.sCommandsOneRepo : t('sCommandsRepos', { count });
  const off = found?.platforms.filter((p) => !p.available) ?? [];
  return (
    <>
      <div className="rx-srow rx-fold">
        <button type="button" className="rx-chev2" aria-expanded={fold} aria-controls="rx-cmds" aria-label={fold ? S.sCommandsHide : S.sCommandsShow} onClick={() => setFold(!fold)}><ChevronRight16Regular aria-hidden /></button>
        <span className="rx-grow" onClick={() => setFold(!fold)}>{S.sCommands}</span>
        {!fold && <span className="rx-m" data-testid="commands-summary">{summary}</span>}
      </div>
      {fold && <div id="rx-cmds" className="rx-kids" role="group" aria-label={S.sCommands}>
      <p className="rx-hint rx-srow">
        {S.sCommandsHint}
        {found && <><br /><span data-testid="commands-source">{t('sCmdSource', { platform: found.platform.name })}</span></>}
        {off.length > 0 && <><br /><span data-testid="commands-off" title={off.map((p) => `${p.name}: ${p.reason ?? ''}`).join('\n')}>{t('sCmdPlatformOff', { platforms: off.map((p) => p.name).join(', ') })}</span></>}
      </p>
      {!cat && <p className="rx-note rx-srow" role="status">{loading ? S.sCommandsLoading : S.sCommandsNone}</p>}
      {cat && others.length === 0 && <p className="rx-note rx-srow">{S.sCommandsNone}</p>}
      {others.map((repo) => {
        const st = installs[repo];
        const mine = found?.repos[repo];
        const groups = groupCommands(found?.commands ?? [], mine?.commands);
        return (
          <div className="rx-cmdrepo" key={repo} role="group" aria-label={repo}>
            <div className="rx-cmdhead">
              <div className="rx-cmdname" title={repo}>{repo}</div>
              {host.installCatalyst && (
                <Menu>
                  <MenuTrigger disableButtonEnhancement><Button size="small" appearance="subtle" className="rx-mb" icon={<MoreHorizontal16Regular />} aria-label={t('sCmdMore', { repo })} /></MenuTrigger>
                  <MenuPopover>
                    <MenuList>
                      <MenuItem icon={<ArrowDownload16Regular />} disabled={st?.state === 'busy' || !can.ok} title={can.ok ? undefined : can.reason} onClick={() => setAsking(repo)}>{S.sInstall}</MenuItem>
                      {!can.ok && <p className="rx-m rx-inst" role="status">{t('sInstallOff', { reason: can.reason ?? '' })}</p>}
                    </MenuList>
                  </MenuPopover>
                </Menu>
              )}
            </div>
            {mine && (mine.path
              ? <p className="rx-m rx-inst" data-testid="commands-clone">{t('sCmdClone', { path: mine.path })}</p>
              : <p className="rx-vbehind rx-inst" data-testid="commands-clone">{mine.clone ? t('sCmdNoClone', { repo, path: mine.clone }) : t('sCmdNoCloneSet', { repo, file: file || '~/.xe/config/reactor.json' })}</p>)}
            {asking === repo && <InstallDialog repo={repo} onGo={(p, labels) => void install(repo, p, labels)} onCancel={() => setAsking(null)} />}
            {st?.state === 'busy' && <div className="rx-inst" role="status"><span className="rx-m">{t('sInstalling', { repo })}</span><ProgressBar /></div>}
            {st?.state === 'done' && <div className="rx-inst"><p className="rx-m" role="status">{t('sInstalled', { repo })} <Link href={st.pr.url} onClick={(e) => { e.preventDefault(); host.open(st.pr.url, { external: true }); }}>{S.sInstalledLink}</Link></p><LabelsNote labels={st.pr.labels} /></div>}
            {st?.state === 'error' && <p className="rx-err rx-inst" role="alert">{t('sInstallFailed', { repo, reason: st.message })}</p>}
            {COMMAND_STEPS.map((step) => {
              const own = saved[repo.toLowerCase()]?.[step] ?? '';
              const tip = step === 'sweep' ? S.sCmdSweepFallback : fallbackCommand(step).replaceAll('{repo}', repo);
              return <CommandField key={step} repo={repo} step={step} saved={own} place={S.sCmdPlaceholder} tip={tip} groups={groups} onSave={(text) => edit(repo, step, text)} />;
            })}
          </div>
        );
      })}
      </div>}
    </>
  );
}

/**
 * The sweep manager rows, laid out like the Account: an icon tile, its session name, and a status line; a status chip while it runs or a Start button when it does not.
 * Below: the working folder as a link with a pencil, and the pinned session. They sit in the sweep card, above the auto-run switch.
 * @req FR:reactor/board-page/settings.manager
 * @req FR:reactor/board-page/settings.manager.folder
 * @req FR:reactor/board-page/settings.manager.start
 */
export function ManagerRows({ host, values, save }: { host: QueueHost; values: Values; save: Save }) {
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
  const start = async () => {
    if (!view || !host.startManager) return;
    // Only a first start asks: nothing is pinned yet. @req FR:reactor/board-page/settings.manager.start
    if (!view.pinned) {
      const ask = { message: S.sManagerDialog, detail: t('sManagerDetail', { folder: view.folder }), confirm: S.sManagerGo, cancel: S.sManagerCancel };
      const ok = host.confirm ? await host.confirm(ask) : (globalThis.confirm?.(`${ask.message}\n${ask.detail}`) ?? false);
      if (!ok) return;
    }
    setBusy(true);
    try { setView(await host.startManager()); setError(''); } catch (e) { setError(fail(e)); } finally { setBusy(false); }
  };
  const setFolder = (path: string) => { setEditing(false); if (path !== (values['queue.agent.manager.repo'] ?? '')) void save({ 'queue.agent.manager.repo': path }, S.sToastManager); };
  const change = async () => {
    if (!host.pickFolder) { setEditing((e) => !e); return; }
    try { const p = await host.pickFolder(); if (p) setFolder(p); } catch (e) { setError(fail(e)); }
  };
  const live = view?.status === 'running' || view?.status === 'idle';
  const status = view ? { running: S.sManagerRunning, idle: S.sManagerIdle, 'not-found': '' }[view.status] : '';
  return (
    <>
      <div className="rx-acrow">
        <span className="rx-av rx-mav" aria-hidden><Bot24Regular /></span>
        <div className="rx-aid">
          <div className="rx-wn"><Emo text={view?.sessionName ?? S.sManagerName} /></div>
          {view && <div className="rx-m">{live && view.session ? t('sManagerSession', { id: view.session.slice(0, 8) }) : S.sManagerNone}</div>}
        </div>
        <div className="rx-aact">
          {view && live && <span className="rx-mst" data-status={view.status} role="status"><i aria-hidden />{status}</span>}
          {view && !live && <Button size="small" appearance="primary" icon={<Play16Regular />} disabled={busy || !host.startManager || !!blocker} title={blocker || undefined} onClick={() => void start()}>{S.sManagerStart}</Button>}
          {view && !live && blocker && <span className="rx-m rx-err" role="status">{blocker}</span>}
        </div>
      </div>
      <div className="rx-srow">
        <span className="rx-grow">{S.sManagerFolder}</span>
        {view && (editing
          ? <Input size="small" className="rx-pathin" aria-label={S.sManagerFolderLabel} autoFocus key={view.folder} defaultValue={view.folder}
              onBlur={(e) => { const v = e.currentTarget.value.trim(); setFolder(!v || v === view.defaultFolder ? '' : v); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') { e.stopPropagation(); setEditing(false); } }} />
          : <Link as="button" className="rx-path rx-pathlink" title={S.sManagerOpen} onClick={() => { host.revealManager?.().catch((e: unknown) => setError(fail(e))); }}><Folder16Regular aria-hidden /> <bdi>{view.folder}</bdi></Link>)}
        <Button size="small" appearance="subtle" icon={<Edit16Regular />} aria-label={S.sManagerEdit} title={S.sManagerEdit} onClick={() => void change()} />
        {view && view.folder !== view.defaultFolder && <Button size="small" appearance="subtle" onClick={() => setFolder('')}>{S.sManagerDefault}</Button>}
      </div>
      {view?.pinned && live && (
        <div className="rx-srow">
          <span className="rx-grow">{S.sManagerPinned}</span>
          <code className="rx-path">{view.pinned.slice(0, 8)}</code>
          <Button size="small" appearance="subtle" onClick={() => void save({ 'queue.agent.manager.session': '' }, S.sToastManager)}>{S.sManagerUnpin}</Button>
        </div>
      )}
      {error && <p className="rx-err rx-merr" role="alert">{error}</p>}
    </>
  );
}

const PLATFORM_LABEL = { claude: 'sInstallPlatformClaude', cursor: 'sInstallPlatformCursor', copilot: 'sInstallPlatformCopilot', other: 'sInstallPlatformOther' } as const;

/**
 * The confirm dialog of an install: what Reactor does, the platforms `catalyst init` sets up (Claude Code by default), and whether to apply the recommended labels (on by default). Nothing runs until the owner confirms.
 * @req FR:reactor/board-page/settings.commands.install
 * @req FR:reactor/board-page/settings.commands.install.labels
 * @req FR:reactor/app/host.install.inputs
 */
function InstallDialog({ repo, onGo, onCancel }: { repo: string; onGo: (platform: string[], labels: boolean) => void; onCancel: () => void }) {
  const [picked, setPicked] = useState<string[]>(['claude']);
  const [labels, setLabels] = useState(true);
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
            <div className="rx-instp">
              <label className="rx-instl"><input type="checkbox" checked={labels} aria-describedby="rx-lblh" onChange={(e) => setLabels(e.target.checked)} /> {S.sInstallLabels}</label>
              <p id="rx-lblh" className="rx-m rx-lblh">{S.sInstallLabelsHint}</p>
            </div>
          </DialogContent>
          <DialogActions>
            <Button appearance="primary" disabled={picked.length === 0} onClick={() => onGo(picked, labels)}>{S.sInstallGo}</Button>
            <Button onClick={onCancel}>{S.sInstallCancel}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/** The confirm dialog of an upgrade: what Reactor does and the pull request title. Nothing runs until the owner confirms. @req FR:reactor/board-page/settings.catalyst.upgrade */
function UpgradeDialog({ repo, version, onGo, onCancel }: { repo: string; version: string; onGo: () => void; onCancel: () => void }) {
  return (
    <Dialog open modalType="alert" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface aria-label={t('sUpgradeTitle', { repo, version })}>
        <DialogBody>
          <DialogTitle>{t('sUpgradeTitle', { repo, version })}</DialogTitle>
          <DialogContent><p className="rx-m" style={{ whiteSpace: 'pre-line' }}>{t('sUpgradeDetail', { version })}</p></DialogContent>
          <DialogActions>
            <Button appearance="primary" onClick={onGo}>{S.sUpgradeGo}</Button>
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
 * The Catalyst versions: a summary row, collapsed by default, with each out-of-date repo always in view; open, it lists every Catalyst repo.
 * Rows sort by collection, in the order of the Collections list, then by friendly name, under a header for each collection.
 * An out-of-date row has Upgrade via PR, which opens a pull request after the owner confirms; it is off, with the reason, when the tools do not run.
 * A `-dev` version is in progress toward its base version, so only base versions compare.
 * @req FR:reactor/board-page/settings.catalyst
 * @req FR:reactor/board-page/settings.catalyst.dev
 * @req FR:reactor/board-page/settings.catalyst.align
 * @req FR:reactor/board-page/settings.catalyst.quiet
 * @req FR:reactor/board-page/settings.catalyst.reactor
 * @req FR:reactor/board-page/settings.catalyst.group
 * @req FR:reactor/board-page/settings.catalyst.upgrade
 * @req FR:reactor/board-page/settings.catalyst.upgrade.off
 * @req FR:reactor/app/host.catalyst.latest
 */
export function CatalystCard({ host, cat, loading, names = {}, icons = {}, groups = [] }: { host?: QueueHost; cat: CatalystView | null; loading: boolean; /** Friendly repo names by lower-case `owner/repo`. */ names?: Record<string, string>; /** The icon the owner chose for each repo, by lower-case `owner/repo`. */ icons?: Record<string, string>; /** The collections in the order of the Settings list. */ groups?: CatalystGroup[] }) {
  const [open, setOpen] = useState(false);
  const [runs, setRuns] = useState<Record<string, Install>>({});
  const [asking, setAsking] = useState<string | null>(null);
  // Upgrade needs the same tools as an install. @req FR:reactor/board-page/settings.catalyst.upgrade.off
  const [can, setCan] = useState<{ ok: boolean; reason?: string }>({ ok: true });
  useEffect(() => { let live = true; if (host?.upgradeCatalyst) host.canInstallCatalyst?.().then((c) => { if (live) setCan(c); }).catch(() => undefined); return () => { live = false; }; }, [host]);
  if (!cat) return <div className="rx-card"><p className="rx-note rx-srow" role="status">{loading ? S.sCatalystLoading : S.sCatalystNone}</p></div>;
  const base = cleanVersion(cat.current) ?? cat.current;
  const groupOf = (repo: string) => { const i = groups.findIndex((g) => g.repos.some((r) => r.toLowerCase() === repo.toLowerCase())); return i < 0 ? groups.length : i; };
  const all = Object.entries(cat.repos).filter(([, v]) => v.catalyst).map(([repo, v]) => ({ repo, version: v.version, behind: isBehind(v.version, cat.current), name: spaced(names[repo.toLowerCase()] ?? repo), group: groupOf(repo) }))
    .sort((a, b) => a.group - b.group || a.name.localeCompare(b.name));
  const behind = all.filter((r) => r.behind);
  const shown = open ? all : behind;
  const summary = all.length === 0 ? S.sCatalystNone : behind.length === 0 ? S.sCatalystAll : behind.length === 1 ? S.sCatalystBehindOne : t('sCatalystBehind', { n: behind.length });
  const rest = all.length - behind.length;
  const upgrade = async (repo: string) => {
    if (!host?.upgradeCatalyst) return;
    setAsking(null);
    setRuns((m) => ({ ...m, [repo]: { state: 'busy' } }));
    try { const pr = await host.upgradeCatalyst({ repo, version: base }); setRuns((m) => ({ ...m, [repo]: { state: 'done', pr } })); }
    catch (e) { setRuns((m) => ({ ...m, [repo]: { state: 'error', message: fail(e) } })); }
  };
  const canUpgrade = !!host?.upgradeCatalyst && /^\d+\.\d+\.\d+$/.test(base);
  return (
    <div className="rx-card rx-cat">
      <div className="rx-srow rx-cath" onClick={() => { if (all.length > 0) setOpen((o) => !o); }}>
        <button type="button" className="rx-chev2" aria-expanded={open} aria-label={open ? S.sCatalystHide : t('sCatalystShow', { n: all.length })} disabled={all.length === 0}><ChevronRight16Regular /></button>
        <span className="rx-grow" role="status" data-behind={behind.length > 0 || undefined}>{summary}</span>
        {all.length > 0 && rest > 0 && <span className="rx-m" aria-hidden>{open ? S.sCatalystHide : t('sCatalystShow', { n: all.length })}</span>}
      </div>
      {canUpgrade && !can.ok && behind.length > 0 && <p className="rx-m rx-srow rx-vbehind" role="status" data-testid="upgrade-off">{t('sUpgradeOff', { reason: can.reason ?? '' })}</p>}
      {shown.map((r, i) => {
        const g = groups[r.group];
        const head = i === 0 || shown[i - 1]!.group !== r.group;
        const st = runs[r.repo];
        return (
          <Fragment key={r.repo}>
            {head && <div className="rx-srow rx-catg" role="heading" aria-level={3}><span className="rx-cati" aria-hidden><RepoIcon value={g ? (g.icon ?? DEFAULT_COLLECTION_ICON) : DEFAULT_COLLECTION_ICON} /></span><span className="rx-grow">{g?.name ?? S.sCatalystGroupOther}</span></div>}
            <div className="rx-srow rx-catr">
              <span className="rx-cati" aria-hidden><RepoIcon value={icons[r.repo.toLowerCase()] ?? repoIcon(r.repo)} /></span>
              <span className="rx-grow" title={r.repo}>{r.name}</span>
              {r.version && <span className="rx-m rx-mono">{r.version}</span>}
              <span className="rx-vst" data-tone={r.behind ? 'warn' : r.version ? 'ok' : undefined}>
                {r.behind ? <Warning16Regular aria-hidden /> : r.version ? <CheckmarkCircle16Regular aria-hidden /> : <Circle16Regular aria-hidden />}
                {r.behind ? t('sCatalystRepoLatest', { current: base }) : r.version ? S.sCatalystUpToDate : S.sCatalystNoVersion}
              </span>
              {r.behind && canUpgrade && (st?.state === 'done'
                ? <Link href={st.pr.url} onClick={(e) => { e.preventDefault(); host!.open(st.pr.url, { external: true }); }}>{S.sInstalledLink}</Link>
                : <Button size="small" appearance="outline" disabledFocusable={!can.ok || st?.state === 'busy'} title={can.ok ? undefined : can.reason} onClick={() => setAsking(r.repo)}>{S.sUpgrade}</Button>)}
            </div>
            {asking === r.repo && <UpgradeDialog repo={spaced(r.repo)} version={base} onGo={() => void upgrade(r.repo)} onCancel={() => setAsking(null)} />}
            {st?.state === 'busy' && <div className="rx-srow rx-catn" role="status" aria-live="polite"><span className="rx-m">{t('sUpgrading', { repo: r.name })}</span><ProgressBar /></div>}
            {st?.state === 'done' && <p className="rx-m rx-srow rx-catn" role="status">{t('sUpgraded', { repo: r.name })}</p>}
            {st?.state === 'error' && <div className="rx-merr"><MessageBar intent="error" role="alert"><MessageBarBody>{t('sUpgradeFailed', { repo: r.name, reason: st.message })}</MessageBarBody><MessageBarActions><Button size="small" onClick={() => setAsking(r.repo)}>{S.sUpgradeRetry}</Button></MessageBarActions></MessageBar></div>}
          </Fragment>
        );
      })}
      {cat.reactor && <p className="rx-srow rx-vbehind" role="status">{t('sCatalystReactor', { version: cat.reactor.latest })}</p>}
    </div>
  );
}
