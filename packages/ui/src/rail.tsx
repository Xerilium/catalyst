/**
 * The scope rail: Needs me, All PRs, one tile per collection, Milestones, and Settings. Repos live in a flyout, never in the rail.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { isNeedsMe, type QueueRow } from '@xerilium/catalyst-queue/schema';
import { Flag16Regular, Settings16Regular, Target16Regular, TextBulletListLtr16Regular } from './genesis';
import { LATEST, latestCount, latestTip, milestoneChips, milestoneMenu, repoChips, repoName, visible, type Container, type MilestoneChip, type Sel } from './board';
import { S, t } from './strings';

/** The window width from which the rail shows beside the board. @req FR:reactor/board-page/filter.scope.narrow */
export const RAIL_MIN_WINDOW = 900;
export const RAIL_WIDTH = { compact: 56, wide: 184 } as const;
const KEY = 'reactor.rail';

const read = (): { hidden: boolean; wide: boolean } => {
  try { const x = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { hidden?: unknown; wide?: unknown }; return { hidden: x.hidden === true, wide: x.wide === true }; } catch { return { hidden: false, wide: false }; }
};

/**
 * Whether the rail shows, and whether it shows labels. The toggle hides it; Alt-click widens it; the choice stays in the window's storage.
 * @req FR:reactor/board-page/filter.scope.width
 * @req FR:reactor/board-page/filter.scope.narrow
 */
export function useRail() {
  const [win, setWin] = useState(() => window.innerWidth);
  const [s, setS] = useState(read);
  const [over, setOver] = useState(false);
  useEffect(() => { const f = () => setWin(window.innerWidth); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);
  const save = (next: { hidden: boolean; wide: boolean }) => { setS(next); try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* no storage */ } };
  const fits = win >= RAIL_MIN_WINDOW;
  return {
    /** The window is wide enough to hold the rail beside the board. */
    fits,
    /** The rail takes its place beside the board. */
    shown: fits && !s.hidden,
    /** The Filters button opened the rail over a narrow window. */
    over: !fits && over,
    wide: s.wide,
    width: s.wide ? RAIL_WIDTH.wide : RAIL_WIDTH.compact,
    toggle: (e?: { altKey?: boolean }) => { if (e?.altKey) { save({ ...s, hidden: false, wide: !s.wide }); return; } if (fits) save({ ...s, hidden: !s.hidden }); else setOver(!over); },
    close: () => setOver(false),
  };
}

/** The monogram of a collection: its first letters, or the saved icon. */
const monogram = (name: string): string => (/^[A-Za-z]/.test(name) ? (name.match(/[A-Z0-9]/g)?.slice(0, 2).join('') || name.slice(0, 1)).toUpperCase() : name.slice(0, 1) || '·');

/** The count of a needs-me tile: the Needs me rows under the repo, milestone, and search filters. */
export const needsCount = (rows: QueueRow[], sel: Sel): number => visible(rows, sel).filter((r) => isNeedsMe(r.group)).length;

/** One collection of the rail: its repos, its count, and its Needs me count. */
export interface CollectionTile { name: string; repos: Container['chips']; count: number; needs: number; icon?: string }

/**
 * The collection tiles under the current filters.
 * @req FR:reactor/board-page/filter.scope.tiles
 */
export function collectionTiles(rows: QueueRow[], sel: Sel, collections: string[] = [], firstRepos: string[] = [], icons: Record<string, string> = {}): CollectionTile[] {
  const shown = visible(rows, sel, 'repos');
  return repoChips(rows, sel, collections, firstRepos).map((c) => ({
    name: c.name, repos: c.chips, count: c.chips.reduce((n, x) => n + x.count, 0),
    needs: shown.filter((r) => r.collection === c.name && isNeedsMe(r.group)).length, icon: icons[c.name],
  }));
}

