/**
 * Settings: one scrolling view of inset grouped cards inside the main window, in place of the board and the pane.
 * Projects hold repos; GitHub sources sit in their own card, because they only feed repos in. Every value is editable,
 * and every change reaches the board through the policy file.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowClockwise16Regular, Button, ChevronRight16Regular, Dismiss16Regular, Input, Menu, MenuDivider, MenuItem, MenuItemCheckbox, MenuList, MenuPopover, MenuTrigger, MessageBar, MessageBarBody, MoreHorizontal16Regular, Switch, ToggleButton } from './genesis';
import type { PolicyView, QueueHost } from './host';
import { ICONS, findIcons, firstEmoji } from './emojis';
import { repoEmoji } from './emoji';
import { addMatch, addProject, addRepo, addOwner, boardState, buildProjects, dropSource, ignoredPrs, isRead, moveProject, moveSource, moveToNewProject, newProjectName, parseNames, projectIcons, removeMatch, removeProject, removeRepo, renameProject, restore, setEmoji, setFlag, setIncluded, setIncludedMany, setName, setProjectIcon, snapshot, sourcesOf, unignorePr, type ProjectBlock, type RepoLine, type Values } from './policy';
import { S, t } from './strings';
import './settings.css';

type Show = 'all' | 'included' | 'excluded' | 'focus' | 'ignored';
const SHOWS: [Show, 'sShowAll' | 'sShowIncluded' | 'sShowExcluded' | 'sShowFocus' | 'sShowIgnored'][] = [['all', 'sShowAll'], ['included', 'sShowIncluded'], ['excluded', 'sShowExcluded'], ['focus', 'sShowFocus'], ['ignored', 'sShowIgnored']];
type Theme = 'system' | 'light' | 'dark';
const TOAST_MS = 8000;
const RECENT = 'reactor.icons.recent';
const OPEN = 'reactor.settings.open';
const THEME = 'reactor.theme';
const baseName = (repo: string) => repo.split('/')[1] ?? repo;
const ownerOf = (repo: string) => repo.split('/')[0] ?? repo;

/** The icons picked last, newest first, kept in the window's storage. */
const readRecent = (): string[] => { try { const x: unknown = JSON.parse(localStorage.getItem(RECENT) ?? '[]'); return Array.isArray(x) ? x.filter((y): y is string => typeof y === 'string').slice(0, 8) : []; } catch { return []; } };
const writeRecent = (e: string) => { try { localStorage.setItem(RECENT, JSON.stringify([e, ...readRecent().filter((x) => x !== e)].slice(0, 8))); } catch { /* no storage */ } };
const readOpen = (): string[] => { try { const x: unknown = JSON.parse(localStorage.getItem(OPEN) ?? '[]'); return Array.isArray(x) ? x.filter((y): y is string => typeof y === 'string') : []; } catch { return []; } };
const readTheme = (): Theme => { try { const x = localStorage.getItem(THEME); return x === 'light' || x === 'dark' ? x : 'system'; } catch { return 'system'; } };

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
 * @req FR:reactor/board-page/settings.path
 * @req FR:reactor/board-page/settings.live.toast
 * @req FR:reactor/board-page/settings.live.undo
 * @req FR:reactor/board-page/settings.repos.search
 * @req FR:reactor/board-page/settings.repos.show
 */
