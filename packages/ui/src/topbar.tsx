/**
 * The top bar: one band across the window, with the rail toggle and title, the search box, and Refresh, Run, and the pane toggle.
 */
import type { RefObject } from 'react';
import { ArrowClockwise16Regular, ArrowLeft16Regular, Button, Dismiss16Regular, Filter16Regular, Navigation16Regular, PanelLeft16Regular, PanelRight16Regular, Search16Regular } from './genesis';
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
  /** The Needs me and All segments: how many rows need the owner, and whether the lens is on. */
  needs?: { on: boolean; count: number; onChange: (on: boolean) => void; disabled?: boolean };
  /** The rail toggle, with whether the rail shows. */
  rail?: { on: boolean; toggle: (e: { altKey?: boolean }) => void; /** The window is too narrow for the rail beside the board. */ narrow: boolean };
  /** Settings shows: a Back button replaces the rail toggle. */
  back?: () => void;
  menu?: () => void;
  refresh?: { onClick: () => void; busy: boolean; tip: string; stale?: string };
  run?: { count: number; running: boolean; onClick: () => void };
  pane?: { on: boolean; toggle: () => void };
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
 * @req FR:reactor/board-page/filter.needs
 * @req FR:reactor/board-page/filter.needs.tip
 * @req FR:reactor/board-page/filter.needs.state
 * @req FR:reactor/board-page/open.brand
 * @req FR:reactor/board-page/look.controls
 * @req FR:reactor/board-page/state.refresh
 * @req FR:reactor/board-page/state.refresh.tip
 * @req FR:reactor/board-page/state.age.place
 * @req FR:reactor/board-page/act.run
 * @req FR:reactor/board-page/act.run.count
 * @req FR:reactor/board-page/act.run.idle
 * @req FR:reactor/board-page/filter.scope.active
 * @req FR:reactor/board-page/settings.@view.bar
 * @req FR:reactor/board-page/settings.busy
 * @req FR:reactor/app/native.titlebar.drag
 * @req FR:reactor/app/native.titlebar.inset
 * @req FR:reactor/app/native.titlebar.full
 * @req FR:reactor/app/native.menu.windows.button
 */
export function TopBar(p: Props) {
  return (
    <header className="rx-head">
      <div className="rx-hl">
        {p.back
          ? <Button appearance="subtle" className="rx-hb rx-hi rx-nav" icon={<ArrowLeft16Regular />} aria-label={S.settingsBack} title={S.settingsBack} onClick={p.back} />
          : p.rail && <Button appearance="subtle" className="rx-hb rx-hi rx-nav" icon={p.rail.narrow ? <Filter16Regular /> : <PanelLeft16Regular />} aria-label={p.rail.narrow ? S.filters : S.toggleRail} aria-pressed={p.rail.on} title={p.rail.narrow ? S.filters : S.toggleRail} onClick={(e) => p.rail!.toggle(e)} />}
        {p.menu && <Button appearance="subtle" className="rx-hb rx-hi" icon={<Navigation16Regular />} aria-label={S.menu} title={S.menu} onClick={p.menu} />}
        <div className="rx-ttl">
          {p.back ? <h1>{S.settingsTitle}</h1> : <h1>{p.title}</h1>}
          {!p.back && p.subtitle && <span role="status">{p.subtitle}</span>}
        </div>
        {p.filtered && !p.back && <Button appearance="subtle" size="small" className="rx-hi rx-xs" icon={<Dismiss16Regular />} aria-label={S.clearFilters} title={S.clearFilters} onClick={p.onClear} />}
        {p.needs && !p.back && (
          <div className="rx-lens" role="group" aria-label={S.needsLens}>
            <button type="button" aria-pressed={p.needs.on} aria-label={`${S.railNeeds} ${p.needs.count}`} title={S.needsMeTip} disabled={p.needs.disabled} onClick={() => p.needs!.onChange(!p.needs!.on)}>{S.railNeeds}<b data-zero={p.needs.count === 0 || undefined}>{p.needs.count}</b></button>
            <button type="button" aria-pressed={!p.needs.on} aria-label={S.railAll} title={S.railAll} disabled={p.needs.disabled} onClick={() => p.needs!.onChange(false)}>{S.railAllShort}</button>
          </div>
        )}
      </div>
      <SearchBox value={p.search} onChange={p.onSearch} inputRef={p.searchRef} label={p.searchLabel} placeholder={p.searchPlaceholder} />
      <div className="rx-hr">
        {p.refresh?.stale && <span className="rx-stale">{p.refresh.stale}</span>}
        {p.refresh && <Button appearance="subtle" className="rx-hb rx-hi rx-rf" data-busy={p.refresh.busy || undefined} icon={<ArrowClockwise16Regular />} disabled={!!p.back} aria-label={S.refresh} title={p.refresh.tip} onClick={p.refresh.onClick} />}
        {p.run && p.run.count > 0 && <Button className="rx-hb rx-run" appearance="primary" disabled={p.run.running || !!p.back} title={t('runTip', { n: p.run.count })} onClick={p.run.onClick}>{p.run.running ? S.running : t('runCount', { n: p.run.count })}</Button>}
        {p.pane && <Button appearance="subtle" className="rx-hb rx-hi" icon={<PanelRight16Regular />} disabled={!!p.back} aria-label={S.togglePane} aria-pressed={p.pane.on} title={S.togglePane} onClick={p.pane.toggle} />}
      </div>
    </header>
  );
}