/** The scope in force, named for the top bar title: `All PRs`, `Needs me`, a collection, or a count of repos. @req FR:reactor/board-page/filter.scope.active */
export function scopeName(tiles: CollectionTile[], sel: Sel, needsMe: boolean, milestones: MilestoneChip[]): string {
  const parts: string[] = [];
  if (needsMe) parts.push(S.railNeeds);
  if (sel.repos.length) {
    const whole = tiles.filter((p) => p.repos.length > 0 && p.repos.every((r) => sel.repos.includes(r.repo)));
    const rest = sel.repos.filter((r) => !whole.some((p) => p.repos.some((x) => x.repo === r)));
    parts.push([...whole.map((p) => p.name), ...(rest.length ? [rest.length === 1 ? repoName(rest[0]!) : t('railRepos', { n: rest.length })] : [])].join(' + '));
  }
  if (sel.milestones.length) parts.push(sel.milestones.map((k) => (k === LATEST ? S.latest : milestones.find((m) => m.key === k)?.name || S.noMilestone)).join(', '));
  return parts.join(' · ') || S.railAll;
}

interface Item { key: string; label: string; count?: number; badge?: number; glyph: ReactNode; on: boolean; partial?: boolean; zero?: boolean; tip?: string; onClick: (e: MouseEvent) => void; onMore?: () => void; flyout?: boolean }

/** A popover with an Escape and outside-click close. */
function Pop({ label, className, onClose, anchor, children }: { label: string; className: string; onClose: () => void; anchor: HTMLElement | null; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: Event) => { const el = e.target as Node; if (!ref.current?.contains(el) && !anchor?.contains(el)) onClose(); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [onClose, anchor]);
  return <div ref={ref} role="group" aria-label={label} className={className} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); anchor?.focus(); } }}>{children}</div>;
}

/**
 * The rail, with the collection flyout and the milestones popover.
 * @req FR:reactor/board-page/filter.scope
 * @req FR:reactor/board-page/filter.scope.tiles
 * @req FR:reactor/board-page/filter.scope.project
 * @req FR:reactor/board-page/filter.scope.flyout
 * @req FR:reactor/board-page/filter.scope.keys
 * @req FR:reactor/board-page/filter.scope.zero
 * @req FR:reactor/board-page/filter.scope.space
 * @req FR:reactor/board-page/filter.needs
 * @req FR:reactor/board-page/filter.needs.tip
 * @req FR:reactor/board-page/filter.needs.state
 * @req FR:reactor/board-page/filter.repo
 * @req FR:reactor/board-page/filter.repo.group
 * @req FR:reactor/board-page/filter.repo.emoji
 * @req FR:reactor/board-page/filter.milestone
 * @req FR:reactor/board-page/filter.milestone.menu
 * @req FR:reactor/board-page/filter.milestone.menu.item
 * @req FR:reactor/board-page/filter.milestone.name
 * @req FR:reactor/board-page/filter.milestone.latest.tip
 * @req FR:reactor/board-page/filter.milestone.menu.zero
 * @req FR:reactor/board-page/filter.milestone.menu.stay
 */
