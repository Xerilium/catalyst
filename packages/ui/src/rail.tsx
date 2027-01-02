/**
 * The navigation: the Needs me lens, one tile per collection, Milestones, and Settings. Repos live in a flyout, never in the rail.
 */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { isNeedsMe, type QueueRow } from '@xerilium/catalyst-queue/schema';
import { unreadLabel } from './agentsUi';
import { Chat16Regular, ChevronRight16Regular, Dismiss12Regular, Flag20Regular, PersonAlert20Regular, Play16Regular, Pin20Regular, Play20Regular, Search16Regular, PersonFeedback20Regular, Settings20Regular, Tooltip } from './genesis';
import { DEFAULT_COLLECTION_ICON, RepoIcon } from './icons';
import { LATEST, NONE, countOf, latestCount, latestTip, milestoneChips, milestoneMenu, repoChips, repoName, counted, visible, type Container, type MilestoneChip, type Sel } from './board';
import { Pop } from './pop';
import { Target16Regular, Filter16Regular, Menu, MenuItem, MenuList, MenuPopover } from './genesis';
import { CapacityGauge } from './CapacityGauge';
import type { Driver } from './driver';
import { S, t } from './strings';
import { RailToggle, type RailState } from './topbar';

/** The window width from which the rail shows beside the board. @req FR:reactor/board-page/filter.scope.narrow */
export const RAIL_MIN_WINDOW = 900;
export const RAIL_WIDTH = { compact: 52, wide: 232 } as const;
const KEY = 'reactor.nav';

const read = (): { hidden: boolean; wide: boolean } => {
  try { const x = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { hidden?: unknown; wide?: unknown }; return { hidden: x.hidden === true, wide: x.wide !== false }; } catch { return { hidden: false, wide: true }; }
};

/**
 * Whether the rail shows, and whether it shows labels: expanded (the default), collapsed, or hidden. The toggle cycles the three; Alt-click, or `resize`, switches collapsed and expanded; the choice stays in the window's storage.
 * @req FR:reactor/board-page/filter.scope.state
 * @req FR:reactor/board-page/filter.scope.state.toggle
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
    mode: (s.hidden ? 'hidden' : s.wide ? 'expanded' : 'collapsed') as 'hidden' | 'collapsed' | 'expanded',
    /** Switches collapsed and expanded, and shows a hidden rail. */
    resize: () => save({ hidden: false, wide: !s.wide }),
    /** Cycles expanded, collapsed, hidden, and expanded again. */
    toggle: (e?: { altKey?: boolean }) => {
      if (e?.altKey) { save({ hidden: false, wide: !s.wide }); return; }
      if (!fits) { setOver(!over); return; }
      save(s.hidden ? { hidden: false, wide: true } : s.wide ? { hidden: false, wide: false } : { hidden: true, wide: false });
    },
    close: () => setOver(false),
  };
}

/** The count of a needs-me tile: the Needs me rows under the repo, milestone, and search filters. */
export const needsCount = (rows: QueueRow[], sel: Sel): number => countOf(counted(rows, { ...sel, needs: true }));

/** One collection of the rail: its repos, its count, and its Needs me count. */
export interface CollectionTile { name: string; repos: Container['chips']; count: number; needs: number; icon?: string }

/**
 * The collection tiles under the current filters.
 * @req FR:reactor/board-page/filter.scope.tiles
 */
export function collectionTiles(rows: QueueRow[], sel: Sel, collections: string[] = [], firstRepos: string[] = [], icons: Record<string, string> = {}): CollectionTile[] {
  const shown = counted(rows, { ...sel, needs: true }, 'repos');
  return repoChips(rows, sel, collections, firstRepos).map((c) => ({
    name: c.name, repos: c.chips, count: c.chips.reduce((n, x) => n + x.count, 0),
    needs: countOf(shown.filter((r) => r.collection === c.name)), icon: icons[c.name],
  }));
}