export function SettingsView({ host, onDone, search = '' }: { host: SettingsHost; onDone: () => void; search?: string }) {
  const [view, setView] = useState<PolicyView | null>(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState<Toast | null>(null);
  const [read, setRead] = useState<{ repo: string }[]>([]);
  const [open, setOpen] = useState<Record<string, number>>({});
  const [opened, setOpened] = useState<string[]>(readOpen);
  const [show, setShow] = useState<Show>('all');
  const [theme, setTheme] = useState<Theme>(readTheme);
  const [first, setFirst] = useState(false);
  const [rename, setRename] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const done = useRef(onDone);
  done.current = onDone;

  const readQueue = useCallback(() => {
    host.queue().then((l) => { setRead(l.repos ?? []); setOpen(l.rows.reduce<Record<string, number>>((m, r) => { m[r.repo] = (m[r.repo] ?? 0) + 1; return m; }, {})); }).catch(() => undefined);
  }, [host]);
  useEffect(() => {
    host.policy?.().then(setView).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    readQueue();
    return host.subscribe(() => { readQueue(); host.policy?.().then(setView).catch(() => undefined); });
  }, [host, readQueue]);
  useEffect(() => () => clearTimeout(timer.current), []);

  // Esc closes Settings when no picker, menu, panel, or field took it. @req FR:reactor/board-page/settings.@view.done @req FR:reactor/board-page/settings.keys
  useEffect(() => {
    const down = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role=menu]')) done.current(); };
    document.addEventListener('keydown', down);
    return () => document.removeEventListener('keydown', down);
  }, []);

  const toggleOpen = (name: string) => setOpened((cur) => {
    const next = cur.includes(name) ? cur.filter((x) => x !== name) : [...cur, name];
    try { localStorage.setItem(OPEN, JSON.stringify(next)); } catch { /* no storage */ }
    return next;
  });
  const say = (next: Toast) => { clearTimeout(timer.current); setToast(next); timer.current = setTimeout(() => setToast(null), TOAST_MS); };
  /** Saves some keys. Undo saves the whole policy as it was before. */
  const save: Save = async (patch, text) => {
    if (!view || !host.policy || Object.keys(patch).length === 0) return;
    const before = snapshot(view.values);
    setError('');
    try {
      setView(await host.policy(patch));
      say({ text, undo: () => { host.policy!(restore(before)).then((v) => { setView(v); say({ text: S.sToastUndone }); }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))); } });
    } catch (e) { setError(t('sSaveFailed', { message: e instanceof Error ? e.message : String(e) })); }
  };
  /** @req FR:reactor/board-page/settings.appearance */
  const pickTheme = (mode: Theme) => { setTheme(mode); try { localStorage.setItem(THEME, mode); } catch { /* no storage */ } host.setTheme?.(mode); };

  if (!host.policy) return <main className="rx-set" aria-label={S.settingsTitle}><p className="rx-note">{S.sUnavailable}</p></main>;
  const blocks = view ? buildProjects(view, read, open) : [];
  const none = !!view && !(view.values['queue.owners'] ?? '').trim();
  const word = search.trim().toLowerCase();
  const filtering = word !== '' || show !== 'all';
  const prs = view ? ignoredPrs(view.values) : [];
  const names = view ? Object.fromEntries(parseNames(view.values['queue.names']).map(([k, n]) => [k.toLowerCase(), n])) : {};

  return (
    <main className="rx-set" aria-label={S.settingsTitle}>
      <div className="rx-sc">
        <h2 className="rx-st">{S.settingsTitle}</h2>
        <p className="rx-hint">{S.sSettingsHint}<span className="rx-saved" role="status">{toast ? ` ${S.sSaved}` : ''}</span></p>
        {error && <MessageBar intent="error" className="rx-serr" role="alert"><MessageBarBody>{error}</MessageBarBody></MessageBar>}
        {!view ? <p className="rx-note" role="status">{error ? '' : S.sLoading}</p> : (
          <>
            {none && (
              <>
                <Label>{S.sSources}</Label>
                <div className="rx-card rx-first">
                  <h3>{S.sFirstTitle}</h3>
                  <p className="rx-hint">{S.sFirstHint}</p>
                  <div className="rx-fa"><Button appearance="primary" onClick={() => setFirst(true)}>{S.sFirstOwner}</Button><Button onClick={() => setFirst(true)}>{S.sFirstRepo}</Button></div>
                  {first && <AddSource host={host} values={view.values} onAdd={(s) => void save(s.includes('/') ? addRepo(view.values, s) : addOwner(view.values, s), t('sToastAddSource', { src: s }))} onClose={() => setFirst(false)} />}
                </div>
              </>
            )}
            {/* @req FR:reactor/board-page/settings.repos.show @req FR:reactor/board-page/settings.repos.search */}
            <Label aside={(
              <select className="rx-show" aria-label={S.sShow} value={show} onChange={(e) => setShow(e.target.value as Show)}>
                {SHOWS.map(([id, w]) => <option key={id} value={id}>{S[w]}</option>)}
              </select>
            )}>{S.sProjects}</Label>
            <div className="rx-card">
              {blocks.length === 0 && <p className="rx-note rx-row">{S.sNoProjects}</p>}
              {blocks.map((b) => (
                <Project key={b.name} block={b} blocks={blocks} view={view} host={host} save={save} word={word} show={show} filtering={filtering} names={names}
                  open={opened.includes(b.name)} onOpen={() => toggleOpen(b.name)} editing={rename === b.name ? 1 : 0} onEdited={() => setRename(null)} />
              ))}
            </div>
            <div className="rx-newp"><Button appearance="subtle" onClick={() => { const name = newProjectName(view.values); setRename(name); if (!opened.includes(name)) toggleOpen(name); void save(addProject(view.values, name), t('sToastNewProject', { name })); }}>+ {S.sNewProject}</Button></div>
            {!none && <Sources view={view} host={host} save={save} blocks={blocks} />}
            <Label>{S.sAppearance}</Label>
            <div className="rx-card">
              <div className="rx-row"><span className="rx-grow">{S.sTheme}</span>
                <div className="rx-seg" role="group" aria-label={S.sTheme}>
                  {(['system', 'light', 'dark'] as const).map((m) => <ToggleButton key={m} size="small" checked={theme === m} onClick={() => pickTheme(m)}>{S[m === 'system' ? 'sThemeSystem' : m === 'light' ? 'sThemeLight' : 'sThemeDark']}</ToggleButton>)}
                </div>
              </div>
            </div>
            {prs.length > 0 && (
              <section role="group" aria-label={S.sIgnoredPrs}>
                <Label>{S.sIgnoredPrs}</Label>
                <div className="rx-card">
                  {prs.map((k) => (
                    <div key={k} className="rx-row">
                      <span className="rx-grow rx-m">{k}</span>
                      <Button size="small" appearance="subtle" aria-label={t('sStopIgnoringPr', { pr: k })} onClick={() => void save(unignorePr(view.values, k), t('sToastStopIgnoring', { pr: k }))}>{S.sStopIgnoring}</Button>
                    </div>
                  ))}
                </div>
              </section>
            )}
            <Label>{S.sAbout}</Label>
            <div className="rx-card"><div className="rx-row"><b>{S.title}</b><span className="rx-grow" /><span className="rx-m">{S.sFile}: <code>{view.file}</code></span></div></div>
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
function Label({ children, aside }: { children: string; aside?: React.ReactNode }) {
  return <div className="rx-lab"><h3>{children}</h3>{aside}</div>;
}

/**
 * The GitHub sources: one field, and a row for each account, org, or repo.
 * @req FR:reactor/board-page/settings.structure.source
 */
function Sources({ view, host, save, blocks }: { view: PolicyView; host: SettingsHost; save: Save; blocks: ProjectBlock[] }) {
  const v = view.values;
  const repos = blocks.flatMap((b) => b.repos);
  const count = (s: { name: string; kind: string }) => (s.kind === 'repo' ? 1 : repos.filter((r) => ownerOf(r.repo).toLowerCase() === s.name.toLowerCase()).length);
  return (
    <>
      <Label>{S.sSources}</Label>
      <div className="rx-card">
        <div className="rx-row rx-addrow"><AddSource host={host} values={v} inline onAdd={(s) => void save(s.includes('/') ? addRepo(v, s) : addOwner(v, s), t('sToastAddSource', { src: s }))} onClose={() => undefined} /></div>
        {sourcesOf(v).map((s) => (
          <div key={s.name} className="rx-row" data-source={s.name}>
            <span className="rx-tile" aria-hidden>🐙</span>
            <b className="rx-grow">{s.name}</b>
            <span className="rx-m">{s.kind === 'repo' ? S.sKindRepo : S.sKindAccount} · {t('sOwnerCount', { n: count(s) })}</span>
            <Menu>
              <MenuTrigger disableButtonEnhancement><Button size="small" appearance="subtle" icon={<MoreHorizontal16Regular />} aria-label={t('sMoreFor', { name: s.name })} /></MenuTrigger>
              <MenuPopover><MenuList><MenuItem onClick={() => void save(dropSource(v, s.name), t('sToastRemoveSource', { src: s.name, n: count(s) }))}>{S.sRemove}</MenuItem></MenuList></MenuPopover>
            </Menu>
          </div>
        ))}
      </div>
    </>
  );
}

/** The tri-state switch of a project: on, off, or mixed. */
function Tri({ state, label, onClick }: { state: 'on' | 'off' | 'mixed'; label: string; onClick: () => void }) {
  return <button type="button" role="switch" className="rx-tri" data-state={state} aria-checked={state === 'mixed' ? 'mixed' : state === 'on'} aria-label={label} title={label} onClick={onClick}><i /></button>;
}

/**
 * Text that edits in place: click it, F2, or Enter; `Enter` or leaving the field saves, `Esc` cancels, empty text reverts.
 * @req FR:reactor/board-page/settings.structure.name
 * @req FR:reactor/board-page/settings.repos.name
 */
function Editable({ value, label, buttonLabel, onCommit, startKey = 0, className, allowEmpty }: { value: string; label: string; buttonLabel: string; onCommit: (v: string) => void; startKey?: number; className?: string; allowEmpty?: boolean }) {
  const [on, setOn] = useState(false);
  const [text, setText] = useState(value);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (startKey > 0) { setText(value); setOn(true); } }, [startKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const finish = (commit: boolean) => { setOn(false); const next = text.trim(); if (commit && next !== value && (next !== '' || allowEmpty)) onCommit(next); else setText(value); setTimeout(() => btn.current?.focus(), 0); };
  if (!on) return <button ref={btn} type="button" className={`rx-ed ${className ?? ''}`} aria-label={buttonLabel} title={buttonLabel} onClick={() => { setText(value); setOn(true); }} onKeyDown={(e) => { if (e.key === 'F2') { e.preventDefault(); setText(value); setOn(true); } }}>{value}</button>;
  return (
    <Input autoFocus size="small" className="rx-edi" aria-label={label} value={text} onChange={(_, d) => setText(d.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => { if (on) finish(true); }}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); } }} />
  );
}

