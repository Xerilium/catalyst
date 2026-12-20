/**
 * The top bar: one band across the window, with the rail toggle, the title and Refresh, the search box, and the pane toggle.
 */
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ArrowClockwise16Regular, ArrowLeft16Regular, Button, Dismiss16Regular, Filter16Regular, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, MoreHorizontal16Regular, Navigation16Regular, PanelLeft16Regular, PanelRight16Regular, PersonFeedback20Regular, Search16Regular, Settings20Regular } from './genesis';
import { S, t } from './strings';

/** The queue is old enough to say so. @req FR:reactor/board-page/state.age.place */
export const STALE_MS = 10 * 60_000;

/**
 * The search box: the focus ring wraps the whole box, never the inner field.
 * @req FR:reactor/board-page/filter.search.place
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
      {value ? <button type="button" className="rx-sx" aria-label={S.searchClear} onClick={() => onChange('')}><Dismiss16Regular /></button> : <kbd className="rx-kbd" aria-hidden>/</kbd>}
    </label>
  );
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
  rail?: { on: boolean; toggle: (e: { altKey?: boolean }) => void; /** The window is too narrow for the rail beside the board. */ narrow: boolean };
  /** Settings shows: a Back button replaces the rail toggle. */
  back?: () => void;
  /** The title beside Back, when it is not Settings. */
  heading?: string;
  menu?: () => void;
  /** The Notifications tray, when the rail does not hold it. @req FR:reactor/board-page/notify.place */
  tray?: ReactNode;
  refresh?: { onClick: () => void; busy: boolean; tip: string; stale?: string; /** What the last refresh did, or why it failed. */ note?: { text: string; error: boolean }; /** The flyout: what the last refresh did, and the log buttons. */ panel?: { lines: string[]; error: boolean; onOpenLog?: () => void; onRevealLog?: () => void } };
  pane?: { on: boolean; toggle: () => void };
  /** The tools the rail does not hold: the Sweep control, and the More menu with Feedback and Settings. @req FR:reactor/board-page/nav.tools.top */
  tools?: { sweep?: ReactNode; onFeedback?: () => void; onSettings?: () => void; settingsOn?: boolean };
}

/**
 * The band. It is a drag region, and its controls are not.
 * @req FR:reactor/board-page/look.titlebar
 * @req FR:reactor/board-page/look.titlebar.title
 * @req FR:reactor/board-page/look.titlebar.layout
 * @req FR:reactor/board-page/look.titlebar.height
 * @req FR:reactor/board-page/look.titlebar.controls
 * @req FR:reactor/board-page/look.titlebar.windows
 * @req FR:reactor/board-page/look.titlebar.toggle
 * @req FR:reactor/board-page/open.brand
 * @req FR:reactor/board-page/look.controls
 * @req FR:reactor/board-page/state.refresh
 * @req FR:reactor/board-page/state.refresh.tip
 * @req FR:reactor/board-page/state.refresh.result
 * @req FR:reactor/board-page/state.refresh.error
 * @req FR:reactor/board-page/state.refresh.panel
 * @req FR:reactor/board-page/state.age.place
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
  const hr = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!fly) return;
    const away = (e: Event) => { if (!hr.current?.contains(e.target as Node)) setFly(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [fly]);
  return (
    <header className="rx-head">
      <div className="rx-hl">
        {p.back
          ? <Button appearance="subtle" className="rx-hb rx-hi rx-nav" icon={<ArrowLeft16Regular />} aria-label={S.settingsBack} title={S.settingsBack} onClick={p.back} />
          : p.rail && <Button appearance="subtle" className="rx-hb rx-hi rx-nav" icon={p.rail.narrow ? <Filter16Regular /> : <PanelLeft16Regular />} aria-label={p.rail.narrow ? S.filters : S.toggleRail} aria-pressed={p.rail.on} title={p.rail.narrow ? S.filters : S.toggleRail} onClick={(e) => p.rail!.toggle(e)} />}
        {p.menu && <Button appearance="subtle" className="rx-hb rx-hi" icon={<Navigation16Regular />} aria-label={S.menu} title={S.menu} onClick={p.menu} />}
        <div className="rx-ttl">
          {p.back ? <h1>{p.heading ?? S.settingsTitle}</h1> : <h1>{p.title}</h1>}
          {!p.back && p.subtitle && <span role="status">{p.subtitle}</span>}
        </div>
        {p.filtered && !p.back && <Button appearance="subtle" size="small" className="rx-hi rx-xs" icon={<Dismiss16Regular />} aria-label={S.clearFilters} title={S.clearFilters} onClick={p.onClear} />}
        <span className="rx-hrf" ref={hr} onKeyDown={(e) => { if (e.key === 'Escape' && fly) { e.stopPropagation(); setFly(false); } }}>
          {p.refresh && <Button appearance="subtle" className="rx-hb rx-hi rx-rf" data-busy={p.refresh.busy || undefined} icon={<ArrowClockwise16Regular />} disabled={!!p.back} aria-label={S.refresh} title={p.refresh.tip} onClick={(e) => { if (p.refresh!.panel && (e.shiftKey || e.ctrlKey || e.metaKey)) setFly((v) => !v); else p.refresh!.onClick(); }} onKeyDown={(e) => { if (p.refresh!.panel && (e.key === 'ArrowDown' || e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) { e.preventDefault(); setFly(true); } }} aria-haspopup={p.refresh.panel ? 'true' : undefined} aria-expanded={p.refresh.panel ? fly : undefined} />}
          {p.refresh?.note
            ? <span className={p.refresh.note.error ? 'rx-stale rx-rferr' : 'rx-rfnote'} role={p.refresh.note.error ? 'alert' : 'status'}>{p.refresh.note.text}</span>
            : p.refresh?.stale && <span className="rx-stale">{p.refresh.stale}</span>}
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
      </div>
      <SearchBox value={p.search} onChange={p.onSearch} inputRef={p.searchRef} label={p.searchLabel} placeholder={p.searchPlaceholder} />
      <div className="rx-hr">
        {p.tray}
        {p.tools?.sweep}
        {p.tools && (p.tools.onFeedback || p.tools.onSettings) && (
          <Menu>
            <MenuTrigger disableButtonEnhancement>
              <Button appearance="subtle" className="rx-hb rx-hi" icon={<MoreHorizontal16Regular />} aria-label={S.moreTools} title={S.moreTools} />
            </MenuTrigger>
            <MenuPopover className="rx-menu">
              <MenuList>
                {p.tools.onFeedback && <MenuItem icon={<PersonFeedback20Regular />} onClick={p.tools.onFeedback}>{S.fbButton}</MenuItem>}
                {p.tools.onSettings && <MenuItem icon={<Settings20Regular />} onClick={p.tools.onSettings}>{S.settings}</MenuItem>}
              </MenuList>
            </MenuPopover>
          </Menu>
        )}
        {p.pane && <Button appearance="subtle" className="rx-hb rx-hi" icon={<PanelRight16Regular />} disabled={!!p.back} aria-label={S.togglePane} aria-pressed={p.pane.on} title={S.togglePane} onClick={p.pane.toggle} />}
      </div>
    </header>
  );
}
