/**
 * The Settings window: which repos the board reads, how each one looks, which owners it reads, and the order of the projects.
 * It runs in its own window from the same bundle as the board, and every change reaches the board through the policy file.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowClockwise16Regular, Button, Dismiss16Regular, ErrorBoundary, Input, MessageBar, MessageBarBody, Switch, ThemeRegion, ToggleButton, useTheme } from './genesis';
import type { PolicyView, QueueHost } from './host';
import { ICONS, findIcons, firstEmoji } from './emojis';
import { repoEmoji } from './emoji';
import { addOwner, addRepo, ignoredPrs, isRead, listRepos, moveProject, ownerOf, parseProjects, removeOwner, removeRepo, restore, setEmoji, setFlag, setIncluded, snapshot, unignorePr, type RepoLine, type Values } from './policy';
import { baseName } from './board';
import { detectPlatform } from './platform';
import { S, t } from './strings';
import './page.css';
import './settings.css';

type Section = 'repos' | 'owners' | 'projects';
type Show = 'all' | 'included' | 'excluded' | 'focus' | 'ignored';
const SHOWS: [Show, 'sShowAll' | 'sShowIncluded' | 'sShowExcluded' | 'sShowFocus' | 'sShowIgnored'][] = [['all', 'sShowAll'], ['included', 'sShowIncluded'], ['excluded', 'sShowExcluded'], ['focus', 'sShowFocus'], ['ignored', 'sShowIgnored']];
const TOAST_MS = 8000;
const RECENT = 'reactor.icons.recent';

/** The icons picked last, newest first, kept in the window's storage. */
const readRecent = (): string[] => { try { const x: unknown = JSON.parse(localStorage.getItem(RECENT) ?? '[]'); return Array.isArray(x) ? x.filter((y): y is string => typeof y === 'string').slice(0, 8) : []; } catch { return []; } };
const writeRecent = (e: string) => { try { localStorage.setItem(RECENT, JSON.stringify([e, ...readRecent().filter((x) => x !== e)].slice(0, 8))); } catch { /* no storage */ } };

/**
 * The Settings page. It takes a host with `policy`, and shows a plain note when the host has none.
 * @req FR:reactor/board-page/settings.@page
 * @req FR:reactor/board-page/settings.input
 */
export function SettingsPage({ host }: { host: QueueHost }) {
  return (
    <ThemeRegion themeId={useTheme()} className="rx-region rx-set-region">
      <ErrorBoundary><Settings host={host} /></ErrorBoundary>
    </ThemeRegion>
  );
}

interface Toast { text: string; undo?: () => void }

/**
 * The state of the window: the policy, the open PR counts, the section, and the one status line.
 * @req FR:reactor/board-page/settings.live
 * @req FR:reactor/board-page/settings.path
 * @req FR:reactor/board-page/settings.live.toast
 * @req FR:reactor/board-page/settings.live.undo
 */
