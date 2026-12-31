/**
 * The top bar: one band across the window, with the rail toggle, the title and Refresh, the search box, and the pane toggle.
 */
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Play16Regular, Chat16Regular, Keyboard24Regular, TextBulletListLtr24Regular, TextBulletListLtr16Regular, Play24Regular, ArrowClockwise24Regular, ArrowSync24Regular, ChevronDown16Regular, ArrowLeft24Regular, Button, Dismiss16Regular, Dismiss24Regular, Filter24Regular, Menu, MenuDivider, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, MoreHorizontal24Regular, Navigation24Regular, PanelLeft24Regular, PanelRight24Regular, PersonFeedback24Regular, Search16Regular, Settings24Regular } from './genesis';
import type { ListView } from '@xerilium/catalyst-queue/schema';
import { S, t } from './strings';
import { useLightDismiss } from './pop';

/** The queue is old enough to say so. @req FR:reactor/board-page/look.header.list.age */
export const STALE_MS = 10 * 60_000;

const LIST_VIEWS: Record<ListView, string> = { layered: S.sLayoutLayered, flat: S.sLayoutFlat, ranked: S.sLayoutRanked };

/**
 * The search box: the focus ring wraps the whole box, never the inner field.
 * @req FR:reactor/board-page/look.header.search
 * @req FR:reactor/board-page/filter.search.ring
 * @req FR:reactor/board-page/filter.search.keys
 * @req FR:reactor/board-page/keys.escape
 */
export function SearchBox({ value, onChange, inputRef, label, placeholder, onEscape }: { value: string; onChange: (s: string) => void; inputRef?: RefObject<HTMLInputElement | null>; label: string; placeholder: string; onEscape?: () => void }) {
  return (
    <label className="rx-search">
      <Search16Regular aria-hidden />
      <input ref={inputRef} type="search" aria-label={label} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (value) onChange(''); else { (e.target as HTMLInputElement).blur(); onEscape?.(); } } }} />
      {value ? <button type="button" className="rx-sx" aria-label={S.searchClear} onClick={() => onChange('')}><Dismiss16Regular /></button> : null}
    </label>
  );
}

/** The rail toggle: whether the rail shows, and whether it sits in the nav header. */
export interface RailState { on: boolean; toggle: (e: { altKey?: boolean }) => void; /** The window is too narrow for the rail beside the board. */ narrow: boolean; /** The expanded nav holds the toggle in its own header. @req FR:reactor/board-page/look.header.nav */ inNav?: boolean }

/** The nav toggle button, in the nav header or at the start of the list header. */
export function RailToggle({ rail }: { rail: RailState }) {
  return <Button appearance="subtle" className="rx-hb rx-hi rx-nav" icon={rail.narrow ? <Filter24Regular /> : <PanelLeft24Regular />} aria-label={rail.narrow ? S.filters : S.toggleRail} aria-pressed={rail.on} title={rail.narrow ? S.filters : S.toggleRail} onClick={(e) => rail.toggle(e)} />;
}

interface Props {
  /** The title block: the scope name, and the line under it. */
  title: string;
  subtitle?: string;
  /** True while a filter is on, so a clear button shows beside the title. */
  filtered?: boolean;
  onClear?: () => void;
  search: string;
  onSearch: (s: string) => void;
  searchRef?: RefObject<HTMLInputElement | null>;
  searchLabel: string;
  searchPlaceholder: string;
  /** The rail toggle, with whether the rail shows. */
  rail?: RailState;
  /** Settings shows: a Back button replaces the rail toggle. */
  back?: () => void;
  /** The title beside Back, when it is not Settings. */
  heading?: string;
  menu?: () => void;
  /** The Notifications tray, when the rail does not hold it. @req FR:reactor/board-page/notify.place */
  /** Monitoring has nothing to search. @req FR:reactor/board-page/monitor.search.none */
  noSearch?: boolean;
  /** Shows the nav when it is hidden; the command bar holds the Filters command. @req FR:reactor/board-page/look.header.filters */
  filters?: () => void;
  tray?: ReactNode;
  /** The List choice of the PR list. @req FR:reactor/board-page/open.list */
  list?: { value: ListView; onPick: (v: ListView) => void; onGuide?: () => void };
  refresh?: { onClick: () => void; /** Refresh all: reads every PR again and starts nothing. @req FR:reactor/board-page/look.header.refresh.every */ onAll?: () => void; /** Start sweep. @req FR:reactor/sweep-driver/sweep.now */ onSweep?: () => void; busy: boolean; tip: string; stale?: string; /** The updated time, always, such as `Updated 3 min ago`. */ age?: string; /** The flyout: what the last refresh did, and the log buttons. */ panel?: { lines: string[]; error: boolean; onOpenLog?: () => void; onRevealLog?: () => void } };
  pane?: { on: boolean; toggle: () => void };
  /** The Focus split button, next to Refresh list. @req FR:reactor/focus/enter.button */
  focus?: {
    count: number;
    /** Set while Focus is on: the first command reads `Leave focus`. @req FR:reactor/focus/enter.button.leave */
    on?: boolean; onLeave?: () => void; onView: () => void;
    /** The menu items that change the set, each with its count and a line of what it covers. @req FR:reactor/focus/enter.button.menu */
    items: { id: string; label: string; line: string; onPick: () => void; disabled?: boolean }[];
  };
  /** While Focus is on, the bar is its header and the command bar holds its commands. @req FR:reactor/focus/view.header */
  /** The due chip of the one milestone the board shows, beside the title. @req FR:reactor/releases/view.due */
  due?: { text: string; tone: string };
  focusBar?: { sub: string; due?: { text: string; tone: string }; time: string; keys: () => void; exit: () => void; commands: ReactNode };
  /** The tools the rail does not hold: the Sweep control, and the More menu with Feedback and Settings. @req FR:reactor/board-page/nav.tools.top */
  tools?: { sweep?: ReactNode; onChat?: () => void; onFeedback?: () => void; onSettings?: () => void; settingsOn?: boolean };
}

