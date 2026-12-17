/**
 * The Settings cards that concern agents and Catalyst: the sweep manager, the commands of each repo that does not use Catalyst, and the Catalyst versions.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownload16Regular, Bot24Regular, Button, CheckmarkCircle16Regular, Circle16Regular, Warning16Regular, ChevronRight16Regular, Combobox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Edit16Regular, Folder16Regular, Input, Link, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, MoreHorizontal16Regular, Option, Play16Regular, ProgressBar } from './genesis';
import { COMMAND_STEPS, REPO_COMMANDS_KEY, fallbackCommand, parseRepoCommands, stringifyRepoCommands, type CommandStep } from '@xerilium/catalyst-queue/commands';
import { cleanVersion, isBehind } from '@xerilium/catalyst-queue/versions';
import type { CatalystView, ManagerView, QueueHost } from './host';
import type { Values } from './policy';
import { S, t } from './strings';
import { Emo, RepoIcon } from './icons';
import { repoIcon } from './emoji';

type Save = (patch: Values, text: string) => Promise<void>;
const STEP_LABEL: Record<CommandStep, 'sCmdSweep' | 'sCmdReview' | 'sCmdUpdate'> = { sweep: 'sCmdSweep', review: 'sCmdReview', update: 'sCmdUpdate' };
const fail = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** A name with spaces around each `/`. @req FR:reactor/board-page/settings.catalyst.align */
export const spaced = (name: string): string => name.replaceAll(/\s*\/\s*/g, ' / ');
const SUGGESTS = 40;

/** One command field: a combobox of the commands the owner has, that also takes free text. Leaving the field or picking a command saves. */
function CommandField({ repo, step, saved, place, tip, options, onSave }: { repo: string; step: CommandStep; saved: string; place: string; tip: string; options: string[]; onSave: (text: string) => void }) {
  const [text, setText] = useState(saved);
  const now = useRef(saved);
  now.current = text;
  useEffect(() => setText(saved), [saved]);
  const word = text.trim().toLowerCase();
  const shown = options.filter((o) => !word || o.toLowerCase().includes(word)).slice(0, SUGGESTS);
  return (
    <label className="rx-cmdf" title={tip} onBlur={() => onSave(now.current)}>
      <span className="rx-m">{S[STEP_LABEL[step]]}</span>
      <Combobox freeform size="small" aria-label={`${S[STEP_LABEL[step]]}, ${repo}`} placeholder={place} value={text} selectedOptions={[]}
        onChange={(e) => setText(e.target.value)}
        onOptionSelect={(_, d) => { const v = d.optionValue ?? ''; setText(v); now.current = v; onSave(v); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.defaultPrevented) onSave(now.current); }}>
        {shown.map((o) => <Option key={o} value={o}>{o}</Option>)}
      </Combobox>
    </label>
  );
}

type Install = { state: 'busy' } | { state: 'done'; url: string } | { state: 'error'; message: string };

/**
 * The commands for other repos, as a folded block of the Sweep card: a fold row with a count, and when open a Sweep, Review, and Update field for each repo in a collection that does not use Catalyst. An empty field runs the built-in guidance.
 * Each repo has a menu with Install Catalyst…, which opens a pull request after the owner confirms.
 * @req FR:reactor/board-page/settings.commands.repos
 * @req FR:reactor/board-page/settings.commands.fallback
 * @req FR:reactor/board-page/settings.commands.hint
 * @req FR:reactor/board-page/settings.commands.none
 * @req FR:reactor/board-page/settings.commands.suggest
 * @req FR:reactor/board-page/settings.commands.install
 */