function Settings({ host }: { host: QueueHost }) {
  const [view, setView] = useState<PolicyView | null>(null);
  const [error, setError] = useState('');
  const [section, setSection] = useState<Section>('repos');
  const [toast, setToast] = useState<Toast | null>(null);
  const [read, setRead] = useState<{ repo: string }[]>([]);
  const [open, setOpen] = useState<Record<string, number>>({});
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const first = useRef<HTMLButtonElement>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => { document.title = S.settingsTitle; document.documentElement.dataset.platform = host.platform ?? detectPlatform(); }, [host]);
  const readQueue = useCallback(() => {
    host.queue().then((l) => { setRead(l.repos ?? []); setOpen(l.rows.reduce<Record<string, number>>((m, r) => { m[r.repo] = (m[r.repo] ?? 0) + 1; return m; }, {})); }).catch(() => undefined);
  }, [host]);
  useEffect(() => {
    host.policy?.().then(setView).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    readQueue();
    return host.subscribe(() => { readQueue(); host.policy?.().then(setView).catch(() => undefined); });
  }, [host, readQueue]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const say = (next: Toast) => { clearTimeout(timer.current); setToast(next); timer.current = setTimeout(() => setToast(null), TOAST_MS); };
  /** Saves some keys. Undo saves the whole policy as it was before. */
  const save = async (patch: Values, text: string) => {
    if (!view || !host.policy) return;
    const before = snapshot(view.values);
    setError('');
    try {
      setView(await host.policy(patch));
      say({ text, undo: () => { host.policy!(restore(before)).then((v) => { setView(v); say({ text: S.sToastUndone }); }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))); } });
    } catch (e) { setError(t('sSaveFailed', { message: e instanceof Error ? e.message : String(e) })); }
  };

  if (!host.policy) return <main className="rx-set"><p className="rx-note">{S.sUnavailable}</p></main>;
  const lines = view ? listRepos(view, read, open) : [];
  const owners = view ? (view.values['queue.owners'] ?? '').split(',').map((x) => x.trim()).filter((x) => x && !x.includes('/')) : [];
  const none = !!view && !(view.values['queue.owners'] ?? '').trim();
  const nav: [Section, string, ReactNode?][] = [['repos', S.sNavRepos], ['owners', S.sNavOwners], ['projects', S.sNavProjects, <span key="o" className="rx-opt">{S.sOptional}</span>]];

  return (
    <main className="rx-set">
      <header className="rx-sh">
        <div className="rx-brand"><span className="rx-eyebrow">{S.eyebrow}</span><h1>{S.settingsTitle}</h1></div>
        <span className="rx-saved" role="status">{toast ? S.sSaved : ''}</span>
      </header>
      {error && <MessageBar intent="error" className="rx-serr" role="alert"><MessageBarBody>{error}</MessageBarBody></MessageBar>}
      <div className="rx-sbody">
        <nav className="rx-snav" aria-label={S.sNavLabel}>
          {nav.map(([id, label, extra]) => <button key={id} type="button" aria-current={section === id ? 'page' : undefined} onClick={() => setSection(id)}>{label}{extra}</button>)}
        </nav>
        <div className="rx-sp">
          {!view ? <p className="rx-note" role="status">{error ? '' : S.sLoading}</p> : section === 'repos' ? (
            <Repos lines={lines} view={view} none={none} adding={adding} setAdding={setAdding} host={host} save={save} goOwners={() => setSection('owners')} firstRef={first} />
          ) : section === 'owners' ? (
            <Owners owners={owners} lines={lines} values={view.values} save={save} focusInput={none} />
          ) : (
            <Projects values={view.values} save={save} />
          )}
          {view && <p className="rx-file">{S.sFile}: <code>{view.file}</code></p>}
        </div>
      </div>
      <div className="rx-toast" role="status" aria-live="polite">
        {toast && <div>{toast.text}{toast.undo && <Button size="small" appearance="transparent" onClick={() => { toast.undo!(); }}>{S.undo}</Button>}</div>}
      </div>
    </main>
  );
}

type Save = (patch: Values, text: string) => Promise<void>;

/**
 * The repo list: a preview of the chips, the search, the views, the add panel, and the rows by owner.
 * @req FR:reactor/board-page/settings.repos
 * @req FR:reactor/board-page/settings.repos.search
 * @req FR:reactor/board-page/settings.repos.show
 * @req FR:reactor/board-page/settings.repos.ignore.prs
 * @req FR:reactor/board-page/settings.first
 */
