/**
 * The Settings blocks that concern agents and Catalyst: the Catalyst repos, and the other repos with their commands, Install, and Autopilot.
 * Each block folds behind a row with its own chevron and a one-line summary, inside the Sweep card.
 */
import { prName } from './board';
import { Fail } from './notify';
import { Fragment, createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { repoLabel } from '@xerilium/catalyst-queue/settings';
import { ArrowClockwise16Regular, Spinner, ArrowDownload16Regular, Bot16Regular, Button, CheckmarkCircle16Regular, Circle16Regular, Warning16Regular, ChevronRight16Regular, Combobox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dismiss16Regular, InfoLabel, Link, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, MoreHorizontal16Regular, Option, OptionGroup, ProgressBar, Skeleton, SkeletonItem } from './genesis';
import { Callout, CalloutAction } from './callout';
import { COMMAND_STEPS, REPO_COMMANDS_KEY, fallbackCommand, parseRepoCommands, stringifyRepoCommands, type CommandStep } from '@xerilium/catalyst-queue/commands';
import { cleanVersion, compareVersions, isBehind } from '@xerilium/catalyst-queue/versions';
import type { AutopilotView, BranchMode, CatalystPr, CatalystPrFailure, CatalystView, CommandSource, CommandSuggestion, CommandsView, Pm, PmView, QueueHost, RepoCatalyst, UpgradeCheck, UpgradeMode } from './host';
import type { Values } from './policy';
import type { OpenOptions } from './pane';
import { linkOpen } from './links';
import { S, t } from './strings';
import { DEFAULT_COLLECTION_ICON, RepoIcon } from './icons';
import { repoIconOf } from './repoIcon';

type Save = (patch: Values, text: string) => Promise<void>;
const STEP_LABEL: Record<CommandStep, 'sCmdSweep' | 'sCmdReview' | 'sCmdUpdate' | 'sCmdLoop'> = { sweep: 'sCmdSweep', review: 'sCmdReview', update: 'sCmdUpdate', loop: 'sCmdLoop' };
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

/**
 * Opens a pull request inside Reactor, in the pane beside the board, as a click on a board row does. Settings gets it from the board page.
 * @req FR:reactor/board-page/settings.pr.open
 */
export const OpenPr = createContext<((url: string, o?: OpenOptions) => void) | undefined>(undefined);

/** The state of one install or upgrade run. */
type Run = { state: 'busy' } | { state: 'current' } | { state: 'done'; pr: CatalystPr; /** Autopilot was asked for. */ ap?: boolean } | { state: 'open'; pr: { number: number; url: string; listed?: boolean; autopilot?: boolean }; /** Found on load or refresh, not by a run. */ found?: boolean } | { state: 'branch'; branch: string; found?: boolean } | { state: 'error'; message: string; details?: string; generic?: boolean };

/**
 * A link to a pull request. A plain click opens it inside Reactor, in the pane beside the board; with no board page, the host loads it in its pane or a new tab.
 * A PR the host could not put on the board opens as a plain page.
 * @req FR:reactor/board-page/settings.pr.open
 * @req FR:reactor/board-page/settings.pr.open.plain
 */
function PrAnchor({ host, pr, children }: { host: QueueHost; pr: { url: string; listed?: boolean }; children: ReactNode }) {
  const openPr = useContext(OpenPr);
  const o = pr.listed === false ? { plain: true } : undefined;
  return <Link href={pr.url} {...linkOpen(pr.url, openPr ?? ((u, x) => (x ? host.open(u, x) : host.open(u))), o)}>{children}</Link>;
}

/**
 * A failure as a run state: the open PR of a leftover branch is the result, and a branch with no PR offers its two ways on.
 * @req FR:reactor/board-page/settings.pr.branch
 */
const failed = (e: unknown): Run => {
  const x = (e ?? {}) as Partial<CatalystPrFailure>;
  if (x.code === 'pr-open' && x.pr) return { state: 'open', pr: x.pr };
  if (x.code === 'branch-exists' && x.branch) return { state: 'branch', branch: x.branch };
  // A repo at the version is no failure. @req FR:reactor/board-page/settings.pr.done
  if (x.code === 'up-to-date') return { state: 'current' };
  return { state: 'error', message: fail(e), ...(typeof x.details === 'string' && x.details ? { details: x.details } : {}), ...(x.generic === true ? { generic: true } : {}) };
};

/**
 * What an install or upgrade is doing or did: the progress text over a full-width bar, the PR link, the choices for a leftover branch, or the failure in short words with the raw output behind Show details.
 * @req FR:reactor/board-page/settings.pr
 * @req FR:reactor/board-page/settings.pr.error
 * @req FR:reactor/board-page/settings.pr.branch
 * @req FR:reactor/board-page/settings.pr.open
 * @req FR:reactor/board-page/settings.pr.open.plain
 * @req FR:reactor/board-page/settings.pr.compact
 * @req FR:reactor/board-page/settings.pr.done
 */
function PrRun({ run, host, busy, done, current = '', failure, onRetry, onBranch, className = '', children, foundPr = S.sInstallPrOpen, foundBranch = S.sInstallBranchNoPr }: { run?: Run; host: QueueHost; busy: string; done: string; /** The words for a PR or a branch that a load found. */ foundPr?: string; foundBranch?: string; /** The words for a repo already up to date. */ current?: string; failure: (reason: string) => string; onRetry: () => void; onBranch: (mode: BranchMode) => void; className?: string; /** Shown under the link when done. */ children?: ReactNode }) {
  const [more, setMore] = useState(false);
  const id = useId();
  if (!run) return null;
  const link = (pr: { url: string; listed?: boolean }, text: string) => <PrAnchor host={host} pr={pr}>{text}</PrAnchor>;
  if (run.state === 'busy') return <div className={`rx-prun ${className}`} role="status" aria-live="polite"><p className="rx-m rx-progt">{busy}</p><ProgressBar /></div>;
  if (run.state === 'current') return <p className={`rx-m ${className}`} role="status">{current}</p>;
  if (run.state === 'done') return <div className={`rx-prdone ${className}`}><p className="rx-m" role="status">{done} {link(run.pr, S.sInstalledLink)}</p>{children}</div>;
  if (run.state === 'open') return <p className={`rx-m ${className}`} role="status">{run.found ? foundPr : S.sBranchPrOpen} {link(run.pr, t('sBranchPrLink', { pr: prName(/([^/]+\/[^/]+)\/pull\//i.exec(run.pr.url)?.[1] ?? '', run.pr.number) }))}</p>;
  if (run.state === 'branch') {
    return (
      <div className={`rx-brn ${className}`}>
        <p className="rx-m" role="status">{run.found ? foundBranch : t('sBranchNoPr', { branch: run.branch })}</p>
        <span className="rx-pfa"><Button size="small" appearance="primary" onClick={() => onBranch('reuse')}>{S.sBranchOpenPr}</Button><Button size="small" onClick={() => onBranch('new')}>{S.sBranchRestart}</Button></span>
      </div>
    );
  }
  return (
    <div className={`rx-prerr ${className}`}>
      <Callout tone="critical">
        {/* With no clear cause, the sentence names the repo by its friendly name and nothing more. @req FR:reactor/board-page/settings.pr.error */}
        <span className="rx-sbt">{run.generic ? failure('').trim() : failure(run.message)}</span>
        {run.details && <CalloutAction secondary aria-expanded={more} aria-controls={id} onClick={() => setMore(!more)}>{S.sPrDetails}</CalloutAction>}
        <CalloutAction onClick={onRetry}>{S.sUpgradeRetry}</CalloutAction>
      </Callout>
      {more && run.details && <pre id={id} className="rx-det">{run.details}</pre>}
    </div>
  );
}

/**
 * What the label sync did, under the pull request link: each failed label with its reason, or why it did not run.
 * @req FR:reactor/board-page/settings.commands.repos.install.labels
 */
function LabelsNote({ labels }: { labels: CatalystPr['labels'] }) {
  if (!labels) return null;
  if (!labels.applied) return <p className="rx-m rx-vbehind" role="status">{t('sInstallLabelsSkipped', { reason: labels.note ?? '' })}</p>;
  if (labels.failed.length === 0) return <p className="rx-m" role="status">{S.sInstallLabelsDone}</p>;
  return (
    <Callout tone="warn">
      <div className="rx-sbt">
        {t('sInstallLabelsFailed', { n: labels.failed.length })}
        <ul className="rx-pfl rx-lblf">{labels.failed.map((f) => <li key={f.label} className="rx-pfr"><span className="rx-pfi" aria-hidden><Dismiss16Regular /></span><span><b>{f.label}</b> <span className="rx-m">{f.reason}</span></span></li>)}</ul>
      </div>
    </Callout>
  );
}

/** The open folds of the Sweep card, kept across visits. */
const FOLDS = 'reactor.settings.folds';
/** The folds a jump to a section opens. @req FR:reactor/sweep-driver/gauge.popover.auto */
export const FoldRequest = createContext<string[]>([]);
const readFolds = (): Record<string, boolean> => { try { const x: unknown = JSON.parse(localStorage.getItem(FOLDS) ?? '{}'); return x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, boolean> : {}; } catch { return {}; } };

/**
 * One fold of the Sweep card: a row with its own chevron, its label, and a one-line summary, then its block nested at the shared indent when open.
 * A click anywhere on the row opens or closes it, and the choice is kept.
 * @req FR:reactor/sweep-driver/settings.card.fold
 * @req FR:reactor/board-page/settings.nest
 */
export function Fold({ id, label, title, show, hide, summary, testid, action, children, open: start = false }: { id: string; label: string; /** The label, with an info icon when it has one. */ title?: ReactNode; show: string; hide: string; summary?: ReactNode; testid?: string; /** A control at the end of the header, such as the state button. */ action?: ReactNode; children: ReactNode; /** Open by default. */ open?: boolean }) {
  const [open, setOpen] = useState(() => readFolds()[id] ?? start);
  const toggle = () => setOpen((o) => { const next = !o; try { localStorage.setItem(FOLDS, JSON.stringify({ ...readFolds(), [id]: next })); } catch { /* no storage */ } return next; });
  const wanted = useContext(FoldRequest).includes(id);
  useEffect(() => { if (wanted) setOpen(true); }, [wanted]);
  const body = `rx-fold-${id}`;
  return (
    <section className="rx-sfold" aria-label={label}>
      <div className="rx-srow rx-fold" onClick={(e) => { if (!(e.target as HTMLElement).closest('button:not(.rx-chev2), a, [role=dialog]')) toggle(); }}>
        <button type="button" className="rx-chev2" aria-expanded={open} aria-controls={body} aria-label={open ? hide : show} onClick={(e) => { e.stopPropagation(); toggle(); }}><ChevronRight16Regular aria-hidden /></button>
        <span className="rx-grow">{title ?? label}</span>
        {!open && summary !== undefined && <span className="rx-m rx-fsum" data-testid={testid}>{summary}</span>}
        {action}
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

/** The count line of the Other repos fold: the repos, and how many have no Autopilot label. @req FR:reactor/board-page/settings.commands.repos */
export const commandsSummary = (cat: CatalystView | null, count: number, noAp = 0): string => (!cat ? S.sHealthReading
  : [count === 0 ? S.sCommandsNoRepos : count === 1 ? S.sCommandsOneRepo : t('sCommandsRepos', { count }), noAp === 1 ? S.sHealthNoAutopilotOne : noAp > 1 ? t('sHealthNoAutopilot', { n: noAp }) : ''].filter(Boolean).join(' · '));

/**
 * The install state a load or a refresh found: an open install PR, else the install branch with no PR. A merged or closed PR shows nothing.
 * @req FR:reactor/board-page/settings.install.state
 */
export const installRun = (i?: RepoCatalyst): Run | undefined =>
  i?.installPr?.state === 'open' ? { state: 'open', pr: i.installPr, found: true } : i?.installBranch ? { state: 'branch', branch: i.installBranch, found: true } : undefined;

/**
 * The upgrade state a load or a refresh found, as for an install.
 * @req FR:reactor/board-page/settings.catalyst.upgrade.state
 */
export const upgradeRun = (i?: RepoCatalyst): Run | undefined =>
  i?.upgradePr?.state === 'open' ? { state: 'open', pr: i.upgradePr, found: true } : i?.upgradeBranch ? { state: 'branch', branch: i.upgradeBranch, found: true } : undefined;

/** The inputs of an install. */
type InstallInput = { platform: string[]; labels: boolean; pm: Pm };

/**
 * The head of one other repo: its name, `No Autopilot` when it has no Autopilot label, and a `⋯` menu with Install Catalyst… and Enable Autopilot….
 * Install asks first, then shows its progress and the pull request under the head.
 * @req FR:reactor/board-page/settings.commands.repos.menu
 * @req FR:reactor/board-page/settings.commands.repos.install
 * @req FR:reactor/board-page/settings.commands.repos.install.labels
 * @req FR:reactor/board-page/settings.menus
 * @req FR:reactor/app/host.install.can
 * @req FR:reactor/board-page/settings.install.state
 * @req FR:reactor/board-page/settings.install.refresh
 */
function OtherRepoHead({ host, repo, name = repo, can, ap, info, onRefresh }: { host: QueueHost; repo: string; /** The friendly name of the repo. */ name?: string; /** Whether an install can run here, and why not. */ can: { ok: boolean; reason?: string }; ap?: AutopilotHandle; /** What the host knows of Catalyst here. */ info?: RepoCatalyst; /** Reads the repo again. */ onRefresh?: () => Promise<void> }) {
  const [run, setRun] = useState<Run | undefined>(() => installRun(info));
  // A new read shows its state, unless a run is busy.
  useEffect(() => { setRun((r) => (r?.state === 'busy' ? r : installRun(info) ?? (r?.state === 'done' ? r : undefined))); }, [info]);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    if (!onRefresh) return;
    setRefreshing(true);
    try { await onRefresh(); } catch (e) { setRun({ state: 'error', message: t('sRepoRefreshFailed', { repo: name, reason: fail(e) }) }); } finally { setRefreshing(false); }
  };
  const [asking, setAsking] = useState(false);
  // The inputs of the last install, so a leftover-branch choice runs with the same ones.
  const last = useRef<InstallInput>({ platform: ['claude'], labels: true, pm: 'npm' });
  const install = async (i: InstallInput, branch?: BranchMode) => {
    if (!host.installCatalyst) return;
    setAsking(false);
    last.current = i;
    setRun({ state: 'busy' });
    try { setRun({ state: 'done', pr: await host.installCatalyst({ repo, platform: i.platform, setup: 'auto', labels: i.labels, pm: i.pm, ...(branch ? { branch } : {}) }) }); }
    catch (e) { setRun(failed(e)); }
  };
  // An install from a branch that is there fails, so the branch offers its own ways on in place of Install.
  const settled = run?.state === 'done' || run?.state === 'open' || run?.state === 'branch';
  const noAp = !!ap?.off(repo);
  const canInstall = !!host.installCatalyst && !settled;
  const canAp = noAp && !!ap?.can;
  return (
    <>
      <div className="rx-cmdhead">
        <div className="rx-cmdname" title={repo}>{name}</div>
        {noAp && <span className="rx-m rx-noap" title={S.sEnableAutopilotTip}>{S.sOtherNoAutopilot}</span>}
        {(canInstall || canAp || onRefresh) && (
          <Menu>
            <MenuTrigger disableButtonEnhancement><Button size="small" appearance="subtle" className="rx-mb" icon={<MoreHorizontal16Regular />} aria-label={t('sMoreFor', { name })} /></MenuTrigger>
            <MenuPopover>
              <MenuList>
                {canInstall && <MenuItem icon={<ArrowDownload16Regular />} disabled={!can.ok || run?.state === 'busy'} title={can.ok ? undefined : can.reason} onClick={() => setAsking(true)}>{S.sInstallItem}</MenuItem>}
                {onRefresh && <MenuItem icon={<ArrowClockwise16Regular />} disabled={refreshing || run?.state === 'busy'} onClick={() => void refresh()}>{S.sRepoRefresh}</MenuItem>}
                {canAp && <MenuItem icon={<Bot16Regular />} disabled={ap!.busy(repo)} title={S.sEnableAutopilotTip} onClick={() => ap!.ask(repo)}>{S.sHealthAutopilotGo}</MenuItem>}
              </MenuList>
            </MenuPopover>
          </Menu>
        )}
      </div>
      {host.installCatalyst && !can.ok && !settled && <p className="rx-m rx-inst rx-vbehind" role="status">{t('sInstallOff', { reason: can.reason ?? '' })}</p>}
      {asking && <InstallDialog host={host} repo={repo} name={name} onGo={(platform, labels, pm) => void install({ platform, labels, pm })} onCancel={() => setAsking(false)} />}
      <PrRun run={run} host={host} className="rx-inst" busy={t('sInstalling', { repo: name })} done={t('sInstalled', { repo: name })} failure={(reason) => t('sInstallFailed', { repo: name, reason })}
        onRetry={() => setAsking(true)} onBranch={(mode) => void install(last.current, mode)}>
        {run?.state === 'done' && <LabelsNote labels={run.pr.labels} />}
      </PrRun>
    </>
  );
}

/**
 * The Other repos block: for each repo in a collection that does not use Catalyst, a head with its `⋯` menu (Install Catalyst… and Enable Autopilot…), then a Sweep, Review, and Update field.
 * An empty field runs the built-in guidance. The suggestions come from every agent platform found, under a header for each source, and each repo says which local clone its own commands come from.
 * @req FR:reactor/board-page/settings.commands.repos
 * @req FR:reactor/board-page/settings.commands.repos.menu
 * @req FR:reactor/board-page/settings.commands.fallback
 * @req FR:reactor/board-page/settings.commands.hint
 * @req FR:reactor/board-page/settings.commands.none
 * @req FR:reactor/board-page/settings.commands.suggest
 * @req FR:reactor/board-page/settings.commands.suggest.source
 * @req FR:reactor/board-page/settings.commands.suggest.platform
 * @req FR:reactor/board-page/settings.commands.suggest.clone
 * @req FR:reactor/board-page/settings.nest
 */
export function CommandsBlock({ host, values, save, cat: loaded, loading, repos, file = '', ap, names }: { host: QueueHost; /** The friendly repo names. */ names?: Record<string, string>; values: Values; save: Save; cat: CatalystView | null; loading: boolean; /** The repos that the policy names in a collection and that show on the board. */ repos: string[]; /** The config file, for the fix when no clone is found. */ file?: string; /** Autopilot per repo. */ ap?: AutopilotHandle }) {
  const saved = parseRepoCommands(values[REPO_COMMANDS_KEY]);
  // A refresh of one repo puts its new answer over the loaded one; a repo that now has Catalyst leaves. @req FR:reactor/board-page/settings.install.refresh
  const [over, setOver] = useState<Record<string, RepoCatalyst>>({});
  const cat = loaded && Object.keys(over).length ? { ...loaded, repos: { ...loaded.repos, ...over } } : loaded;
  const refreshOf = host.refreshCatalyst ? (repo: string) => async () => { const v = await host.refreshCatalyst!(repo); setOver((o) => ({ ...o, [repo]: v })); } : undefined;
  // Install needs Git, Node.js, and the GitHub CLI; the item is off with the reason when one is missing. @req FR:reactor/app/host.install.can
  const [can, setCan] = useState<{ ok: boolean; reason?: string }>({ ok: true });
  useEffect(() => { let live = true; if (host.installCatalyst) host.canInstallCatalyst?.().then((c) => { if (live) setCan(c); }).catch(() => undefined); return () => { live = false; }; }, [host]);
  const [found, setFound] = useState<CommandsView | null>(null);
  const others = plainRepos(cat, repos);
  const key = others.join(',');
  useEffect(() => { let live = true; host.commands?.(key ? key.split(',') : []).then((c) => { if (live) setFound(c); }).catch(() => undefined); return () => { live = false; }; }, [host, key]);
  const edit = (repo: string, step: CommandStep, text: string) => {
    const now = parseRepoCommands(values[REPO_COMMANDS_KEY]);
    const k = repo.toLowerCase();
    const next = { ...now, [k]: { ...now[k], [step]: text.trim() } };
    const out = stringifyRepoCommands(next);
    if (out !== (values[REPO_COMMANDS_KEY] ?? '')) void save({ [REPO_COMMANDS_KEY]: out }, t('sToastCommand', { name: `${repoLabel(repo, names)} ${S[STEP_LABEL[step]]}` }));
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
      {cat && Object.values(cat.repos).some((v) => v.catalyst) && <p className="rx-note rx-srow" data-testid="commands-catalyst-note">{S.sCmdCatalystNote}</p>}
      {others.map((repo) => {
        const mine = found?.repos[repo];
        const groups = groupCommands(found?.commands ?? [], mine?.commands, cannot);
        return (
          <div className="rx-cmdrepo" key={repo} role="group" aria-label={repoLabel(repo, names)}>
            <OtherRepoHead host={host} repo={repo} name={repoLabel(repo, names)} can={can} ap={ap} info={cat?.repos[repo]} {...(refreshOf ? { onRefresh: refreshOf(repo) } : {})} />
            {mine && !mine.path && <p className="rx-vbehind rx-inst" data-testid="commands-clone">{mine.clone ? t('sCmdNoClone', { repo: repoLabel(repo, names), path: mine.clone }) : t('sCmdNoCloneSet', { repo: repoLabel(repo, names), file: file || '~/.xe/config/reactor.json' })}</p>}
            {COMMAND_STEPS.map((step) => {
              const own = saved[repo.toLowerCase()]?.[step] ?? '';
              const tip = step === 'sweep' ? S.sCmdSweepFallback : fallbackCommand(step).replaceAll('{repo}', repo);
              return <CommandField key={step} repo={repoLabel(repo, names)} step={step} saved={own} place={S.sCmdPlaceholder} tip={tip} groups={groups} onSave={(text) => edit(repo, step, text)} />;
            })}
          </div>
        );
      })}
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
 * @req FR:reactor/board-page/settings.commands.repos.install.pm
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
 * @req FR:reactor/board-page/settings.commands.repos.install
 * @req FR:reactor/board-page/settings.commands.repos.install.labels
 * @req FR:reactor/board-page/settings.commands.repos.install.pm
 * @req FR:reactor/app/host.install.inputs
 */
function InstallDialog({ host, repo, name = repo, onGo, onCancel }: { host?: QueueHost; repo: string; /** The friendly name of the repo. */ name?: string; onGo: (platform: string[], labels: boolean, pm: Pm) => void; onCancel: () => void }) {
  const [picked, setPicked] = useState<string[]>(['claude']);
  const [labels, setLabels] = useState(true);
  const [pm, setPm] = useState<Pm>('npm');
  const go = useFirstFocus();
  return (
    <Dialog open modalType="alert" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface aria-label={t('sInstallTitle', { repo: name })}>
        <DialogBody>
          <DialogTitle>{t('sInstallTitle', { repo: name })}</DialogTitle>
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

/** The Autopilot option of an upgrade dialog, on by default. @req FR:reactor/board-page/settings.catalyst.upgrade */
function AutopilotOption({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return <div className="rx-instp"><label className="rx-instl"><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} /> {S.sUpgradeAutopilot}</label></div>;
}

/** What an upgrade dialog asks the host to do. */
type UpgradeAsk = { autopilot: boolean; mode?: UpgradeMode };

/**
 * The confirm dialog of an upgrade: a sentence on what Reactor does, and Enable Autopilot on the PR, on by default. Nothing runs until the owner confirms.
 * For a repo with an upgrade branch and no PR, the dialog first asks the host whether the branch targets the latest release: if it does, Open PR uses the branch;
 * if not, Update branch resets it and upgrades. Both offer New branch. A host that cannot check is taken to say the branch is current.
 * @req FR:reactor/board-page/settings.catalyst.upgrade
 * @req FR:reactor/board-page/settings.catalyst.upgrade.branch
 */
function UpgradeDialog({ host, repo, name, version, branch, onGo, onFound, onCancel }: { host?: QueueHost; repo: string; name: string; version: string; /** The repo has an upgrade branch and no PR. */ branch?: boolean; onGo: (o: UpgradeAsk) => void; /** The check found a PR that was opened since. */ onFound: (pr: NonNullable<UpgradeCheck['pr']>) => void; onCancel: () => void }) {
  const [ap, setAp] = useState(true);
  const [check, setCheck] = useState<UpgradeCheck | 'busy' | 'none'>(branch ? 'busy' : 'none');
  useEffect(() => {
    if (!branch) return;
    if (!host?.upgradeCheck) { setCheck('none'); return; }
    let live = true;
    host.upgradeCheck(repo).then((c) => { if (!live) return; if (c.pr) onFound(c.pr); else setCheck(c); }).catch(() => { if (live) setCheck('none'); });
    return () => { live = false; };
  }, [host, repo, branch]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = useFirstFocus();
  const title = t('sUpgradeTitle', { scope: name, version });
  const checking = check === 'busy';
  const latest = check === 'none' || (typeof check === 'object' && check.targetsLatest);
  return (
    <Dialog open modalType="alert" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface aria-label={title}>
        <DialogBody>
          <DialogTitle>{title}</DialogTitle>
          <DialogContent>
            <p className="rx-m" role={checking ? 'status' : undefined}>{!branch ? S.sUpgradeDetail : checking ? S.sUpgradeChecking : latest ? S.sUpgradeBranchLatest : S.sUpgradeBranchOld}</p>
            <AutopilotOption on={ap} onChange={setAp} />
          </DialogContent>
          <DialogActions>
            {!branch
              ? <Button ref={go} appearance="primary" onClick={() => onGo({ autopilot: ap })}>{S.sUpgrade}</Button>
              : <Button ref={go} appearance="primary" disabledFocusable={checking} onClick={() => { if (!checking) onGo({ autopilot: ap, mode: latest ? 'reuse' : 'reset' }); }}>{checking ? S.sUpgrade : latest ? S.sUpgradeOpenPr : S.sUpgradeUpdateBranch}</Button>}
            {branch && !checking && <Button onClick={() => onGo({ autopilot: ap, mode: 'new' })}>{S.sUpgradeNewBranch}</Button>}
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
 * The confirm dialog of Upgrade all: each out-of-date repo with a check box, all checked, and Enable Autopilot on the PR, on by default. Nothing runs until the owner confirms.
 * @req FR:reactor/board-page/settings.catalyst.all.pick
 */
function UpgradeAllDialog({ repos, version, onGo, onCancel }: { repos: { repo: string; name: string }[]; version: string; onGo: (repos: string[], autopilot: boolean) => void; onCancel: () => void }) {
  const [picked, setPicked] = useState<string[]>(repos.map((r) => r.repo));
  const [ap, setAp] = useState(true);
  const go = useFirstFocus();
  const title = t('sUpgradeTitle', { scope: t('sUpgradeScopeRepos', { n: repos.length }), version });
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
            <AutopilotOption on={ap} onChange={setAp} />
          </DialogContent>
          <DialogActions>
            <Button ref={go} appearance="primary" disabled={picked.length === 0} onClick={() => onGo(repos.map((r) => r.repo).filter((r) => picked.includes(r)), ap)}>{S.sUpgrade}</Button>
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
 * The Catalyst repos block of the Sweep card, folded by default behind a summary of what needs the owner.
 * Inside: the Catalyst versions in two groups (Needs upgrade, open; Up to date, folded), and the Catalyst repos without the Autopilot label with Upgrade via PR, which runs `catalyst init` again.
 * A repo that does not use Catalyst is in Other repos, not here.
 * Rows sort by collection, in the order of the Collections list, then by friendly name, under a header for each collection; a repo row starts at the left edge of the collection name.
 * The block keeps its size while it reads.
 * @req FR:reactor/board-page/settings.health
 * @req FR:reactor/board-page/settings.health.size
 * @req FR:reactor/board-page/settings.health.autopilot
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
export function CatalystHealth({ host, cat: loaded, loading, names = {}, icons = {}, groups = [], ap }: { host?: QueueHost; cat: CatalystView | null; loading: boolean; /** Friendly repo names by lower-case `owner/repo`. */ names?: Record<string, string>; /** The icon the owner chose for each repo, by lower-case `owner/repo`. */ icons?: Record<string, string>; /** The collections in the order of the Settings list. */ groups?: CatalystGroup[]; /** Autopilot per repo. */ ap?: AutopilotHandle }) {
  const [open, setOpen] = useState({ needs: true, ok: false, ap: true });
  // A refresh of one repo puts its new answer over the loaded one. @req FR:reactor/board-page/settings.catalyst.upgrade.refresh
  const [over, setOver] = useState<Record<string, RepoCatalyst>>({});
  const cat = loaded && Object.keys(over).length ? { ...loaded, repos: { ...loaded.repos, ...over } } : loaded;
  const [own, setRuns] = useState<Record<string, Run>>({});
  // A run of this page wins; else the state the load found. @req FR:reactor/board-page/settings.catalyst.upgrade.state
  const runs: Record<string, Run> = { ...Object.fromEntries(Object.entries(cat?.repos ?? {}).flatMap(([r, v]) => { const u = upgradeRun(v); return u ? [[r, u]] : []; })), ...own };
  const live = useRef(runs);
  live.current = runs;
  // The Autopilot choice of the last Upgrade all, for Retry failed.
  const ap0 = useRef(true);
  const [refreshing, setRefreshing] = useState<string | null>(null);
  const refresh = async (repo: string) => {
    if (!host?.refreshCatalyst) return;
    setRefreshing(repo);
    try { const v = await host.refreshCatalyst(repo); setOver((o) => ({ ...o, [repo]: v })); setApOn((m) => { const { [repo]: _, ...rest } = m; return rest; }); setRuns((m) => { const { [repo]: _, ...rest } = m; return rest; }); }
    catch (e) { setRuns((m) => ({ ...m, [repo]: { state: 'error', message: t('sRepoRefreshFailed', { repo: nameOf(repo), reason: fail(e) }) } })); }
    finally { setRefreshing(null); }
  };
  const [asking, setAsking] = useState<string | null>(null);
  // Autopilot on an upgrade PR, once the page learned or set it, and why it could not be set. @req FR:reactor/board-page/settings.catalyst.upgrade.autopilot
  const [apOn, setApOn] = useState<Record<string, boolean>>({});
  const [apErr, setApErr] = useState<Record<string, string>>({});
  // The repos where Enable Autopilot is running.
  const [apBusy, setApBusy] = useState<Record<string, boolean>>({});
  const [all, setAll] = useState<'ask' | 'busy' | { ok: number; n: number; failed: string[]; retrying?: boolean } | null>(null);
  const body = useRef<HTMLDivElement>(null);
  // Upgrade needs Git, Node.js, and the GitHub CLI. @req FR:reactor/board-page/settings.catalyst.upgrade.off @req FR:reactor/app/host.install.can
  const [can, setCan] = useState<{ ok: boolean; reason?: string }>({ ok: true });
  useEffect(() => { let live = true; if (host?.upgradeCatalyst) host.canInstallCatalyst?.().then((c) => { if (live) setCan(c); }).catch(() => undefined); return () => { live = false; }; }, [host]);
  const reading = loading || !cat || (ap ? !ap.ready : false);
  // The block keeps the height it had with its rows, so the next read reserves it. @req FR:reactor/board-page/settings.health.size
  useLayoutEffect(() => { if (!reading && body.current) { try { localStorage.setItem(HEALTH_H, String(Math.round(body.current.getBoundingClientRect().height))); } catch { /* no storage */ } } });

  const base = cat ? cleanVersion(cat.current) ?? cat.current : '';
  const groupOf = (repo: string) => { const i = groups.findIndex((g) => g.repos.some((r) => r.toLowerCase() === repo.toLowerCase())); return i < 0 ? groups.length : i; };
  const nameOf = (repo: string) => repoLabel(repo, names);
  const byGroup = (a: { group: number; name: string }, b: { group: number; name: string }) => a.group - b.group || a.name.localeCompare(b.name);
  const all_: CatRow[] = cat ? Object.entries(cat.repos).filter(([, v]) => v.catalyst).map(([repo, v]) => ({ repo, ...(v.version ? { version: v.version } : {}), behind: isBehind(v.version, cat.current), name: nameOf(repo), group: groupOf(repo) })).sort(byGroup) : [];
  const behind = all_.filter((r) => r.behind);
  const current = all_.filter((r) => !r.behind);
  // The Catalyst repos that the host says have no Autopilot label. @req FR:reactor/board-page/settings.health.autopilot
  const noAp = ap ? all_.filter((r) => ap.off(r.repo)) : [];

  /** One upgrade; true when it opened a PR or found one open. */
  const upgrade = async (repo: string, o: UpgradeAsk = { autopilot: true }): Promise<boolean> => {
    if (!host?.upgradeCatalyst) return false;
    setAsking(null);
    setRuns((m) => ({ ...m, [repo]: { state: 'busy' } }));
    try { const pr = await host.upgradeCatalyst({ repo, version: base, autopilot: o.autopilot, ...(o.mode ? { mode: o.mode } : {}) }); setApOn((m) => { const { [repo]: _, ...rest } = m; return rest; }); setRuns((m) => ({ ...m, [repo]: { state: 'done', pr, ap: o.autopilot } })); return true; }
    catch (e) { const run = failed(e); setRuns((m) => ({ ...m, [repo]: run })); return run.state === 'open' || run.state === 'current'; }
  };
  /** Adds the Autopilot label to the upgrade PR of a row. */
  const enableAp = async (repo: string, number: number) => {
    if (!host?.enableUpgradeAutopilot) return;
    setApErr((m) => { const { [repo]: _, ...rest } = m; return rest; });
    setApBusy((m) => ({ ...m, [repo]: true }));
    try { await host.enableUpgradeAutopilot({ repo, number }); setApOn((m) => ({ ...m, [repo]: true })); }
    catch (e) { setApErr((m) => ({ ...m, [repo]: t('sUpgradeAutopilotFailed', { repo: nameOf(repo), reason: fail(e) }) })); }
    finally { setApBusy((m) => { const { [repo]: _, ...rest } = m; return rest; }); }
  };
  /** Asks the host about the PR of a row whose Autopilot state the load did not give. */
  const learnAp = (repo: string) => {
    if (!host?.upgradeCheck || apOn[repo] !== undefined) return;
    host.upgradeCheck(repo).then((c) => { if (c.pr) setApOn((m) => ({ ...m, [repo]: c.pr!.autopilot })); }).catch(() => undefined);
  };
  /**
   * Upgrade all: the picked repos one at a time, past any failure, then a count and the repos that failed.
   * @req FR:reactor/board-page/settings.catalyst.all.run
   * @req FR:reactor/board-page/settings.catalyst.all.retry
   */
  const upgradeAll = async (repos: string[], autopilot: boolean) => {
    ap0.current = autopilot;
    setAll('busy');
    const bad: string[] = [];
    for (const repo of repos) if (!(await upgrade(repo, { autopilot }))) bad.push(repo);
    setAll({ ok: repos.length - bad.length, n: repos.length, failed: bad });
  };
  /**
   * Retry failed: the failed repos again, one at a time in their order; one that upgraded or has an open PR since counts as done.
   * @req FR:reactor/board-page/settings.catalyst.all.retry
   */
  const retryFailed = async (repos: string[]) => {
    setAll((a) => (a && typeof a === 'object' ? { ...a, retrying: true } : a));
    for (const repo of repos) {
      const ok = settled(repo, live.current) || (await upgrade(repo, { autopilot: ap0.current }));
      if (ok) setAll((a) => (a && typeof a === 'object' ? { ...a, ok: a.ok + 1, failed: a.failed.filter((r) => r !== repo) } : a));
    }
    setAll((a) => (a && typeof a === 'object' ? { ...a, retrying: false } : a));
  };
  const canUpgrade = !!host?.upgradeCatalyst && /^\d+\.\d+\.\d+$/.test(base);
  // An open PR takes the place of Upgrade. @req FR:reactor/board-page/settings.catalyst.upgrade.state
  const hasPr = (repo: string) => { const st = runs[repo]?.state; return st === 'done' || st === 'open' || st === 'current'; };
  // Upgrade all leaves out a repo with an open PR or a branch. @req FR:reactor/board-page/settings.catalyst.upgrade.state
  const settled = (repo: string, m: Record<string, Run> = runs) => { const st = m[repo]?.state; return st === 'done' || st === 'open' || st === 'current' || st === 'branch'; };
  const pickable = () => behind.filter((r) => !settled(r.repo));
  const head = (g: number, i: number, list: { group: number }[]) => (i === 0 || list[i - 1]!.group !== g) && (
    <div className="rx-srow rx-catg" role="heading" aria-level={4}><span className="rx-cati" aria-hidden><RepoIcon value={groups[g] ? (groups[g]!.icon ?? DEFAULT_COLLECTION_ICON) : DEFAULT_COLLECTION_ICON} /></span><span className="rx-grow">{groups[g]?.name ?? S.sCatalystGroupOther}</span></div>
  );
  const prOf = (st?: Run) => (st?.state === 'done' || st?.state === 'open' ? st.pr : undefined);
  const apOf = (repo: string, st?: Run) => apOn[repo] ?? (st?.state === 'done' ? st.ap : st?.state === 'open' ? st.pr.autopilot : undefined);
  /**
   * The action of a row: the PR link, with a robot before the number when the PR has Autopilot, else Upgrade.
   * @req FR:reactor/board-page/settings.catalyst.upgrade.state
   */
  const action = (r: CatRow, st: Run | undefined, tip?: string) => {
    const pr = prOf(st);
    if (pr && host) return <PrAnchor host={host} pr={pr}>{apBusy[r.repo] ? <span className="rx-apon"><Spinner size="extra-tiny" aria-label={S.sUpgradeAutopilotBusy} /></span> : apOf(r.repo, st) === true && <span className="rx-apon" role="img" aria-label={S.sUpgradeAutopilotOn} title={S.sUpgradeAutopilotOn}><Bot16Regular aria-hidden /></span>}{t('sBranchPrLink', { pr: prName(r.repo, pr.number) })}</PrAnchor>;
    if (canUpgrade && !hasPr(r.repo)) return <Button size="small" appearance="outline" disabledFocusable={!can.ok || st?.state === 'busy'} title={can.ok ? tip : can.reason} onClick={() => setAsking(r.repo)}>{S.sUpgrade}</Button>;
    return null;
  };
  /** The row of a Catalyst repo: icon, name, installed version, action, and menu, in fixed columns. @req FR:reactor/board-page/settings.catalyst.cols */
  const row = (r: CatRow, menu: ReactNode, act: ReactNode, o: { role?: boolean } = {}) => (
    <div className="rx-srow rx-catr" {...(o.role ? { role: 'group', 'aria-label': r.name } : {})}>
      <span className="rx-cati" aria-hidden><RepoIcon value={icons[r.repo.toLowerCase()] ?? repoIconOf(r.repo)} /></span>
      <span className="rx-grow" title={r.repo}>{r.name}</span>
      <span className="rx-m rx-catv" data-tone={r.behind ? 'warn' : undefined} {...(r.version ? {} : { title: S.sCatalystNoVersion })}>{r.version ? <span className="rx-mono">{r.version}</span> : S.sCatalystNoVersion}</span>
      <span className="rx-cata">{act}</span>
      <span className="rx-catm">{menu}</span>
    </div>
  );
  /** What sits under a row: progress, a failure, or an up to date line, and a failed Autopilot. */
  const under = (r: CatRow, st?: Run) => (
    <>
      {host && st && (st.state === 'busy' || st.state === 'current' || st.state === 'error') && <PrRun run={st} host={host} className="rx-catn" busy={t('sUpgrading', { repo: r.name })} done="" current={t('sUpToDate', { repo: r.name })} failure={(reason) => t('sUpgradeFailed', { repo: r.name, reason })} onRetry={() => setAsking(r.repo)} onBranch={() => undefined} />}
      <Fail id={`autopilot:${r.repo}`} text={apErr[r.repo]} />
    </>
  );
  const versions = (list: CatRow[]) => list.map((r, i) => {
    const st = runs[r.repo];
    const pr = prOf(st);
    const canAp = !!host?.enableUpgradeAutopilot && !!pr && apOf(r.repo, st) !== true;
    // @req FR:reactor/board-page/settings.catalyst.upgrade.refresh @req FR:reactor/board-page/settings.catalyst.upgrade.autopilot
    const menu = r.behind && (host?.refreshCatalyst || canAp || (!!host?.enableUpgradeAutopilot && !!pr)) ? (
      <Menu onOpenChange={(_, d) => { if (d.open && pr && apOf(r.repo, st) === undefined) learnAp(r.repo); }}>
        <MenuTrigger disableButtonEnhancement><Button size="small" appearance="subtle" className="rx-mb" icon={<MoreHorizontal16Regular />} aria-label={t('sMoreFor', { name: r.name })} /></MenuTrigger>
        <MenuPopover>
          <MenuList>
            {host?.refreshCatalyst && <MenuItem icon={<ArrowClockwise16Regular />} disabled={refreshing === r.repo || st?.state === 'busy'} onClick={() => void refresh(r.repo)}>{S.sRepoRefresh}</MenuItem>}
            {canAp && <MenuItem icon={<Bot16Regular />} onClick={() => void enableAp(r.repo, pr!.number)}>{S.sUpgradeAutopilotItem}</MenuItem>}
          </MenuList>
        </MenuPopover>
      </Menu>
    ) : null;
    return (
      <Fragment key={r.repo}>
        {head(r.group, i, list)}
        {row(r, menu, r.behind ? action(r, st) : null)}
        {under(r, st)}
      </Fragment>
    );
  });
  /** The Catalyst repos without Autopilot: Upgrade runs `catalyst init` again, which adds the label. @req FR:reactor/board-page/settings.health.autopilot */
  const autopilots = noAp.map((r, i) => {
    const st = runs[r.repo];
    return (
      <Fragment key={r.repo}>
        {head(r.group, i, noAp)}
        {row(r, null, action(r, st, S.sHealthAutopilotTip), { role: true })}
        {!r.behind && under(r, st)}
      </Fragment>
    );
  });
  /** The versions of a list as the header says them: up to two as they are, else a range. @req FR:reactor/board-page/settings.catalyst.summary */
  const onVersions = (list: CatRow[]): string => {
    const tally = new Map<string, number>();
    for (const r of list) if (r.version) tally.set(r.version, (tally.get(r.version) ?? 0) + 1);
    const v = [...tally].sort(([a], [b]) => compareVersions(b, a));
    if (v.length <= 2) return v.map(([ver, n]) => t('sCatalystOnVersion', { n, version: ver })).join(' · ');
    return t('sCatalystOnRange', { n: v.reduce((sum, [, n]) => sum + n, 0), min: v[v.length - 1]![0], max: v[0]![0] });
  };
  const needsHelp = [onVersions(behind), t('sCatalystLatest', { version: base })].filter(Boolean).join(' · ');
  const okVersioned = current.filter((r) => r.version).length;
  const okHelp = okVersioned ? t('sCatalystOnVersion', { n: okVersioned, version: base }) : '';
  const section = (key: keyof typeof open, label: string, n: number, rows: ReactNode, extra?: ReactNode, title?: ReactNode, help?: string) => n > 0 && (
    <section className="rx-catset" aria-label={label}>
      <div className="rx-srow rx-fold rx-catf" onClick={(e) => { if (!(e.target as HTMLElement).closest('button:not(.rx-chev2), .rx-infol')) setOpen((o) => ({ ...o, [key]: !o[key] })); }}>
        <button type="button" className="rx-chev2" aria-expanded={open[key]} aria-label={t(open[key] ? 'sCatalystGroupHide' : 'sCatalystGroupShow', { group: label })} onClick={(e) => { e.stopPropagation(); setOpen((o) => ({ ...o, [key]: !o[key] })); }}><ChevronRight16Regular aria-hidden /></button>
        <span className="rx-grow" data-behind={(key === 'needs') || undefined}>{title ?? label}</span>
        {help ? <span className="rx-m rx-cnt rx-cathelp">{help}</span> : <span className="rx-m rx-cnt">{n}</span>}
        {extra}
      </div>
      {key === 'needs' && all === 'ask' && <UpgradeAllDialog repos={pickable().map((r) => ({ repo: r.repo, name: r.name }))} version={base} onGo={(repos, autopilot) => void upgradeAll(repos, autopilot)} onCancel={() => setAll(null)} />}
      {open[key] && <div className="rx-hsub" role="group" aria-label={label}>{rows}</div>}
    </section>
  );
  /** The one action of the Needs upgrade header: Retry after a run with failures, else Upgrade all. @req FR:reactor/board-page/settings.catalyst.all.retry */
  const allAction = () => {
    if (all && typeof all === 'object' && all.failed.length > 0) return <Button size="small" appearance="outline" disabled={!!all.retrying} onClick={(e) => { e.stopPropagation(); void retryFailed(all.failed); }}>{t('sUpgradeRetryFailed', { n: all.failed.length })}</Button>;
    // @req FR:reactor/board-page/settings.catalyst.all
    return canUpgrade && can.ok && pickable().length > 1 ? <Button size="small" appearance="outline" disabled={all === 'busy'} onClick={(e) => { e.stopPropagation(); setAll('ask'); }}>{S.sUpgradeAll}</Button> : undefined;
  };
  const parts = [behind.length === 1 ? S.sHealthUpgradeOne : behind.length ? t('sHealthUpgrade', { n: behind.length }) : '', noAp.length === 1 ? S.sHealthNoAutopilotOne : noAp.length ? t('sHealthNoAutopilot', { n: noAp.length }) : ''].filter(Boolean);
  const summary = reading ? S.sHealthReading : parts.length ? <span className="rx-vbehind">{parts.join(' · ')}</span> : S.sHealthOk;
  return (
    <Fold id="health" label={S.sHealth} show={S.sHealthShow} hide={S.sHealthHide} summary={summary} testid="health-summary">
      {reading ? (cat || loading ? <HealthSkeleton /> : <p className="rx-note rx-srow" role="status">{S.sCatalystNone}</p>) : (
        <div ref={body} className="rx-health rx-cat">
          {/* One line for the tools Upgrade needs. @req FR:reactor/board-page/settings.catalyst.upgrade.off @req FR:reactor/app/host.install.can */}
          {!can.ok && canUpgrade && (behind.length > 0 || noAp.length > 0) && <p className="rx-m rx-srow rx-vbehind" role="status" data-testid="upgrade-off">{t('sUpgradeOff', { reason: can.reason ?? '' })}</p>}
          {all_.length === 0 && <p className="rx-note rx-srow" role="status">{S.sCatalystNone}</p>}
          {section('needs', S.sCatalystNeeds, behind.length, versions(behind), allAction(), undefined, needsHelp)}
          {section('ok', S.sCatalystUpToDate, current.length, versions(current), undefined, undefined, okHelp)}
          {section('ap', S.sHealthAutopilot, noAp.length, autopilots, undefined, <InfoLabel info={S.sHealthAutopilotTip}>{S.sHealthAutopilot}</InfoLabel>)}
          {asking && <UpgradeDialog host={host} repo={asking} name={nameOf(asking)} version={base} branch={runs[asking]?.state === 'branch'} onGo={(o) => void upgrade(asking, o)} onFound={(pr) => { setRuns((m) => ({ ...m, [asking]: { state: 'open', pr, found: true } })); setAsking(null); }} onCancel={() => setAsking(null)} />}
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