export function CommandsCard({ host, values, save, cat, loading, repos }: { host: QueueHost; values: Values; save: Save; cat: CatalystView | null; loading: boolean; /** The repos that sit in a collection and show on the board. */ repos: string[] }) {
  const saved = parseRepoCommands(values[REPO_COMMANDS_KEY]);
  const [options, setOptions] = useState<string[]>([]);
  const [installs, setInstalls] = useState<Record<string, Install>>({});
  useEffect(() => { let live = true; host.commands?.().then((c) => { if (live) setOptions(c); }).catch(() => undefined); return () => { live = false; }; }, [host]);
  const plain = new Set(cat ? Object.entries(cat.repos).filter(([, v]) => !v.catalyst).map(([r]) => r.toLowerCase()) : []);
  const others = [...new Set(repos)].filter((r) => plain.has(r.toLowerCase())).sort((a, b) => a.localeCompare(b));
  const edit = (repo: string, step: CommandStep, text: string) => {
    const now = parseRepoCommands(values[REPO_COMMANDS_KEY]);
    const key = repo.toLowerCase();
    const next = { ...now, [key]: { ...now[key], [step]: text.trim() } };
    const out = stringifyRepoCommands(next);
    if (out !== (values[REPO_COMMANDS_KEY] ?? '')) void save({ [REPO_COMMANDS_KEY]: out }, t('sToastCommand', { name: `${repo} ${S[STEP_LABEL[step]]}` }));
  };
  // Install needs Git, Node.js, and the GitHub CLI; the menu item is off with the reason when one is missing. @req FR:reactor/app/host.install.can
  const [can, setCan] = useState<{ ok: boolean; reason?: string }>({ ok: true });
  useEffect(() => { let live = true; host.canInstallCatalyst?.().then((c) => { if (live) setCan(c); }).catch(() => undefined); return () => { live = false; }; }, [host]);
  const [asking, setAsking] = useState<string | null>(null);
  const install = async (repo: string, platform: string[]) => {
    if (!host.installCatalyst) return;
    setAsking(null);
    setInstalls((m) => ({ ...m, [repo]: { state: 'busy' } }));
    try { const r = await host.installCatalyst({ repo, platform, setup: 'auto' }); setInstalls((m) => ({ ...m, [repo]: { state: 'done', url: r.url } })); }
    catch (e) { setInstalls((m) => ({ ...m, [repo]: { state: 'error', message: fail(e) } })); }
  };
  const [fold, setFold] = useState(false);
  const count = others.length;
  const summary = !cat ? '' : count === 0 ? S.sCommandsNoRepos : count === 1 ? S.sCommandsOneRepo : t('sCommandsRepos', { count });
  return (
    <>
      <div className="rx-srow rx-fold">
        <button type="button" className="rx-chev2" aria-expanded={fold} aria-controls="rx-cmds" aria-label={fold ? S.sCommandsHide : S.sCommandsShow} onClick={() => setFold(!fold)}><ChevronRight16Regular aria-hidden /></button>
        <span className="rx-grow" onClick={() => setFold(!fold)}>{S.sCommands}</span>
        {!fold && <span className="rx-m" data-testid="commands-summary">{summary}</span>}
      </div>
      {fold && <div id="rx-cmds" className="rx-kids" role="group" aria-label={S.sCommands}>
      <p className="rx-hint rx-srow">{S.sCommandsHint}</p>
      {!cat && <p className="rx-note rx-srow" role="status">{loading ? S.sCommandsLoading : S.sCommandsNone}</p>}
      {cat && others.length === 0 && <p className="rx-note rx-srow">{S.sCommandsNone}</p>}
      {others.map((repo) => {
        const st = installs[repo];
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
            {asking === repo && <InstallDialog repo={repo} onGo={(p) => void install(repo, p)} onCancel={() => setAsking(null)} />}
            {st?.state === 'busy' && <div className="rx-inst" role="status"><span className="rx-m">{t('sInstalling', { repo })}</span><ProgressBar /></div>}
            {st?.state === 'done' && <p className="rx-inst rx-m" role="status">{t('sInstalled', { repo })} <Link href={st.url} onClick={(e) => { e.preventDefault(); host.open(st.url, { external: true }); }}>{S.sInstalledLink}</Link></p>}
            {st?.state === 'error' && <p className="rx-err rx-inst" role="alert">{t('sInstallFailed', { repo, reason: st.message })}</p>}
            {COMMAND_STEPS.map((step) => {
              const own = saved[repo.toLowerCase()]?.[step] ?? '';
              const tip = step === 'sweep' ? S.sCmdSweepFallback : fallbackCommand(step).replaceAll('{repo}', repo);
              return <CommandField key={step} repo={repo} step={step} saved={own} place={S.sCmdPlaceholder} tip={tip} options={options} onSave={(text) => edit(repo, step, text)} />;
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
 * The confirm dialog of an install: what Reactor does, and the platforms `catalyst init` sets up (Claude Code by default). Nothing runs until the owner confirms.
 * @req FR:reactor/board-page/settings.commands.install
 * @req FR:reactor/app/host.install.inputs
 */
function InstallDialog({ repo, onGo, onCancel }: { repo: string; onGo: (platform: string[]) => void; onCancel: () => void }) {
  const [picked, setPicked] = useState<string[]>(['claude']);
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
          </DialogContent>
          <DialogActions>
            <Button appearance="primary" disabled={picked.length === 0} onClick={() => onGo(picked)}>{S.sInstallGo}</Button>
            <Button onClick={onCancel}>{S.sInstallCancel}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/**
 * The Catalyst versions: a summary row, collapsed by default, with each out-of-date repo always in view; open, it lists every Catalyst repo.
 * A `-dev` version is in progress toward its base version, so only base versions compare.
 * @req FR:reactor/board-page/settings.catalyst
 * @req FR:reactor/board-page/settings.catalyst.dev
 * @req FR:reactor/board-page/settings.catalyst.align
 * @req FR:reactor/board-page/settings.catalyst.quiet
 * @req FR:reactor/board-page/settings.catalyst.reactor
 * @req FR:reactor/app/host.catalyst.latest
 */
export function CatalystCard({ cat, loading, names = {}, icons = {} }: { cat: CatalystView | null; loading: boolean; /** Friendly repo names by lower-case `owner/repo`. */ names?: Record<string, string>; /** The icon the owner chose for each repo, by lower-case `owner/repo`. */ icons?: Record<string, string> }) {
  const [open, setOpen] = useState(false);
  if (!cat) return <div className="rx-card"><p className="rx-note rx-srow" role="status">{loading ? S.sCatalystLoading : S.sCatalystNone}</p></div>;
  const all = Object.entries(cat.repos).filter(([, v]) => v.catalyst).map(([repo, v]) => ({ repo, version: v.version, behind: isBehind(v.version, cat.current), name: spaced(names[repo.toLowerCase()] ?? repo) })).sort((a, b) => a.name.localeCompare(b.name));
  const behind = all.filter((r) => r.behind);
  const shown = open ? all : behind;
  const base = cleanVersion(cat.current) ?? cat.current;
  const summary = all.length === 0 ? S.sCatalystNone : behind.length === 0 ? S.sCatalystAll : behind.length === 1 ? S.sCatalystBehindOne : t('sCatalystBehind', { n: behind.length });
  const rest = all.length - behind.length;
  return (
    <div className="rx-card rx-cat">
      <div className="rx-srow rx-cath" onClick={() => { if (all.length > 0) setOpen((o) => !o); }}>
        <button type="button" className="rx-chev2" aria-expanded={open} aria-label={open ? S.sCatalystHide : t('sCatalystShow', { n: all.length })} disabled={all.length === 0}><ChevronRight16Regular /></button>
        <span className="rx-grow" role="status" data-behind={behind.length > 0 || undefined}>{summary}</span>
        {all.length > 0 && rest > 0 && <span className="rx-m" aria-hidden>{open ? S.sCatalystHide : t('sCatalystShow', { n: all.length })}</span>}
      </div>
      {shown.map((r) => (
        <div className="rx-srow rx-catr" key={r.repo}>
          <span className="rx-cati" aria-hidden><RepoIcon value={icons[r.repo.toLowerCase()] ?? repoIcon(r.repo)} /></span>
          <span className="rx-grow" title={r.repo}>{r.name}</span>
          {r.version && <span className="rx-m rx-mono">{r.version}</span>}
          <span className="rx-vst" data-tone={r.behind ? 'warn' : r.version ? 'ok' : undefined}>
            {r.behind ? <Warning16Regular aria-hidden /> : r.version ? <CheckmarkCircle16Regular aria-hidden /> : <Circle16Regular aria-hidden />}
            {r.behind ? t('sCatalystRepoLatest', { current: base }) : r.version ? S.sCatalystUpToDate : S.sCatalystNoVersion}
          </span>
        </div>
      ))}
      {cat.reactor && <p className="rx-srow rx-vbehind" role="status">{t('sCatalystReactor', { version: cat.reactor.latest })}</p>}
    </div>
  );
}