function Repos({ lines, view, none, adding, setAdding, host, save, goOwners, firstRef }: { lines: RepoLine[]; view: PolicyView; none: boolean; adding: boolean; setAdding: (on: boolean) => void; host: QueueHost; save: Save; goOwners: () => void; firstRef: { current: HTMLButtonElement | null } }) {
  const [q, setQ] = useState('');
  const [show, setShow] = useState<Show>('all');
  const addBtn = useRef<HTMLButtonElement>(null);
  const word = q.trim().toLowerCase();
  const shown = lines.filter((l) => (!word || l.repo.toLowerCase().includes(word)) && (show === 'all' || (show === 'included' ? l.included : show === 'excluded' ? !l.included : show === 'focus' ? l.focus : l.ignore)));
  const groups = [...new Set(shown.map((l) => l.owner))].map((owner) => ({ owner, rows: shown.filter((l) => l.owner === owner) }));
  const prs = ignoredPrs(view.values);
  const preview = lines.filter((l) => l.included && !l.ignore);
  return (
    <section aria-labelledby="rx-h-repos">
      <h2 id="rx-h-repos">{S.sNavRepos}</h2>
      <p className="rx-hint">{S.sReposHint}</p>
      {none && (
        <div className="rx-first">
          <h3>{S.sFirstTitle}</h3>
          <p className="rx-hint">{S.sFirstHint}</p>
          <div className="rx-fa"><Button appearance="primary" ref={firstRef} onClick={goOwners}>{S.sFirstOwner}</Button><Button onClick={() => setAdding(true)}>{S.sFirstRepo}</Button></div>
        </div>
      )}
      <div className="rx-pv" role="group" aria-label={S.sPreview}>
        <span className="rx-lbl">{S.sPreview}</span>
        {preview.length ? preview.map((l) => <span key={l.repo} className="rx-pchip2" title={l.repo}>{l.emoji ?? repoEmoji(l.repo)} {baseName(l.repo)}</span>) : <span className="rx-hint">{S.sPreviewNone}</span>}
      </div>
      <div className="rx-stb">
        <Input type="search" className="rx-ssearch" aria-label={S.sSearch} placeholder={S.sSearch} value={q} onChange={(_, d) => setQ(d.value)} />
        <div className="rx-seg" role="group" aria-label={S.sShow}>
          {SHOWS.map(([id, word]) => <ToggleButton key={id} size="small" checked={show === id} onClick={() => setShow(id)}>{S[word]}</ToggleButton>)}
        </div>
        <Button ref={addBtn} appearance="primary" aria-expanded={adding} onClick={() => setAdding(!adding)}>{S.sAddRepo}</Button>
      </div>
      {adding && <AddRepo host={host} values={view.values} save={save} onClose={() => { setAdding(false); addBtn.current?.focus(); }} />}
      <div className="rx-tbl">
        {groups.length === 0 && <p className="rx-note">{S.sNoRepos}</p>}
        {groups.map((g) => (
          <div key={g.owner ?? '·'} role="group" aria-label={g.owner ?? S.sByHand}>
            <div className="rx-oh">{g.owner ?? S.sByHand} <span>{t('sOwnerCount', { n: g.rows.length })}</span></div>
            {g.rows.map((l) => <RepoRow key={l.repo} line={l} values={view.values} save={save} />)}
          </div>
        ))}
      </div>
      {prs.length > 0 && (
        <div role="group" aria-label={S.sIgnoredPrs} className="rx-tbl">
          <div className="rx-oh">{S.sIgnoredPrs} <span>{prs.length}</span></div>
          {prs.map((k) => (
            <div key={k} className="rx-rr">
              <div className="rx-nm2"><span className="rx-m">{k}</span></div>
              <Button size="small" appearance="subtle" aria-label={t('sStopIgnoringPr', { pr: k })} onClick={() => void save(unignorePr(view.values, k), t('sToastStopIgnoring', { pr: k }))}>{S.sStopIgnoring}</Button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * One repo: icon, name, Focus and Ignore, Include, and Remove for a repo added by hand.
 * @req FR:reactor/board-page/settings.repos.include
 * @req FR:reactor/board-page/settings.repos.focus
 * @req FR:reactor/board-page/settings.repos.ignore
 * @req FR:reactor/board-page/settings.repos.remove
 * @req FR:reactor/board-page/settings.repos.remove.owner
 */
function RepoRow({ line: l, values, save }: { line: RepoLine; values: Values; save: Save }) {
  const name = baseName(l.repo);
  const auto = repoEmoji(l.repo);
  const flag = (key: 'queue.focus' | 'queue.ignore', word: string, on: boolean) => save(setFlag(values, key, l.repo, on), t(on ? 'sToastFlagOn' : 'sToastFlagOff', { flag: word, repo: name }));
  return (
    <div className="rx-rr" data-off={!l.included || undefined}>
      <IconPicker repo={l.repo} emoji={l.emoji} auto={auto} onPick={(e) => save(setEmoji(values, l.repo, e), e ? t('sToastIcon', { repo: name }) : t('sToastIconAuto', { repo: name }))} />
      <div className="rx-nm2"><b>{name}</b><span className="rx-m">{l.repo}</span>{l.open > 0 && <span className="rx-m">{t('sOpenCount', { n: l.open })}</span>}</div>
      <div className="rx-fl2">
        <ToggleButton size="small" shape="circular" className="rx-chip" checked={l.focus} title={S.sFocusTip} onClick={() => void flag('queue.focus', S.sFocus, !l.focus)}>{S.sFocus}</ToggleButton>
        <ToggleButton size="small" shape="circular" className="rx-chip" checked={l.ignore} title={S.sIgnoreTip} onClick={() => void flag('queue.ignore', S.sIgnore, !l.ignore)}>{S.sIgnore}</ToggleButton>
      </div>
      <Switch checked={l.included} label={S.sInclude} aria-label={`${S.sInclude} ${l.repo}`} className="rx-sw"
        onChange={(_, d) => void save(setIncluded(values, l.repo, d.checked), d.checked ? t('sToastIncluded', { repo: name }) : t('sToastExcluded', { repo: name, n: l.open }))} />
      <Button size="small" appearance="subtle" className="rx-rmv" icon={<Dismiss16Regular />} aria-label={t('sRemoveRepo', { repo: l.repo })} title={l.byHand ? S.sRemove : t('sRemoveOwnerRepo', { owner: ownerOf(l.repo) })} disabled={!l.byHand}
        onClick={() => { const patch = removeRepo(values, l.repo); if (patch) void save(patch, t('sToastRemoveRepo', { repo: name })); }} />
    </div>
  );
}

/**
 * The icon button and its picker: a search field, the recent icons, every icon, a paste field, and Use automatic.
 * @req FR:reactor/board-page/settings.repos.icon
 * @req FR:reactor/board-page/settings.repos.icon.paste
 * @req FR:reactor/board-page/settings.repos.icon.auto
 * @req FR:reactor/board-page/settings.repos.icon.keys
 * @req FR:reactor/board-page/settings.keys
 */
function IconPicker({ repo, emoji, auto, onPick }: { repo: string; emoji?: string; auto: string; onPick: (e: string | null) => void }) {
  const [on, setOn] = useState(false);
  const [q, setQ] = useState('');
  const [paste, setPaste] = useState('');
  const btn = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const shown = findIcons(q);
  const recent = useMemo(() => (on ? readRecent() : []), [on]);
  const close = () => { setOn(false); setQ(''); setPaste(''); btn.current?.focus(); };
  const pick = (e: string | null) => { if (e) writeRecent(e); onPick(e); close(); };
  const move = (e: React.KeyboardEvent) => {
    const cells = [...(grid.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
    const i = cells.indexOf(document.activeElement as HTMLButtonElement);
    const to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'ArrowDown' ? i + 8 : e.key === 'ArrowUp' ? i - 8 : null;
    if (to === null || i < 0) return;
    e.preventDefault();
    cells[Math.max(0, Math.min(cells.length - 1, to))]?.focus();
  };
  return (
    <div className="rx-ic">
      <button ref={btn} type="button" className="rx-icb" aria-label={t('sIcon', { repo })} aria-haspopup="dialog" aria-expanded={on} onClick={() => setOn(!on)}>{emoji ?? auto}</button>
      {on && (
        <div className="rx-picker" role="dialog" aria-label={S.sPickTitle} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } else move(e); }}>
          <Input autoFocus type="search" aria-label={S.sPickSearch} placeholder={S.sPickSearch} value={q} onChange={(_, d) => setQ(d.value)} />
          {recent.length > 0 && !q && <><div className="rx-psec">{S.sPickRecent}</div><div className="rx-pg" role="group" aria-label={S.sPickRecent}>{recent.map((e) => <button key={e} type="button" aria-pressed={e === emoji} onClick={() => pick(e)}>{e}</button>)}</div></>}
          <div className="rx-psec">{S.sPickAll}</div>
          <div className="rx-pg" role="group" aria-label={S.sPickAll} ref={grid}>{(shown.length ? shown : ICONS.slice(0, 0)).map(([e, w]) => <button key={e} type="button" title={w} aria-pressed={e === emoji} onClick={() => pick(e)}>{e}</button>)}</div>
          <div className="rx-pft">
            <Input size="small" aria-label={S.sPickPaste} placeholder={S.sPickPaste} value={paste} onChange={(_, d) => { const e = firstEmoji(d.value); if (e) pick(e); else setPaste(d.value); }} />
            <Button size="small" onClick={() => pick(null)}>{t('sPickAuto', { emoji: auto })}</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The add panel: one field that searches GitHub, or takes owner/repo. Each result has an Add button.
 * @req FR:reactor/board-page/settings.repos.add
 */
function AddRepo({ host, values, save, onClose }: { host: QueueHost; values: Values; save: Save; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<string[] | null>(null);
  const word = q.trim();
  const typed = /^[\w.-]+\/[\w.-]+$/.test(word) ? word : null;
  useEffect(() => {
    if (word.length < 2 || typed || !host.searchRepos) { setFound(null); return; }
    setFound(null);
    let live = true;
    const id = setTimeout(() => { host.searchRepos!(word).then((r) => { if (live) setFound(r); }).catch(() => { if (live) setFound([]); }); }, 250);
    return () => { live = false; clearTimeout(id); };
  }, [word, typed, host]);
  const have = (r: string) => isRead(values, r);
  const results = typed ? [typed] : found ?? [];
  return (
    <div className="rx-addp" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <div className="rx-ai">
        <Input autoFocus aria-label={S.sAddRepoLabel} placeholder={S.sAddRepoLabel} value={q} onChange={(_, d) => setQ(d.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && typed && !have(typed)) { e.preventDefault(); void save(addRepo(values, typed), t('sToastAddRepo', { repo: typed })); } }} />
        <Button appearance="subtle" aria-label={S.keysClose} icon={<Dismiss16Regular />} onClick={onClose} />
      </div>
      <ul className="rx-res">
        {word.length >= 2 && !typed && found === null && host.searchRepos && <li className="rx-m" role="status"><ArrowClockwise16Regular /> {S.sAddRepoSearching}</li>}
        {word.length >= 2 && !typed && found?.length === 0 && <li className="rx-m">{S.sAddRepoNone}</li>}
        {results.map((r) => (
          <li key={r}><span>{r}</span>
            {have(r) ? <span className="rx-m rx-pad">{S.sAdded}</span> : <Button size="small" aria-label={`${S.sAddButton} ${r}`} onClick={() => void save(addRepo(values, r), t('sToastAddRepo', { repo: r }))}>{S.sAddButton}</Button>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The owners: a list with repo counts and Remove, and one field.
 * @req FR:reactor/board-page/settings.owners
 * @req FR:reactor/board-page/settings.owners.add
 * @req FR:reactor/board-page/settings.owners.remove
 */
function Owners({ owners, lines, values, save, focusInput }: { owners: string[]; lines: RepoLine[]; values: Values; save: Save; focusInput: boolean }) {
  const [name, setName] = useState('');
  const add = () => { const o = name.trim(); if (!o || o.includes('/')) return; void save(addOwner(values, o), t('sToastAddOwner', { owner: o })); setName(''); };
  return (
    <section aria-labelledby="rx-h-owners">
      <h2 id="rx-h-owners">{S.sNavOwners}</h2>
      <p className="rx-hint">{S.sOwnersHint}</p>
      <ul className="rx-ol">
        {owners.length === 0 && <li className="rx-m">{S.sOwnersNone}</li>}
        {owners.map((o) => {
          const n = lines.filter((l) => l.owner?.toLowerCase() === o.toLowerCase()).length;
          return (
            <li key={o}><b>{o}</b><span className="rx-m">{t('sOwnerCount', { n })}</span>
              <Button size="small" icon={<Dismiss16Regular />} aria-label={t('sRemoveOwner', { owner: o })} onClick={() => void save(removeOwner(values, o), t('sToastRemoveOwner', { owner: o, n }))}>{S.sRemove}</Button>
            </li>
          );
        })}
      </ul>
      <div className="rx-add1">
        <Input autoFocus={focusInput} aria-label={S.sOwnerLabel} placeholder={S.sOwnerLabel} value={name} onChange={(_, d) => setName(d.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
        <Button appearance="primary" onClick={add}>{S.sOwnerAdd}</Button>
      </div>
    </section>
  );
}

/**
 * The projects, in order, with move up and move down buttons.
 * @req FR:reactor/board-page/settings.projects
 */
function Projects({ values, save }: { values: Values; save: Save }) {
  const list = parseProjects(values['queue.projects']);
  return (
    <section aria-labelledby="rx-h-projects">
      <h2 id="rx-h-projects">{S.sNavProjects} <span className="rx-opt">{S.sOptional}</span></h2>
      <p className="rx-hint">{S.sProjectsHint}</p>
      <ul className="rx-ol rx-pj">
        {list.length === 0 && <li className="rx-m">{S.sProjectsNone}</li>}
        {list.map((p, i) => (
          <li key={p.name}><div className="rx-grow"><b>{p.name}</b> <span className="rx-m">{p.match.join(', ')}</span></div>
            <Button size="small" aria-label={t('sMoveUp', { name: p.name })} disabled={i === 0} onClick={() => void save(moveProject(values, p.name, -1), t('sToastMove', { name: p.name }))}>↑</Button>
            <Button size="small" aria-label={t('sMoveDown', { name: p.name })} disabled={i === list.length - 1} onClick={() => void save(moveProject(values, p.name, 1), t('sToastMove', { name: p.name }))}>↓</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
