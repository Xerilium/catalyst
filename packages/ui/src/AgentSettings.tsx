/**
 * The Settings cards that concern agents and Catalyst: the commands of each repo that is not a Catalyst repo, the Sweep Manager, and the Catalyst versions.
 */
import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from './genesis';
import { COMMAND_STEPS, REPO_COMMANDS_KEY, fallbackCommand, parseRepoCommands, stringifyRepoCommands, type CommandStep } from '@xerilium/catalyst-queue/commands';
import { isBehind } from '@xerilium/catalyst-queue/versions';
import type { CatalystView, ManagerView, QueueHost } from './host';
import type { Values } from './policy';
import { S, t } from './strings';

type Save = (patch: Values, text: string) => Promise<void>;
const STEP_LABEL: Record<CommandStep, 'sCmdSweep' | 'sCmdReview' | 'sCmdUpdate'> = { sweep: 'sCmdSweep', review: 'sCmdReview', update: 'sCmdUpdate' };

/**
 * The Agent commands: a Sweep, Review, and Update field for each repo that is not a Catalyst repo. An empty field shows the command that runs in its place.
 * @req FR:reactor/board-page/settings.commands.repos
 * @req FR:reactor/board-page/settings.commands.fallback
 * @req FR:reactor/board-page/settings.commands.hint
 * @req FR:reactor/board-page/settings.commands.none
 */