/**
 * One project: a header of chevron, icon, name, count, repo emoji, Show on board, and a menu; and its repos when it is open.
 * @req FR:reactor/board-page/settings.structure
 * @req FR:reactor/board-page/settings.structure.name
 * @req FR:reactor/board-page/settings.structure.collapse
 * @req FR:reactor/board-page/settings.structure.icon
 * @req FR:reactor/board-page/settings.structure.show
 * @req FR:reactor/board-page/settings.structure.order
 * @req FR:reactor/board-page/settings.structure.remove
 * @req FR:reactor/board-page/settings.structure.rules
 * @req FR:reactor/board-page/settings.edit
 */
function Project({ block, blocks, view, host, save, word, show, filtering, names, open, onOpen, editing, onEdited }: { block: ProjectBlock; blocks: ProjectBlock[]; view: PolicyView; host: SettingsHost; save: Save; word: string; show: Show; filtering: boolean; names: Record<string, string>; open: boolean; onOpen: () => void; editing: number; onEdited: () => void }) {
  const [nameKey, setNameKey] = useState(0);
  const [iconKey, setIconKey] = useState(0);
  const [rules, setRules] = useState(false);
  const v = view.values;
  const nameHit = word !== '' && block.name.toLowerCase().includes(word);
  const shown = block.repos.filter((l) => (show === 'all' || (show === 'included' ? l.included : show === 'excluded' ? !l.included : show === 'focus' ? l.focus : l.ignore)) && (!word || nameHit || l.repo.toLowerCase().includes(word) || (names[l.repo.toLowerCase()] ?? '').toLowerCase().includes(word)));
  if (filtering && shown.length === 0 && !(nameHit && show === 'all')) return null;
  const expanded = open || (word !== '' && shown.length > 0);
  const explicit = block.explicit;
  const named = blocks.filter((b) => b.explicit);
  const at = named.findIndex((b) => b.name === block.name);
  const icon = projectIcons(v)[block.name];
  const state = boardState(block);
  const strip = block.repos.slice(0, 6).map((l) => l.emoji ?? repoEmoji(l.repo)).join('');
  const others = blocks.filter((b) => b.name !== block.name);
  return (
    <section className="rx-proj" aria-label={block.name} data-project={block.name} data-open={expanded || undefined}>
      <div className="rx-row rx-ph">
        <button type="button" className="rx-chev2" aria-expanded={expanded} aria-label={t(expanded ? 'sCollapse' : 'sExpand', { name: block.name })} onClick={onOpen}><ChevronRight16Regular /></button>
        <IconPicker repo={block.name} emoji={icon} auto={block.name.charAt(0).toUpperCase()} openKey={iconKey} onPick={(e) => save(setProjectIcon(v, block.name, e), t('sToastIcon', { repo: block.name }))} />
        <Editable className="rx-pn" value={block.name} label={t('sProjectName', { name: block.name })} buttonLabel={t('sProjectRename', { name: block.name })} startKey={nameKey + editing}
          onCommit={(to) => { onEdited(); void save(renameProject(v, block.name, to), t('sToastRenameProject', { name: block.name, to })); }} />
        <span className="rx-m">{t('sOwnerCount', { n: block.repos.length })}</span>
        <span className="rx-grow rx-strip" aria-hidden>{strip}</span>
        <Tri state={state} label={t('sShowOnBoard', { name: block.name })} onClick={() => void save(setIncludedMany(v, block.repos.map((l) => l.repo), state !== 'on'), t(state === 'on' ? 'sToastHidden' : 'sToastShown', { name: block.name }))} />
        <Menu>
          <MenuTrigger disableButtonEnhancement><Button size="small" appearance="subtle" icon={<MoreHorizontal16Regular />} aria-label={t('sMoreFor', { name: block.name })} /></MenuTrigger>
          <MenuPopover>
            <MenuList>
              <MenuItem onClick={() => setNameKey((k) => k + 1)}>{S.sRename}</MenuItem>
              <MenuItem onClick={() => setIconKey((k) => k + 1)}>{S.sChangeIcon}</MenuItem>
              {explicit && <MenuItem disabled={at <= 0} onClick={() => void save(moveProject(v, block.name, -1), t('sToastMove', { name: block.name }))}>{S.sMoveUpItem}</MenuItem>}
              {explicit && <MenuItem disabled={at < 0 || at >= named.length - 1} onClick={() => void save(moveProject(v, block.name, 1), t('sToastMove', { name: block.name }))}>{S.sMoveDownItem}</MenuItem>}
              {explicit && <MenuItem onClick={() => setRules(!rules)}>{S.sEditRules}</MenuItem>}
              {explicit && <MenuDivider />}
              {explicit && <MenuItem onClick={() => void save(removeProject(v, block.name), t('sToastRemoveProject', { name: block.name }))}>{S.sDeleteProject}</MenuItem>}
            </MenuList>
          </MenuPopover>
        </Menu>
      </div>
      {rules && explicit && <Rules block={block} values={v} save={save} />}
      {expanded && (
        <div className="rx-kids">
          {shown.map((l) => <RepoRow key={l.repo} line={l} values={v} names={names} save={save} host={host} from={block.name} others={others} />)}
          {shown.length === 0 && <p className="rx-hint rx-row">{block.sources.length ? S.sNoRepos : S.sNoRules}</p>}
        </div>
      )}
    </section>
  );
}