export function Rail({ disabled, rows, sel, collections, firstRepos, icons, needsMe, wide, over, navRef, onNeedsMe, onRepos, onMilestones, onSettings, onOpenRepo }: { /** Settings shows: the rail does nothing. @req FR:reactor/board-page/settings.busy */ disabled?: boolean; rows: QueueRow[]; sel: Sel; collections?: string[]; firstRepos?: string[]; icons?: Record<string, string>; needsMe: boolean; wide: boolean; over?: boolean; navRef?: { current: HTMLElement | null }; onNeedsMe: (on: boolean) => void; onRepos: (r: string[]) => void; onMilestones: (m: string[]) => void; onSettings?: () => void; onOpenRepo?: (repo: string) => void }) {
  const [fly, setFly] = useState<string | null>(null);
  const [ms, setMs] = useState(false);
  const anchors = useRef(new Map<string, HTMLButtonElement | null>());
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const tiles = collectionTiles(rows, sel, collections, firstRepos, icons);
  const chips = milestoneChips(rows, sel);
  const none = !needsMe && !sel.repos.length && !sel.milestones.length;
  const total = visible(rows, sel).length;

  const collection = (p: CollectionTile, e: MouseEvent) => {
    const names = p.repos.map((r) => r.repo);
    const all = names.every((r) => sel.repos.includes(r));
    if (e.metaKey || e.ctrlKey || e.shiftKey) onRepos(all ? sel.repos.filter((r) => !names.includes(r)) : [...new Set([...sel.repos, ...names])]);
    else onRepos(all && sel.repos.length === names.length ? [] : names);
  };
  const items: Item[] = [
    { key: 'needs', label: S.railNeeds, badge: needsCount(rows, sel), glyph: <Target16Regular />, on: needsMe, tip: S.needsMeTip, onClick: () => onNeedsMe(!needsMe) },
    { key: 'all', label: S.railAll, count: total, glyph: <TextBulletListLtr16Regular />, on: none, onClick: () => { onNeedsMe(false); onRepos([]); onMilestones([]); } },
  ];
  const collectionItems: Item[] = tiles.map((p) => {
    const names = p.repos.map((r) => r.repo);
    const picked = names.filter((r) => sel.repos.includes(r)).length;
    return {
      key: `p:${p.name}`, label: p.name, count: p.count, badge: p.needs, glyph: <span aria-hidden>{p.icon ?? monogram(p.name)}</span>, on: names.length > 0 && picked === names.length, partial: picked > 0 && picked < names.length, zero: p.count === 0,
      tip: t('railCollectionTip', { name: p.name, needs: p.needs, open: p.count }), onClick: (e) => collection(p, e), onMore: () => setFly(fly === p.name ? null : p.name), flyout: true,
    };
  });
  const all = [...items, ...collectionItems];
  const focusAt = (i: number) => { const el = document.querySelectorAll<HTMLButtonElement>('.rx-rail [data-tile]')[Math.max(0, i)]; el?.focus(); };
  const tileKey = (e: KeyboardEvent, i: number, it: Item) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = document.querySelectorAll('.rx-rail [data-tile]').length; focusAt(Math.min(n - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))); }
    else if (e.key === 'ArrowRight' && it.onMore) { e.preventDefault(); it.onMore(); }
  };
  const tile = (it: Item, i: number) => (
    <button key={it.key} type="button" data-tile ref={(el) => { anchors.current.set(it.key, el); }} className="rx-tile" aria-pressed={it.on} data-partial={it.partial || undefined} data-zero={it.zero || undefined} title={it.tip}
      aria-label={`${it.label}${it.count !== undefined ? ` ${it.count}` : it.badge ? ` ${it.badge}` : ''}`} tabIndex={i === 0 ? 0 : -1}
      onClick={(e) => it.onClick(e)} onContextMenu={(e) => { if (it.onMore) { e.preventDefault(); it.onMore(); } }} onKeyDown={(e) => tileKey(e, i, it)}>
      <span className="rx-tg">{it.glyph}</span><span className="rx-tl">{it.label}</span>{it.count !== undefined && <span className="rx-tc">{it.count}</span>}
      {!!it.badge && it.badge > 0 && <span className="rx-tb2" aria-hidden>{it.badge}</span>}
    </button>
  );
  const flyTile = fly ? tiles.find((p) => p.name === fly) : undefined;
  const picked = (repo: string) => sel.repos.includes(repo);
  return (
    <nav ref={navRef as { current: HTMLElement | null }} className="rx-rail" inert={disabled || undefined} data-disabled={disabled || undefined} data-wide={wide || undefined} data-over={over || undefined} aria-label={S.railLabel}>
      {all.slice(0, 2).map((it, i) => tile(it, i))}
      <div className="rx-rs" role="separator" />
      {all.slice(2).map((it, i) => tile(it, i + 2))}
      <div className="rx-rs" role="separator" />
      <button type="button" className="rx-tile" data-tile tabIndex={-1} ref={(el) => { anchors.current.set('ms', el); }} aria-expanded={ms} aria-pressed={sel.milestones.length > 0} aria-label={S.milestoneMenu} title={S.milestoneMenu} onClick={() => { setMs(!ms); setFly(null); }}>
        <span className="rx-tg"><Flag16Regular /></span><span className="rx-tl">{S.milestones}</span>{sel.milestones.length > 0 && <span className="rx-tc">{sel.milestones.length}</span>}
      </button>
      <div className="rx-rsp" />
      {onSettings && <button type="button" className="rx-tile" data-tile tabIndex={-1} aria-label={S.settings} title={S.settings} onClick={onSettings}><span className="rx-tg"><Settings16Regular /></span><span className="rx-tl">{S.settings}</span></button>}
      {flyTile && (
        <Pop label={flyTile.name} className="rx-fly" anchor={anchors.current.get(`p:${flyTile.name}`) ?? null} onClose={() => setFly(null)}>
          <h4><span>{flyTile.name}</span>
            <span className="rx-fa2">
              <button type="button" onClick={() => onRepos([...new Set([...sel.repos, ...flyTile.repos.map((r) => r.repo)])])}>{S.railSelectAll}</button>
              <button type="button" onClick={() => onRepos(sel.repos.filter((r) => !flyTile.repos.some((x) => x.repo === r)))}>{S.railSelectNone}</button>
            </span>
          </h4>
          {flyTile.repos.map((r) => (
            <div key={r.repo} className="rx-fr" data-zero={r.count === 0 || undefined}>
              <button type="button" role="checkbox" aria-checked={picked(r.repo)} aria-label={`${repoName(r.repo)} ${r.count}`} title={r.repo} className="rx-frb" onClick={() => onRepos(toggle(sel.repos, r.repo))}>
                <i className="rx-ck" data-on={picked(r.repo) || undefined} aria-hidden /><span aria-hidden>{r.emoji}</span><span className="rx-frn">{repoName(r.repo)}</span><em>{r.count}</em>
              </button>
              {onOpenRepo && <button type="button" className="rx-fo" aria-label={t('repoPulls', { repo: repoName(r.repo) })} title={t('repoPulls', { repo: repoName(r.repo) })} onClick={() => onOpenRepo(r.repo)}>↗</button>}
            </div>
          ))}
        </Pop>
      )}
      {ms && (
        <Pop label={S.milestones} className="rx-fly rx-msp" anchor={anchors.current.get('ms') ?? null} onClose={() => setMs(false)}>
          <h4><span>{S.milestones}</span></h4>
          <MilestoneRow on={sel.milestones.includes(LATEST)} label={`⭐ ${S.latest}`} title={[S.latestTip, ...latestTip(rows), S.latestNone].join('\n')} count={latestCount(rows, sel)} onClick={() => onMilestones(toggle(sel.milestones, LATEST))} />
          {milestoneMenu(chips).map((m) => (
            <MilestoneRow key={m.key} on={sel.milestones.includes(m.key)} zero={m.count === 0 && !sel.milestones.includes(m.key)} count={m.count}
              label={m.name ? `${m.repos.map((r) => r.emoji).join('')} ${m.repos.map((r) => repoName(r.repo)).join(', ')} · ${m.name}` : S.noMilestone}
              title={m.name ? `${m.repos.map((r) => repoName(r.repo)).join(', ')}${m.dueOn ? ` · due ${m.dueOn.slice(0, 10)}` : ''}` : S.noMilestoneTip} onClick={() => onMilestones(toggle(sel.milestones, m.key))} />
          ))}
        </Pop>
      )}
    </nav>
  );
}

function MilestoneRow({ on, label, count, zero, title, onClick }: { on: boolean; label: string; count: number; zero?: boolean; title?: string; onClick: () => void }) {
  return (
    <div className="rx-fr" data-zero={zero || undefined}>
      <button type="button" role="checkbox" aria-checked={on} aria-label={`${label} ${count}`} title={title} className="rx-frb" onClick={onClick}>
        <i className="rx-ck" data-on={on || undefined} aria-hidden /><span className="rx-frn">{label}</span><em>{count}</em>
      </button>
    </div>
  );
}