/** The scope in force, named for the top bar title: `Reactor` when none, `Needs me`, a collection, or a count of repos. @req FR:reactor/board-page/filter.scope.active */
export function scopeName(tiles: CollectionTile[], sel: Sel, needsMe: boolean, milestones: MilestoneChip[]): string {
  const parts: string[] = [];
  if (needsMe) parts.push(S.railNeeds);
  if (sel.repos.length) {
    const whole = tiles.filter((p) => p.repos.length > 0 && p.repos.every((r) => sel.repos.includes(r.repo)));
    const rest = sel.repos.filter((r) => !whole.some((p) => p.repos.some((x) => x.repo === r)));
    parts.push([...whole.map((p) => p.name), ...(rest.length ? [rest.length === 1 ? repoName(rest[0]!) : t('railRepos', { n: rest.length })] : [])].join(' + '));
  }
  if (sel.milestones.length) parts.push(sel.milestones.map((k) => (k === LATEST ? S.latest : milestones.find((m) => m.key === k)?.name || S.noMilestone)).join(', '));
  return parts.join(' · ') || S.title;
}

/**
 * The short form of a milestone name for a collapsed tile: the last four characters of a version, else the first letters of its words.
 * @req FR:reactor/board-page/filter.milestone.pin.remove
 */
export function pinGlyph(name: string): string {
  const v = name.match(/\d+(?:\.\d+)+/)?.[0];
  if (v) return v.slice(-4);
  if (name.length <= 4) return name;
  return name.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 4).toUpperCase() || name.slice(0, 4);
}

/**
 * The pins whose milestone the read data shows closed.
 * @req FR:reactor/board-page/filter.milestone.pin.closed
 */
export const closedPins = (rows: QueueRow[], pins: string[]): string[] => pins.filter((k) => rows.some((r) => r.detail?.milestone?.name === k && r.detail.milestone.closed));

interface Item { key: string; label: string; count?: number; needs?: number; glyph: ReactNode; on: boolean; partial?: boolean; zero?: boolean; tip: string; onClick: (e: MouseEvent) => void; onMore?: () => void; /** Adds or removes the tile in a multi-selection: Space. @req FR:reactor/board-page/filter.scope.select */ onMulti?: () => void; /** Selects only this item, for the context menu. @req FR:reactor/board-page/filter.scope.only */ only?: () => void; flyout?: boolean; /** Starts Focus: a play icon shown on hover and keyboard focus. @req FR:reactor/focus/enter.tile */ play?: () => void; gear?: boolean; /** A pinned milestone: the glyph is text, and the tile can drop its pin. */ pin?: { remove: () => void } }

/** The count pill of a tile: the real number, `12k` only above 9,999. @req FR:reactor/board-page/filter.scope.tile */
export const countText = (n: number): string => (n > 9999 ? `${Math.floor(n / 1000)}k` : String(n));

/**
 * The rail, with the collection flyout and the milestones popover.
 * @req FR:reactor/board-page/filter.scope
 * @req FR:reactor/board-page/filter.scope.tiles
 * @req FR:reactor/board-page/filter.scope.project
 * @req FR:reactor/board-page/filter.scope.flyout
 * @req FR:reactor/board-page/read.links
 * @req FR:reactor/board-page/filter.scope.keys
 * @req FR:reactor/board-page/filter.scope.zero
 * @req FR:reactor/board-page/filter.scope.space
 * @req FR:reactor/board-page/filter.scope.tile
 * @req FR:reactor/board-page/filter.scope.tip
 * @req FR:reactor/board-page/filter.scope.state
 * @req FR:reactor/board-page/filter.needs
 * @req FR:reactor/board-page/filter.needs.tip
 * @req FR:reactor/board-page/filter.needs.state
 * @req FR:reactor/board-page/settings.gear
 * @req FR:reactor/board-page/filter.scope.milestones.label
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
 * @req FR:reactor/board-page/filter.milestone.search
 * @req FR:reactor/board-page/filter.milestone.pin
 * @req FR:reactor/board-page/filter.milestone.pin.closed
 * @req FR:reactor/board-page/filter.milestone.pin.remove
 * @req FR:reactor/board-page/filter.milestone.pin.icon
 * @req FR:reactor/board-page/filter.milestone.more.glyph
 * @req FR:reactor/board-page/notify.place
 */