/**
 * The match rules of a project: removable owner and owner/repo tokens, and one field.
 * @req FR:reactor/board-page/settings.structure.rules
 */
function Rules({ block, values, save }: { block: ProjectBlock; values: Values; save: Save }) {
  const [text, setText] = useState('');
  const add = () => { const tok = text.trim(); if (!tok || block.sources.some((s) => s.toLowerCase() === tok.toLowerCase())) return; void save(addMatch(values, block.name, tok), t('sToastRuleAdd', { rule: tok, name: block.name })); setText(''); };
  return (
    <div className="rx-rules" role="group" aria-label={S.sRulesLabel}>
      <p className="rx-hint">{S.sRulesHint}</p>
      <div className="rx-tokens">
        {block.sources.map((s) => (
          <span key={s} className="rx-src"><b>{s}</b><button type="button" aria-label={t('sRemoveRule', { rule: s })} onClick={() => void save(removeMatch(values, block.name, s), t('sToastRuleRemove', { rule: s, name: block.name }))}><Dismiss16Regular /></button></span>
        ))}
        <Input size="small" aria-label={S.sAddRule} placeholder={S.sAddRule} value={text} onChange={(_, d) => setText(d.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
      </div>
    </div>
  );
}

/**
 * One repo: icon, editable name, its caption, tags for the flags that are on, Include, and a menu.
 * @req FR:reactor/board-page/settings.repos
 * @req FR:reactor/board-page/settings.repos.name
 * @req FR:reactor/board-page/settings.repos.include
 * @req FR:reactor/board-page/settings.repos.focus
 * @req FR:reactor/board-page/settings.repos.ignore
 * @req FR:reactor/board-page/settings.repos.remove
 * @req FR:reactor/board-page/settings.repos.remove.owner
 * @req FR:reactor/board-page/settings.structure.move
 */
function RepoRow({ line: l, values, names, save, host, from, others }: { line: RepoLine; values: Values; names: Record<string, string>; save: Save; host: SettingsHost; from: string; others: ProjectBlock[] }) {
  const [nameKey, setNameKey] = useState(0);
  const [iconKey, setIconKey] = useState(0);
  const name = names[l.repo.toLowerCase()] ?? baseName(l.repo);
  const auto = repoEmoji(l.repo);
  const flag = (key: 'queue.focus' | 'queue.ignore', word: string, on: boolean) => save(setFlag(values, key, l.repo, on), t(on ? 'sToastFlagOn' : 'sToastFlagOff', { flag: word, repo: name }));
  const flags = [...(l.focus ? ['focus'] : []), ...(l.ignore ? ['ignore'] : [])];
  return (
    <div className="rx-row rx-rr" data-off={!l.included || undefined}>
      <IconPicker repo={l.repo} emoji={l.emoji} auto={auto} openKey={iconKey} onPick={(e) => save(setEmoji(values, l.repo, e), e ? t('sToastIcon', { repo: name }) : t('sToastIconAuto', { repo: name }))} />
      <div className="rx-nm2">
        <Editable value={name} allowEmpty label={t('sRepoName', { repo: l.repo })} buttonLabel={t('sRepoRename', { repo: l.repo })} startKey={nameKey}
          onCommit={(to) => void save(setName(values, l.repo, to || null), to ? t('sToastName', { repo: baseName(l.repo), name: to }) : t('sToastNameAuto', { repo: baseName(l.repo) }))} />
        <span className="rx-m">{l.repo}</span>
        <span className="rx-m">{l.included ? (l.open > 0 ? `· ${t('sOpenCount', { n: l.open })}` : '') : `· ${S.sHiddenFromBoard}`}</span>
        {l.focus && <span className="rx-tag">{S.sFocus}</span>}
        {l.ignore && <span className="rx-tag">{S.sIgnored}</span>}
      </div>
      <Switch checked={l.included} aria-label={`${S.sInclude} ${l.repo}`} className="rx-sw"
        onChange={(_, d) => void save(setIncluded(values, l.repo, d.checked), d.checked ? t('sToastIncluded', { repo: name }) : t('sToastExcluded', { repo: name, n: l.open }))} />
      <Menu checkedValues={{ flags }} onCheckedValueChange={(_, d) => { const on = d.checkedItems; if (on.includes('focus') !== l.focus) void flag('queue.focus', S.sFocus, !l.focus); if (on.includes('ignore') !== l.ignore) void flag('queue.ignore', S.sIgnore, !l.ignore); }}>
        <MenuTrigger disableButtonEnhancement><Button size="small" appearance="subtle" icon={<MoreHorizontal16Regular />} aria-label={t('sMoreFor', { name: l.repo })} /></MenuTrigger>
        <MenuPopover>
          <MenuList>
            <MenuItem onClick={() => setNameKey((k) => k + 1)}>{S.sRename}</MenuItem>
            <MenuItem onClick={() => setIconKey((k) => k + 1)}>{S.sChangeIcon}</MenuItem>
            <MenuItemCheckbox name="flags" value="focus" title={S.sFocusTip}>{S.sFocus}</MenuItemCheckbox>
            <MenuItemCheckbox name="flags" value="ignore" title={S.sIgnoreTip}>{S.sIgnorePrs}</MenuItemCheckbox>
            <Menu>
              <MenuTrigger disableButtonEnhancement><MenuItem>{S.sMoveToProject}</MenuItem></MenuTrigger>
              <MenuPopover>
                <MenuList>
                  {others.map((b) => <MenuItem key={b.name} onClick={() => void save(moveSource(values, l.repo, from, b.name), t('sToastMoveSource', { src: name, project: b.name }))}>{b.name}</MenuItem>)}
                  <MenuDivider />
                  <MenuItem onClick={() => void save(moveToNewProject(values, l.repo, from), t('sToastMoveSource', { src: name, project: S.sNewProject }))}>{S.sNewProjectItem}</MenuItem>
                </MenuList>
              </MenuPopover>
            </Menu>
            <MenuItem onClick={() => host.open(`https://github.com/${l.repo}`, { external: true })}>{S.sOpenOnGitHub}</MenuItem>
            <MenuDivider />
            <MenuItem disabled={!l.byHand} onClick={() => { const patch = removeRepo(values, l.repo); if (patch) void save(patch, t('sToastRemoveRepo', { repo: name })); }}>{l.byHand ? S.sRemove : S.sRemoveAccount}</MenuItem>
          </MenuList>
        </MenuPopover>
      </Menu>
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
function IconPicker({ repo, emoji, auto, onPick, openKey = 0 }: { repo: string; emoji?: string; auto: string; onPick: (e: string | null) => void; /** Opens the picker when it grows, as a menu item asks. */ openKey?: number }) {
  const [on, setOn] = useState(false);
  useEffect(() => { if (openKey > 0) setOn(true); }, [openKey]);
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
 * The add panel: one field that searches GitHub, or takes an owner or owner/repo. Each result has an Add button.
 * @req FR:reactor/board-page/settings.repos.add
 * @req FR:reactor/board-page/settings.structure.source
 */
function AddSource({ host, values, onAdd, onClose, inline }: { host: QueueHost; values: Values; onAdd: (src: string) => void; onClose: () => void; /** Always shown, in a row of its own. */ inline?: boolean }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<string[] | null>(null);
  const word = q.trim();
  const repo = /^[\w.-]+\/[\w.-]+$/.test(word) ? word : null;
  const owner = /^[\w.-]+$/.test(word) ? word : null;
  useEffect(() => {
    if (word.length < 2 || repo || !host.searchRepos) { setFound(null); return; }
    setFound(null);
    let live = true;
    const id = setTimeout(() => { host.searchRepos!(word).then((r) => { if (live) setFound(r); }).catch(() => { if (live) setFound([]); }); }, 250);
    return () => { live = false; clearTimeout(id); };
  }, [word, repo, host]);
  const have = (r: string) => isRead(values, r);
  const results = [...(repo ? [repo] : []), ...(owner ? [owner] : []), ...(found ?? [])].filter((r, i, all) => all.indexOf(r) === i);
  const pick = (r: string) => { if (!have(r)) { onAdd(r); setQ(''); } };
  return (
    <div className={inline ? "rx-addp rx-inl" : "rx-addp"} onKeyDown={(e) => { if (e.key === 'Escape' && !inline) { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
      <div className="rx-ai">
        <Input autoFocus={!inline} aria-label={S.sAddSourceLabel} placeholder={S.sAddSourceLabel} value={q} onChange={(_, d) => setQ(d.value)}
          onKeyDown={(e) => { const typed = repo ?? owner; if (e.key === 'Enter' && typed) { e.preventDefault(); pick(typed); } }} />
        {!inline && <Button appearance="subtle" aria-label={S.keysClose} icon={<Dismiss16Regular />} onClick={onClose} />}
      </div>
      <ul className="rx-res">
        {word.length >= 2 && !repo && found === null && host.searchRepos && <li className="rx-m" role="status"><ArrowClockwise16Regular /> {S.sAddRepoSearching}</li>}
        {word.length >= 2 && !repo && found?.length === 0 && <li className="rx-m">{S.sAddRepoNone}</li>}
        {results.map((r) => (
          <li key={r}><span>{r}</span>{!r.includes('/') && <span className="rx-m">{S.sAddOwnerHint}</span>}
            {have(r) ? <span className="rx-m rx-pad">{S.sAdded}</span> : <Button size="small" aria-label={`${S.sAddButton} ${r}`} onClick={() => pick(r)}>{S.sAddButton}</Button>}
          </li>
        ))}
      </ul>
    </div>
  );
}