/**
 * The band. It is a drag region, and its controls are not.
 * @req FR:reactor/board-page/look.header.panels
 * @req FR:reactor/board-page/look.titlebar.title
 * @req FR:reactor/board-page/look.header.list
 * @req FR:reactor/board-page/look.titlebar.height
 * @req FR:reactor/board-page/look.header.icons
 * @req FR:reactor/board-page/look.titlebar.windows
 * @req FR:reactor/board-page/look.header.nav
 * @req FR:reactor/board-page/open.brand
 * @req FR:reactor/board-page/look.controls
 * @req FR:reactor/board-page/state.refresh
 * @req FR:reactor/board-page/state.refresh.tip
 * @req FR:reactor/board-page/state.refresh.result
 * @req FR:reactor/board-page/state.refresh.error
 * @req FR:reactor/board-page/state.refresh.panel
 * @req FR:reactor/board-page/look.header.list.age
 * @req FR:reactor/board-page/act.now
 * @req FR:reactor/board-page/filter.scope.active
 * @req FR:reactor/board-page/settings.@view.bar
 * @req FR:reactor/board-page/settings.busy
 * @req FR:reactor/app/native.titlebar.drag
 * @req FR:reactor/app/native.titlebar.inset
 * @req FR:reactor/app/native.titlebar.full
 * @req FR:reactor/app/native.menu.windows.button
 * @req FR:reactor/board-page/notify.place
 */