export function Rail({ pinnedView, tray, disabled, pins = [], onPins, settingsOn, capacity, lens, focus, rows, sel, collections, firstRepos, icons, wide, over, navRef, onRepos, onMilestones, onSettings, onFeedback, onChat, chatOn, unread, onOpenRepo, navToggle }: { /** The Pinned view item, under Needs me. @req FR:reactor/board-page/filter.pinned */ pinnedView?: { on: boolean; count: number; onChange: (on: boolean) => void }; /** The nav toggle, shown in the nav header while the nav is expanded. @req FR:reactor/board-page/look.header.nav */ navToggle?: RailState; /** Opens the feedback form; no button without it. @req FR:reactor/board-page/feedback */ onFeedback?: () => void; /** Opens the Reactor chat; no button without it. @req FR:reactor/chat/kinds.reactor */ onChat?: () => void; /** The unread agent and Tori messages on the Chat icon: a count, in the accent when any needs the owner. @req FR:reactor/releases/attention.badge */ unread?: { count: number; needsYou: boolean }; /** The chat shows, so its button is pressed and a second click closes it. @req FR:reactor/chat/tori.toggle */ chatOn?: boolean; /** The Notifications tray, above the capacity gauge. @req FR:reactor/board-page/notify */ tray?: ReactNode; /** Settings shows: the rail does nothing but its Settings button. @req FR:reactor/board-page/settings.busy */ disabled?: boolean; /** Settings shows, so its button is pressed. @req FR:reactor/board-page/settings.gear */ settingsOn?: boolean; /** The sweep driver, for the capacity ring above Settings. @req FR:reactor/sweep-driver/gauge.ring */ capacity?: { driver: Driver | undefined; monitoringOn?: boolean; onMonitoring: (tab?: string) => void; /** Closes Monitoring: the ring toggles it like the Settings gear. @req FR:reactor/sweep-driver/gauge.toggle */ onCloseMonitoring?: () => void; onSweepSettings?: () => void; onFocusPr?: (key: string) => void }; /** The Focus item, and the play icon of the Needs me tile. */ focus?: { on: boolean; count: number; onStart: () => void; onToggle: () => void }; /** The Needs me lens. @req FR:reactor/board-page/filter.needs */ lens?: { on: boolean; count: number; onChange: (on: boolean) => void }; rows: QueueRow[]; sel: Sel; collections?: string[]; firstRepos?: string[]; icons?: Record<string, string>; wide: boolean; over?: boolean; navRef?: { current: HTMLElement | null }; /** The pinned milestone names. */ pins?: string[]; /** Saves the pins, and the milestone selection when it changes with them. */ onPins?: (pins: string[], milestones?: string[]) => void; onRepos: (r: string[]) => void; onMilestones: (m: string[]) => void; onSettings?: () => void; onOpenRepo?: (repo: string) => void }) {
  const [fly, setFly] = useState<string | null>(null);
  const [ms, setMs] = useState(false);
  const [q, setQ] = useState('');
  const [ctx, setCtx] = useState<Item | null>(null);
  const anchors = useRef(new Map<string, HTMLButtonElement | null>());
  /** The room of the milestones: with less than 3 rows, the Pinned and Latest rows hide, and they return when 3 rows still fit. @req FR:reactor/board-page/nav.overflow.tight */
  const [tight, setTight] = useState(false);
  const msRef = useRef<HTMLDivElement>(null);
  const colRef = useRef<HTMLDivElement>(null);
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const tiles = collectionTiles(rows, sel, collections, firstRepos, icons);
  const chips = milestoneChips(rows, sel);
  const closed = closedPins(rows, pins);
  useEffect(() => { if (closed.length && onPins) onPins(pins.filter((k) => !closed.includes(k)), sel.milestones.filter((k) => !closed.includes(k))); }, [closed.join('\u0001')]); // eslint-disable-line react-hooks/exhaustive-deps
  // The pins follow the order of the milestone menu. @req FR:reactor/board-page/filter.milestone.pin.order
  const order = milestoneMenu(chips).map((c) => c.key);
  const rank = (k: string) => { const i = order.indexOf(k); return i < 0 ? order.length : i; };
  const pinned = pins.filter((k) => !closed.includes(k)).map((k, i) => [k, i] as const).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([k]) => k);
  const unpin = (k: string) => onPins?.(pins.filter((x) => x !== k), sel.milestones.filter((x) => x !== k));
  const pick = (key: string, named: boolean) => {
    if (named && onPins && !sel.milestones.includes(key)) onPins(pins.includes(key) ? pins : [...pins, key], [...sel.milestones, key]);
    else onMilestones(toggle(sel.milestones, key));
  };

  /**
   * The one rule of every nav item: a click toggles it in or out of its group; Alt-click or a double-click selects only it.
   * @req FR:reactor/board-page/filter.scope.select
   * @req FR:reactor/board-page/filter.scope.only
   */
  const choose = (current: string[], group: string[], set: (v: string[]) => void, e?: { altKey?: boolean; detail?: number }) => {
    const all = group.every((g) => current.includes(g));
    if (e?.altKey || (e?.detail ?? 0) >= 2) set(group);
    else set(all ? current.filter((x) => !group.includes(x)) : [...new Set([...current, ...group])]);
  };
  const reposOf = (p: CollectionTile) => p.repos.map((r) => r.repo);
  const multi = (p: CollectionTile) => choose(sel.repos, reposOf(p), onRepos);
  const collection = (p: CollectionTile, e: MouseEvent) => choose(sel.repos, reposOf(p), onRepos, e);
  const milestone = (k: string, e?: MouseEvent) => choose(sel.milestones, [k], onMilestones, e);
  const collectionItems: Item[] = tiles.map((p) => {
    const names = p.repos.map((r) => r.repo);
    const picked = names.filter((r) => sel.repos.includes(r)).length;
    return {
      key: `p:${p.name}`, label: p.name, count: p.count, needs: p.needs, glyph: <RepoIcon value={p.icon ?? DEFAULT_COLLECTION_ICON} />, on: names.length > 0 && picked === names.length, partial: picked > 0 && picked < names.length, zero: p.count === 0,
      tip: t('railCollectionTip', { name: p.name, needs: p.needs, open: p.count }), onClick: (e) => collection(p, e), only: () => onRepos(reposOf(p)), onMore: () => setFly(fly === p.name ? null : p.name), onMulti: () => multi(p), flyout: true,
    };
  });
  const lensItem: Item[] = lens ? [{ key: 'lens', label: S.railNeeds, count: lens.count, needs: lens.count, glyph: <PersonAlert20Regular />, on: lens.on, zero: lens.count === 0, tip: `${S.needsMeTip}\n${t('navTipNeeds', { n: lens.count })}`, onClick: () => lens.onChange(!lens.on), ...(focus && focus.count > 0 ? { play: focus.onStart } : {}) }] : [];
  const pinnedItem: Item[] = pinnedView ? [{ key: 'pinned', label: S.railPinned, count: pinnedView.count, glyph: <Pin20Regular />, on: pinnedView.on, zero: pinnedView.count === 0, tip: `${S.pinnedTip}\n${t('navTipPinned', { n: pinnedView.count })}`, onClick: () => pinnedView.onChange(!pinnedView.on) }] : [];
  const focusItem: Item[] = []; // Focus starts from the command bar and the Needs me play icon, not a nav entry
  const latestItem: Item = { key: 'm:latest', label: S.latest, count: latestCount(rows, sel, !!lens?.on), glyph: '⭐', on: sel.milestones.includes(LATEST), zero: latestCount(rows, sel, !!lens?.on) === 0, tip: [S.latestTip, ...latestTip(rows), S.latestNone].join('\n'), onClick: (e) => milestone(LATEST, e), only: () => onMilestones([LATEST]) };
  const pinItems: Item[] = pinned.map((k) => {
    const chip = chips.find((c) => c.key === k);
    const n = chip?.count ?? 0;
    const repos = chip?.repos ?? [];
    // The icon of the milestone's repo (the first, when several share the name); the flag only when no repo is known. @req FR:reactor/board-page/filter.milestone.pin.icon
    const glyph = <>{repos[0] ? <RepoIcon value={repos[0].emoji} className="rx-pf" /> : <Flag20Regular className="rx-pf" aria-hidden />}<span className="rx-pg">{pinGlyph(k)}</span></>;
    return { key: `m:${k}`, label: k, count: n, glyph, on: sel.milestones.includes(k), zero: n === 0, tip: [t('pinTip', { name: k, open: n }), ...(repos.length ? [repos.map((r) => repoName(r.repo)).join(', ')] : [])].join('\n'), onClick: (e) => milestone(k, e), only: () => onMilestones([k]), pin: { remove: () => unpin(k) } };
  });
  // A selected milestone with no pin is listed too, or the nav looks as if nothing is selected. @req FR:reactor/board-page/filter.milestone.picked
  const chosen: Item[] = sel.milestones.filter((k) => k !== LATEST && !pinned.includes(k)).map((k) => {
    const chip = chips.find((c) => c.key === k);
    const name = k === NONE ? S.noMilestone : k;
    const n = chip?.count ?? 0;
    return { key: `m:${k}`, label: name, count: n, glyph: <><Flag20Regular className="rx-pf" aria-hidden /><span className="rx-pg">{k === NONE ? S.noMilestoneGlyph : pinGlyph(k)}</span></>, on: true, zero: n === 0, tip: t('pinTip', { name, open: n }), onClick: (e) => milestone(k, e), only: () => onMilestones([k]) };
  });
  const msItems = tight ? [...pinItems, ...chosen] : [latestItem, ...pinItems, ...chosen];
  const top = [...lensItem, ...(tight ? [] : pinnedItem), ...focusItem];
  const hiddenRows = pinnedItem.length + 1;
  useLayoutEffect(() => {
    const el = msRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const check = () => {
      const row = el.querySelector<HTMLElement>('.rx-rcol ~ [data-tile], .rx-rcol ~ .rx-pw [data-tile]')?.getBoundingClientRect().height || 36;
      const room = el.clientHeight - (colRef.current?.offsetHeight ?? 0);
      if (!tight && room > 0 && room < 3 * row) setTight(true);
      else if (tight && room - hiddenRows * (row + 2) >= 3 * row) setTight(false);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  });
  const all = [...top, ...collectionItems, ...msItems];
  const focusAt = (i: number) => { const el = document.querySelectorAll<HTMLButtonElement>('.rx-rail [data-tile]')[Math.max(0, i)]; el?.focus(); };
  const tileKey = (e: KeyboardEvent, i: number, it: Item) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = document.querySelectorAll('.rx-rail [data-tile]').length; focusAt(Math.min(n - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))); }
    else if (e.key === 'Enter' && e.shiftKey && it.only) { e.preventDefault(); it.only(); }
    else if (e.key === ' ' && it.onMulti) { e.preventDefault(); it.onMulti(); }
    else if (e.key === 'ArrowRight' && it.onMore) { e.preventDefault(); it.onMore(); }
  };
  /** One nav item in a Fluent tooltip to its right, with its name and count. @req FR:reactor/board-page/filter.scope.tip */
  const tile = (it: Item, i: number) => {
    const el = (
    <Tooltip key={it.key} relationship="description" positioning="after" withArrow content={it.tip}>
      <button type="button" data-tile data-gear={it.gear || undefined} ref={(el) => { anchors.current.set(it.key, el); }} className="rx-tile" aria-pressed={it.on} data-partial={it.partial || undefined} data-zero={it.zero || undefined}
        aria-label={`${it.label}${it.count !== undefined ? ` ${it.count}` : ''}`} tabIndex={i === 0 ? 0 : -1} inert={(disabled && !it.gear) || undefined}
        onClick={(e) => it.onClick(e)} onContextMenu={(e) => { if (it.only || it.onMore) { e.preventDefault(); setCtx(it); } }} onKeyDown={(e) => tileKey(e, i, it)}
        onKeyUp={(e) => { if (e.key === ' ' && it.onMulti) e.preventDefault(); }}>
        <span className="rx-tg" aria-hidden>{it.glyph}</span><span className="rx-tl">{it.label}</span>{it.count !== undefined && ' '}
        {it.count !== undefined && <span className="rx-tc" data-needs={(it.needs ?? 0) > 0 || undefined} data-empty={it.count === 0 || undefined} aria-hidden>{countText(it.count)}</span>}
      </button>
    </Tooltip>
    );
    // A collection tile has its own chevron button for the repo flyout, shown on hover and focus. Right-click and Right arrow open the same flyout. @req FR:reactor/board-page/filter.scope.repos.chevron
    if (!it.pin && it.flyout && it.onMore) return (
      <div key={it.key} className="rx-cw">
        {el}
        <Tooltip relationship="label" positioning="after" withArrow content={S.railChooseReposTip}>
          <button type="button" className="rx-fb" tabIndex={-1} inert={disabled || undefined} aria-haspopup="dialog" aria-label={`${S.railChooseRepos}: ${it.label}`} onClick={(e) => { e.stopPropagation(); it.onMore!(); }}><ChevronRight16Regular aria-hidden /></button>
        </Tooltip>
      </div>
    );
    // The Needs me tile has a play icon that starts Focus, shown on hover and keyboard focus only, as the chevron is. @req FR:reactor/focus/enter.tile.hover
    if (!it.pin && it.play) return (
      <div key={it.key} className="rx-cw">
        {el}
        {/* @req FR:reactor/focus/enter.tile.count */}
        <Tooltip relationship="label" positioning="after" withArrow content={S.focusThese}>
          <button type="button" className="rx-fb" tabIndex={-1} inert={disabled || undefined} aria-label={S.focusThese} onClick={(e) => { e.stopPropagation(); it.play!(); }}><Play16Regular aria-hidden /></button>
        </Tooltip>
      </div>
    );
    if (!it.pin) return el;
    return (
      <div key={it.key} className="rx-pw">
        {el}
        <Tooltip relationship="label" positioning="after" withArrow content={S.pinRemoveKey}>
          <button type="button" className="rx-px" tabIndex={-1} inert={disabled || undefined} aria-label={`${S.pinRemove}: ${it.label}`} onClick={() => it.pin!.remove()}><Dismiss12Regular aria-hidden /></button>
        </Tooltip>
      </div>
    );
  };
  const needle = q.trim().toLowerCase();
  const menu = milestoneMenu(chips).filter((m) => !needle || `${m.repos.map((r) => repoName(r.repo)).join(' ')} ${m.name || S.noMilestone}`.toLowerCase().includes(needle));
  const flyTile = fly ? tiles.find((p) => p.name === fly) : undefined;
  const picked = (repo: string) => sel.repos.includes(repo);
  return (
    <nav ref={navRef as { current: HTMLElement | null }} className="rx-rail" data-disabled={disabled || undefined} data-wide={wide || undefined} data-over={over || undefined} aria-label={S.railLabel}>
      {ctx && (
        <Menu open onOpenChange={(_, d) => { if (!d.open) setCtx(null); }} positioning={{ target: anchors.current.get(ctx.key) ?? undefined, position: 'after', align: 'start' }}>
          <MenuPopover>
            <MenuList>
              {ctx.only && <MenuItem icon={<Target16Regular />} onClick={() => { ctx.only!(); setCtx(null); }}>{S.railOnly}</MenuItem>}
              {ctx.onMore && <MenuItem icon={<Filter16Regular />} onClick={() => { ctx.onMore!(); setCtx(null); }}>{S.railChooseRepos}</MenuItem>}
            </MenuList>
          </MenuPopover>
        </Menu>
      )}
      <div className="rx-rhead">{navToggle && <RailToggle rail={navToggle} />}</div>
      {top.map((it, i) => tile(it, i))}
      {top.length > 0 && <div className="rx-rs" role="separator" />}
      <div className="rx-rms" ref={msRef}>
      <div className="rx-rcol" ref={colRef}>
      {collectionItems.map((it, i) => tile(it, i + top.length))}
      <div className="rx-rs" role="separator" />
      <div className="rx-rsh" aria-hidden>{S.railMilestones}</div>
      </div>
      {msItems.map((it, i) => tile(it, i + top.length + collectionItems.length))}
      <Tooltip relationship="description" positioning="after" withArrow content={S.milestoneMenu}>
        <button type="button" className="rx-tile" data-tile tabIndex={all.length === 0 ? 0 : -1} inert={disabled || undefined} ref={(el) => { anchors.current.set('ms', el); }} aria-expanded={ms} aria-haspopup="dialog" aria-label={S.railMore} onClick={() => { setMs(!ms); setQ(''); setFly(null); }}
          onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = document.querySelectorAll('.rx-rail [data-tile]'); const i = [...n].indexOf(e.currentTarget); focusAt(Math.min(n.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))); } }}>
          <span className="rx-tg"><Flag20Regular aria-hidden /></span><span className="rx-tl">{S.railMore}</span><span className="rx-tcv" aria-hidden><ChevronRight16Regular /></span>
        </button>
      </Tooltip>
      </div>
      <div className="rx-rsys">
      {tray}
      {capacity?.driver && <CapacityGauge driver={capacity.driver} rows={rows} monitoringOn={capacity.monitoringOn} onMonitoring={capacity.onMonitoring} onCloseMonitoring={capacity.onCloseMonitoring} onSettings={onSettings} onSweepSettings={capacity.onSweepSettings} onFocusPr={capacity.onFocusPr} />}
      {onChat && (
        <Tooltip relationship="description" positioning="after" withArrow content={S.chatReactorTip}>
          <button type="button" className="rx-tile" data-tile data-chat-toggle tabIndex={-1} aria-label={unreadLabel(unread?.count ?? 0)} aria-pressed={!!chatOn} onClick={onChat}><span className="rx-tg"><Chat16Regular data-testid="chat-icon" aria-hidden /></span><span className="rx-tl">{S.chatReactor}</span>{unread && unread.count > 0 && ' '}{unread && unread.count > 0 && <span className="rx-tc" data-testid="chat-unread" data-needs={unread.needsYou || undefined} data-level={unread.needsYou ? 'needs-you' : 'fyi'} aria-hidden>{countText(unread.count)}</span>}</button>
        </Tooltip>
      )}
      {onFeedback && (
        <Tooltip relationship="description" positioning="after" withArrow content={S.fbTitle}>
          <button type="button" className="rx-tile" data-tile tabIndex={-1} aria-label={S.fbButton} aria-pressed={false} onClick={onFeedback}><span className="rx-tg"><PersonFeedback20Regular /></span><span className="rx-tl">{S.fbButton}</span></button>
        </Tooltip>
      )}
      {onSettings && (
        <Tooltip relationship="description" positioning="after" withArrow content={S.settings}>
          <button type="button" className="rx-tile" data-tile data-gear tabIndex={-1} aria-label={S.settings} aria-pressed={settingsOn || false} onClick={onSettings}><span className="rx-tg"><Settings20Regular /></span><span className="rx-tl">{S.settings}</span></button>
        </Tooltip>
      )}
      </div>
      {flyTile && (
        <Pop label={flyTile.name} className="rx-fly" anchor={anchors.current.get(`p:${flyTile.name}`) ?? null} within={(n) => !!anchors.current.get(`p:${flyTile.name}`)?.closest('.rx-cw')?.contains(n)} onClose={() => setFly(null)}>
          <h4><span>{flyTile.name}</span>
            <span className="rx-fa2">
              <button type="button" onClick={() => onRepos([...new Set([...sel.repos, ...flyTile.repos.map((r) => r.repo)])])}>{S.railSelectAll}</button>
              <button type="button" onClick={() => onRepos(sel.repos.filter((r) => !flyTile.repos.some((x) => x.repo === r)))}>{S.railSelectNone}</button>
            </span>
          </h4>
          {flyTile.repos.map((r) => (
            <div key={r.repo} className="rx-fr" data-zero={r.count === 0 || undefined}>
              <button type="button" role="checkbox" aria-checked={picked(r.repo)} aria-label={`${repoName(r.repo)} ${r.count}`} title={r.repo} className="rx-frb" onClick={(e) => choose(sel.repos, [r.repo], onRepos, e)}>
                <i className="rx-ck" data-on={picked(r.repo) || undefined} aria-hidden /><RepoIcon value={r.emoji} className="rx-fri" /><span className="rx-frn">{repoName(r.repo)}</span><em>{r.count}</em>
              </button>
              {onOpenRepo && <button type="button" className="rx-fo" aria-label={t('repoPulls', { repo: repoName(r.repo) })} title={t('repoPulls', { repo: repoName(r.repo) })} onClick={() => onOpenRepo(r.repo)}>↗</button>}
            </div>
          ))}
        </Pop>
      )}
      {ms && (
        <Pop label={S.milestones} className="rx-fly rx-msp" anchor={anchors.current.get('ms') ?? null} onClose={() => setMs(false)}>
          <h4><span className="rx-fh"><Flag20Regular aria-hidden />{S.milestones}</span></h4>
          <label className="rx-fs"><Search16Regular aria-hidden /><input type="search" autoFocus value={q} placeholder={S.milestoneSearch} aria-label={S.milestoneSearch} onChange={(e) => setQ(e.target.value)} /></label>
          {(!q.trim() || S.latest.toLowerCase().includes(q.trim().toLowerCase())) && <MilestoneRow on={sel.milestones.includes(LATEST)} label={`⭐ ${S.latest}`} title={[S.latestTip, ...latestTip(rows), S.latestNone].join('\n')} count={latestCount(rows, sel, !!lens?.on)} onClick={() => onMilestones(toggle(sel.milestones, LATEST))} />}
          {menu.map((m) => (
            <MilestoneRow key={m.key} on={sel.milestones.includes(m.key)} zero={m.count === 0 && !sel.milestones.includes(m.key)} count={m.count}
              icons={m.name ? m.repos.map((r) => r.emoji) : undefined}
              label={m.name ? `${m.repos.map((r) => repoName(r.repo)).join(', ')} · ${m.name}` : S.noMilestone}
              title={m.name ? `${m.repos.map((r) => repoName(r.repo)).join(', ')}${m.dueOn ? ` · due ${m.dueOn.slice(0, 10)}` : ''}` : S.noMilestoneTip} onClick={() => pick(m.key, !!m.name)} />
          ))}
          {menu.length === 0 && q.trim() !== '' && !S.latest.toLowerCase().includes(q.trim().toLowerCase()) && <div className="rx-fe">{S.milestoneNoMatch}</div>}
        </Pop>
      )}
    </nav>
  );
}

function MilestoneRow({ on, label, icons, count, zero, title, onClick }: { on: boolean; label: string; /** The icons of the repos with the milestone. */ icons?: string[]; count: number; zero?: boolean; title?: string; onClick: () => void }) {
  return (
    <div className="rx-fr" data-zero={zero || undefined}>
      <button type="button" role="checkbox" aria-checked={on} aria-label={`${label} ${count}`} title={title} className="rx-frb" onClick={onClick}>
        <i className="rx-ck" data-on={on || undefined} aria-hidden />{icons?.map((v, i) => <RepoIcon key={i} value={v} className="rx-fri" />)}<span className="rx-frn">{label}</span><em>{count}</em>
      </button>
    </div>
  );
}