export function CommandsCard({ values, save, cat, loading, excluded = new Set() }: { values: Values; save: Save; cat: CatalystView | null; loading: boolean; /** Lower-case repos the board leaves out; they get no row. */ excluded?: Set<string> }) {
  const saved = parseRepoCommands(values[REPO_COMMANDS_KEY]);
  const others = cat ? Object.entries(cat.repos).filter(([r, v]) => !v.catalyst && !excluded.has(r.toLowerCase())).map(([r]) => r).sort((a, b) => a.localeCompare(b)) : [];
  const edit = (repo: string, step: CommandStep, text: string) => {
    const now = parseRepoCommands(values[REPO_COMMANDS_KEY]);
    const key = repo.toLowerCase();
    const next = { ...now, [key]: { ...now[key], [step]: text.trim() } };
    const out = stringifyRepoCommands(next);
    if (out !== (values[REPO_COMMANDS_KEY] ?? '')) void save({ [REPO_COMMANDS_KEY]: out }, t('sToastCommand', { name: `${repo} ${S[STEP_LABEL[step]]}` }));
  };
  return (
    <div className="rx-card">
      <p className="rx-hint rx-srow">{S.sCommandsHint}</p>
      {!cat && <p className="rx-note rx-srow" role="status">{loading ? S.sCommandsLoading : S.sCommandsNone}</p>}
      {cat && others.length === 0 && <p className="rx-note rx-srow">{S.sCommandsNone}</p>}
      {others.map((repo) => (
        <div className="rx-cmdrepo" key={repo} role="group" aria-label={repo}>
          <div className="rx-cmdname">{repo}</div>
          {COMMAND_STEPS.map((step) => {
            const label = `${S[STEP_LABEL[step]]}, ${repo}`;
            const own = saved[repo.toLowerCase()]?.[step] ?? '';
            const place = step === 'sweep' ? S.sCmdSweepFallback : fallbackCommand(step).replaceAll('{repo}', repo);
            return (
              <label className="rx-cmdf" key={`${step}:${own}`}>
                <span className="rx-m">{S[STEP_LABEL[step]]}</span>
                <Input size="small" aria-label={label} placeholder={place} title={place} defaultValue={own}
                  onBlur={(e) => edit(repo, step, e.currentTarget.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
              </label>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/**
 * The Sweep Manager: its status, working folder, pinned session, and workers, and a button that starts it after the owner confirms.
 * @req FR:reactor/board-page/settings.manager
 * @req FR:reactor/board-page/settings.manager.folder
 * @req FR:reactor/board-page/settings.manager.start
 * @req FR:reactor/board-page/settings.manager.workers
 */
export function ManagerCard({ host, values, save }: { host: QueueHost; values: Values; save: Save }) {
  const [view, setView] = useState<ManagerView | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { host.manager?.().then((v) => { setView(v); setError(''); }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))); }, [host]);
  // The settings changed, so the folder or the pin may have too.
  useEffect(() => { load(); }, [load, values['queue.agent.manager.repo'], values['queue.agent.manager.session']]);
  if (!host.manager) return null;
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  const start = async () => {
    if (!view || !host.startManager) return;
    const ask = { message: S.sManagerDialog, detail: t('sManagerDetail', { folder: view.folder }), confirm: S.sManagerGo, cancel: S.sManagerCancel };
    const ok = host.confirm ? await host.confirm(ask) : (globalThis.confirm?.(`${ask.message}\n${ask.detail}`) ?? false);
    if (!ok) return;
    setBusy(true);
    try { setView(await host.startManager()); setError(''); } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const setFolder = (path: string) => { if (path !== (values['queue.agent.manager.repo'] ?? '')) void save({ 'queue.agent.manager.repo': path }, S.sToastManager); };
  const choose = async () => { try { const p = await host.pickFolder?.(); if (p) setFolder(p); } catch (e) { fail(e); } };
  const status = view ? { running: S.sManagerRunning, idle: S.sManagerIdle, 'not-found': S.sManagerNotFound }[view.status] : '';
  return (
    <div className="rx-card rx-mgr">
      <div className="rx-srow">
        <span className="rx-grow">{S.sManagerStatus}</span>
        {view && <span className="rx-mst" data-status={view.status} role="status"><i aria-hidden />{status}{view.session && <span className="rx-m rx-mono"> · {t('sManagerSession', { id: view.session.slice(0, 8) })}</span>}</span>}
      </div>
      <div className="rx-srow">
        <span className="rx-grow">{S.sManagerFolder}</span>
        {view && (host.pickFolder
          ? <code className="rx-path" title={view.folder}>{view.folder}</code>
          : <Input size="small" className="rx-pathin" aria-label={S.sManagerFolderLabel} key={view.folder} defaultValue={view.folder}
              onBlur={(e) => { const v = e.currentTarget.value.trim(); setFolder(v === view.defaultFolder ? '' : v); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />)}
        {host.pickFolder && <Button size="small" onClick={() => void choose()}>{S.sManagerChoose}</Button>}
        <Button size="small" appearance="subtle" onClick={() => { host.revealManager?.().catch(fail); }}>{S.sManagerReveal}</Button>
        {view && view.folder !== view.defaultFolder && <Button size="small" appearance="subtle" onClick={() => setFolder('')}>{S.sManagerDefault}</Button>}
      </div>
      {view?.pinned && (
        <div className="rx-srow">
          <span className="rx-grow">{S.sManagerPinned}</span>
          <code className="rx-path">{view.pinned.slice(0, 8)}</code>
          <Button size="small" appearance="subtle" onClick={() => void save({ 'queue.agent.manager.session': '' }, S.sToastManager)}>{S.sManagerUnpin}</Button>
        </div>
      )}
      <div className="rx-srow">
        <span className="rx-grow">{S.sManagerWorkers}<span className="rx-hint">{S.sManagerWorkersHint}</span></span>
        {view && <Input size="small" className="rx-num" type="number" min={1} max={10} aria-label={S.sManagerWorkers} key={view.maxWorkers} defaultValue={String(view.maxWorkers)}
          onBlur={(e) => { const n = Math.min(10, Math.max(1, Math.round(Number(e.currentTarget.value)) || view.maxWorkers)); e.currentTarget.value = String(n); if (n !== view.maxWorkers) void save({ 'queue.agent.maxWorkers': String(n) }, S.sToastManager); }}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />}
      </div>
      <div className="rx-srow">
        <span className="rx-grow rx-hint rx-hint0">{S.sManagerStartHint}</span>
        <Button size="small" appearance="primary" disabled={!view || view.status !== 'not-found' || busy || !host.startManager} onClick={() => void start()}>{S.sManagerStart}</Button>
      </div>
      {error && <p className="rx-err rx-merr" role="alert">{error}</p>}
    </div>
  );
}

/**
 * The Catalyst versions: each Catalyst repo that is not on the current version, and a newer Reactor release when there is one.
 * @req FR:reactor/board-page/settings.catalyst
 * @req FR:reactor/board-page/settings.catalyst.quiet
 * @req FR:reactor/board-page/settings.catalyst.reactor
 */
export function CatalystCard({ cat, loading }: { cat: CatalystView | null; loading: boolean }) {
  if (!cat) return <div className="rx-card"><p className="rx-note rx-srow" role="status">{loading ? S.sCatalystLoading : S.sCatalystNone}</p></div>;
  const all = Object.entries(cat.repos).filter(([, v]) => v.catalyst).sort(([a], [b]) => a.localeCompare(b));
  const behind = all.filter(([, v]) => isBehind(v.version, cat.current));
  const unknown = all.filter(([, v]) => !v.version).length;
  const summary = all.length === 0 ? S.sCatalystNone : behind.length === 0 ? t('sCatalystAll', { version: cat.current }) : t('sCatalystBehind', { n: behind.length, all: all.length, version: cat.current });
  return (
    <div className="rx-card rx-cat">
      <p className="rx-note rx-srow" role="status" data-behind={behind.length > 0 || undefined}>{summary}</p>
      {behind.map(([repo, v]) => (
        <div className="rx-srow" key={repo}>
          <span className="rx-grow">{repo}</span>
          <span className="rx-vbehind rx-mono">{t('sCatalystRepoBehind', { version: v.version ?? '', current: cat.current })}</span>
        </div>
      ))}
      {unknown > 0 && <p className="rx-hint rx-srow rx-hint0">{t('sCatalystUnknown', { n: unknown })}</p>}
      {cat.reactor && <p className="rx-srow rx-vbehind" role="status">{t('sCatalystReactor', { version: cat.reactor.latest })}</p>}
    </div>
  );
}