export function TopBar(p: Props) {
  const [fly, setFly] = useState(false);
  // @req FR:reactor/focus/enter.button.place
  // @req FR:reactor/focus/enter.button.count
  // @req FR:reactor/focus/enter.button.primary
  // @req FR:reactor/focus/enter.button.leave.plain
  // @req FR:reactor/focus/enter.button.leave.danger
  // @req FR:reactor/focus/enter.button.hidden
  const hr = useRef<HTMLDivElement>(null);
  useLightDismiss(fly, (n) => !!hr.current?.contains(n), () => setFly(false), false);
  return (
    <header className="rx-head">
      <div className="rx-hrow">
        <div className="rx-hl">
          {p.back
            ? <Button appearance="subtle" className="rx-hb rx-hi rx-nav" icon={<ArrowLeft24Regular />} aria-label={S.settingsBack} title={S.settingsBack} onClick={p.back} />
            : p.rail && !p.rail.inNav && <RailToggle rail={p.rail} />}
          {p.menu && <Button appearance="subtle" className="rx-hb rx-hi" icon={<Navigation24Regular />} aria-label={S.menu} title={S.menu} onClick={p.menu} />}
          <div className="rx-ttl">
            {p.back ? <h1>{p.heading ?? S.settingsTitle}</h1> : <h1>{p.title}</h1>}
            {!p.back && p.focusBar ? <span role="status" className="rx-hmeta" data-testid="focus-progress">{p.focusBar.sub}</span> : !p.back && p.subtitle && <span role="status" className="rx-hmeta">{p.subtitle}</span>}
          </div>
          {/* The time of the last read sits at the right end of the title row, yellow when stale. @req FR:reactor/board-page/look.header.list.age */}
          {!p.back && p.focusBar?.due && <span className="rx-sh-chip" data-u={p.focusBar.due.tone} data-testid="focus-due">{p.focusBar.due.text}</span>}
          {!p.back && !p.focusBar && p.due && <span className="rx-sh-chip" data-u={p.due.tone} data-testid="release-due">{p.due.text}</span>}
          {!p.back && p.focusBar ? <span className="rx-hage" data-testid="focus-time">{p.focusBar.time}</span> : !p.back && p.refresh && (p.refresh.stale ? <span className="rx-hage rx-stale">{p.refresh.stale}</span> : p.refresh.age && <span className="rx-hage">{p.refresh.age}</span>)}
  
        </div>
        <div className="rx-hr">
          {p.tray}
          {p.tools?.sweep}
          {p.tools && (p.tools.onFeedback || p.tools.onSettings || p.tools.onChat) && (
            <Menu>
              <MenuTrigger disableButtonEnhancement>
                <Button appearance="subtle" className="rx-hb rx-hi" icon={<MoreHorizontal24Regular />} aria-label={S.moreTools} title={S.moreTools} />
              </MenuTrigger>
              <MenuPopover className="rx-menu">
                <MenuList>
                  {p.tools.onChat && <MenuItem icon={<Chat16Regular />} onClick={p.tools.onChat}>{S.chatReactor}</MenuItem>}
                  {p.tools.onFeedback && <MenuItem icon={<PersonFeedback24Regular />} onClick={p.tools.onFeedback}>{S.fbButton}</MenuItem>}
                  {p.tools.onSettings && <MenuItem icon={<Settings24Regular />} onClick={p.tools.onSettings}>{S.settings}</MenuItem>}
                </MenuList>
              </MenuPopover>
            </Menu>
          )}
          {!p.back && p.focusBar && (
            <span className="rx-hfo">
              <Button appearance="subtle" className="rx-hb rx-hi" data-testid="focus-help" icon={<Keyboard24Regular />} aria-label={S.focusHelp} title={S.focusHelp} aria-keyshortcuts="Meta+/ Control+/" onClick={p.focusBar.keys} />
            </span>
          )}
          {p.pane && !p.back && !p.pane.on && <Button appearance="subtle" className="rx-hb rx-hi" icon={<PanelRight24Regular />} aria-label={S.togglePane} aria-pressed={p.pane.on} title={S.togglePane} onClick={p.pane.toggle} />}
        </div>
      </div>
      <div className="rx-hs rx-cmdbar" hidden={p.noSearch && !(p.refresh && !p.back) && !(p.focus && !p.back) && !(p.filters && !p.back) && !(p.list && !p.back) ? true : undefined} role="toolbar" aria-label={S.commandBar}>
        {p.focus?.on && !p.back && <Button appearance="subtle" className="rx-cb rx-cbleave" data-testid="focus-leave" icon={<Dismiss16Regular />} aria-label={S.focusLeave} onClick={p.focus.onLeave}>{S.focusLeave}</Button>}
        {p.focus && !p.focus.on && !p.back && (
          <span className="rx-split2 rx-fsplit" role="group" aria-label={S.focusSplit} data-testid="focus-split">
            <Button appearance="primary" className="rx-cb rx-cbp" data-testid="focus-start" icon={<Play24Regular />} disabled={p.focus.count === 0} title={p.focus.count === 0 ? S.focusNothing : undefined} aria-keyshortcuts="f" onClick={p.focus.onView}>{t('focusLabel', { n: p.focus.count })}</Button>
            {p.focus.items.length > 0 && (
              <Menu>
                <MenuTrigger disableButtonEnhancement><Button appearance="primary" className="rx-cb rx-cbm rx-cbp" data-testid="focus-menu" icon={<ChevronDown16Regular />} aria-label={S.focusMenuMore} title={S.focusMenuMore} /></MenuTrigger>
                <MenuPopover className="rx-menu"><MenuList>
                  {/* The primary command is the first item. @req FR:reactor/board-page/look.split */}
                  <MenuItem icon={<Play16Regular />} disabled={p.focus.count === 0} onClick={p.focus.onView}>{t('focusLabel', { n: p.focus.count })}</MenuItem>
                  {p.focus.items.map((it) => <MenuItem key={it.id} icon={<Play16Regular />} data-testid={`focus-${it.id}`} disabled={it.disabled} title={it.line} onClick={it.onPick}>{it.label}</MenuItem>)}
                </MenuList></MenuPopover>
              </Menu>
            )}
          </span>
        )}
        {/* @req FR:reactor/board-page/open.list @req FR:reactor/board-page/open.list.guide */}
        {p.list && !p.back && !p.focusBar && (
          <Menu checkedValues={{ list: [p.list.value] }} onCheckedValueChange={(_e, d) => p.list!.onPick(d.checkedItems[0] as ListView)}>
            <MenuTrigger disableButtonEnhancement><Button appearance="subtle" className="rx-cb rx-cbf" icon={<TextBulletListLtr24Regular />} title={S.sLayoutHint}>{t('listButton', { view: LIST_VIEWS[p.list.value] })}<ChevronDown16Regular aria-hidden /></Button></MenuTrigger>
            <MenuPopover className="rx-menu"><MenuList>
              {(Object.keys(LIST_VIEWS) as ListView[]).map((v) => <MenuItemRadio key={v} name="list" value={v}>{LIST_VIEWS[v]}</MenuItemRadio>)}
              {p.list.onGuide && <><MenuDivider /><MenuItem icon={<TextBulletListLtr16Regular />} onClick={p.list.onGuide}>{S.gGuideOpen}</MenuItem></>}
            </MenuList></MenuPopover>
          </Menu>
        )}
        {!p.back && p.focusBar && <span className="rx-hrf rx-fcmds">{p.focusBar.commands}</span>}
        {p.filters && !p.back && <Button appearance="subtle" className="rx-cb rx-cbf" icon={<Filter24Regular />} iconPosition="before" aria-label={S.filters} title={S.filters} onClick={p.filters}>{S.filters}<ChevronDown16Regular aria-hidden /></Button>}
        <span className="rx-hrf" ref={hr} onKeyDown={(e) => { if (e.key === 'Escape' && fly) { e.stopPropagation(); setFly(false); } }}>
            {p.refresh && !p.back && !p.focusBar && (
              <span className="rx-split2" role="group" aria-label={S.refreshGroup}>
              <Button appearance="subtle" className="rx-cb rx-rf" data-busy={p.refresh.busy || undefined} icon={<ArrowClockwise24Regular />} disabled={!!p.back} aria-label={S.refreshList} title={p.refresh.tip} onClick={(e) => { if (p.refresh!.panel && (e.shiftKey || e.ctrlKey || e.metaKey)) setFly((v) => !v); else p.refresh!.onClick(); }} onKeyDown={(e) => { if (p.refresh!.panel && (e.key === 'ArrowDown' || e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) { e.preventDefault(); setFly(true); } }} aria-haspopup={p.refresh.panel ? 'true' : undefined} aria-expanded={p.refresh.panel ? fly : undefined}>{S.refreshList}</Button>
                {p.refresh.onAll && (
                  <Menu>
                    <MenuTrigger disableButtonEnhancement><Button appearance="subtle" className="rx-cb rx-cbm" icon={<ChevronDown16Regular />} aria-label={S.refreshMore} title={S.refreshMore} /></MenuTrigger>
                    <MenuPopover className="rx-menu"><MenuList><MenuItem icon={<ArrowClockwise24Regular />} onClick={p.refresh.onClick}>{S.refreshList}</MenuItem><MenuItem icon={<ArrowSync24Regular />} onClick={p.refresh.onAll}>{S.refreshAll}</MenuItem>{p.refresh.onSweep && <MenuItem icon={<Play16Regular />} onClick={p.refresh.onSweep}>{S.capStartSweep}</MenuItem>}</MenuList></MenuPopover>
                  </Menu>
                )}
              </span>
            )}
            {fly && p.refresh?.panel && (
              <div className="rx-rfpop" role="group" aria-label={S.refreshPanel}>
                {p.refresh.panel.lines.map((l, i) => <p key={i} className={i === 1 && p.refresh!.panel!.error ? 'rx-rferr2' : undefined}>{l}</p>)}
                <div className="rx-fa">
                  {p.refresh.panel.onOpenLog && <Button size="small" onClick={() => { p.refresh!.panel!.onOpenLog!(); setFly(false); }}>{S.sLogOpen}</Button>}
                  {p.refresh.panel.onRevealLog && <Button size="small" onClick={() => { p.refresh!.panel!.onRevealLog!(); setFly(false); }}>{S.logReveal}</Button>}
                </div>
              </div>
            )}
          </span>
        {!p.noSearch && <SearchBox value={p.search} onChange={p.onSearch} inputRef={p.searchRef} label={p.searchLabel} placeholder={p.searchPlaceholder} />}
      </div>
    </header>
  );
}
