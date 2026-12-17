/**
 * The icon button and its picker: a search field, an Icons tab of Fluent icons and an Emoji tab of the whole emoji set, a button for each category, and Use default.
 * The picker opens in a layer over the page, so no card clips it.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Input } from './genesis';
import { CATEGORIES, canDraw, findIcons } from './emojis';
import { ICON_CATEGORIES } from './iconData';
import { FLUENT_PREFIX, RepoIcon, findFluent, fluentName } from './icons';
import { S, t } from './strings';

const COLS = 8;
const WIDTH = 328;
const HEIGHT = 380;

/**
 * @req FR:reactor/board-page/settings.repos.icon
 * @req FR:reactor/board-page/settings.repos.icon.default
 * @req FR:reactor/board-page/settings.repos.icon.set
 * @req FR:reactor/board-page/settings.repos.icon.emoji
 * @req FR:reactor/board-page/settings.repos.icon.keys
 * @req FR:reactor/board-page/settings.repos.icon.focus
 * @req FR:reactor/board-page/settings.keys
 */
export function IconPicker({ repo, value, auto, onPick, openKey = 0 }: { repo: string; /** The saved icon: `fluent:Name` or an emoji. */ value?: string; /** The default icon, shown when none is saved. */ auto: string; onPick: (e: string | null) => void; /** Opens the picker when it grows, as a menu item asks. */ openKey?: number }) {
  const [on, setOn] = useState(false);
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<'icons' | 'emoji'>('icons');
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => { if (openKey > 0) setOn(true); }, [openKey]);

  const foundEmoji = useMemo(() => (q.trim() ? findIcons(q) : null), [q]);
  const foundIcons = useMemo(() => (q.trim() ? findFluent(q) : null), [q]);
  const found = tab === 'emoji' ? foundEmoji : foundIcons;
  // The tab opens on the kind of the saved icon.
  useEffect(() => { if (on) setTab(value && fluentName(value) === null ? 'emoji' : 'icons'); }, [on]); // eslint-disable-line react-hooks/exhaustive-deps
  const close = useCallback(() => { setOn(false); setQ(''); btn.current?.focus(); }, []);
  const pick = (e: string | null) => { onPick(e); close(); };

  // Place the layer under the button, or above it when the window ends first.
  useLayoutEffect(() => {
    if (!on || !btn.current) { setAt(null); return; }
    const r = btn.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom;
    const top = below >= HEIGHT + 8 || below >= r.top ? r.bottom + 4 : Math.max(8, r.top - HEIGHT - 4);
    setAt({ top, left: Math.max(8, Math.min(r.left, window.innerWidth - WIDTH - 8)) });
  }, [on]);
  useEffect(() => {
    if (!on) return;
    const out = (e: MouseEvent) => { const n = e.target as Node; if (!box.current?.contains(n) && !btn.current?.contains(n)) setOn(false); };
    document.addEventListener('mousedown', out);
    return () => document.removeEventListener('mousedown', out);
  }, [on]);
  useEffect(() => { if (on && at) search.current?.focus(); }, [on, at]);

  const sections = () => [...(body.current?.querySelectorAll<HTMLElement>('[data-section]') ?? [])].map((x) => [...x.querySelectorAll<HTMLButtonElement>('[data-cell]')]).filter((x) => x.length);
  /** The cell one row down or up: the same column, the last cell of a short row, the next or previous section, or the search field (null). */
  const vertical = (from: HTMLButtonElement, dir: 1 | -1): HTMLButtonElement | null | undefined => {
    const secs = sections();
    const s = secs.findIndex((x) => x.includes(from));
    const list = secs[s]!;
    const i = list.indexOf(from);
    const col = i % COLS;
    const j = i + dir * COLS;
    if (j >= 0 && j < list.length) return list[j];
    if (dir === 1) {
      const lastRow = Math.floor((list.length - 1) / COLS);
      if (Math.floor(i / COLS) < lastRow) return list[list.length - 1];
      const next = secs[s + 1];
      return next ? next[Math.min(col, next.length - 1)] : undefined;
    }
    const prev = secs[s - 1];
    if (!prev) return null;
    const row = Math.floor((prev.length - 1) / COLS) * COLS;
    return prev[Math.min(row + col, prev.length - 1)];
  };
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    const el = document.activeElement as HTMLButtonElement | null;
    const all = sections().flat();
    if (el === search.current) {
      if (e.key === 'ArrowDown' && all.length) { e.preventDefault(); all[0]!.focus(); }
      return;
    }
    const i = all.indexOf(el!);
    if (i < 0) return;
    const own = sections().find((x) => x.includes(el!))!;
    let to: HTMLButtonElement | null | undefined;
    if (e.key === 'ArrowRight') to = all[Math.min(all.length - 1, i + 1)];
    else if (e.key === 'ArrowLeft') to = all[Math.max(0, i - 1)];
    else if (e.key === 'ArrowDown') to = vertical(el!, 1);
    else if (e.key === 'ArrowUp') to = vertical(el!, -1);
    else if (e.key === 'Home') to = own[0];
    else if (e.key === 'End') to = own[own.length - 1];
    else return;
    e.preventDefault();
    if (to === null) search.current?.focus(); else to?.focus();
  };
  const jump = (name: string) => body.current?.querySelector<HTMLElement>(`[data-section="${name}"]`)?.scrollIntoView?.({ block: 'start' });

  const label = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  const icell = (name: string) => <button key={name} type="button" data-cell title={label(name)} aria-label={label(name)} aria-pressed={value === `${FLUENT_PREFIX}${name}`} tabIndex={-1} onClick={() => pick(`${FLUENT_PREFIX}${name}`)}><RepoIcon value={`${FLUENT_PREFIX}${name}`} /></button>;
  const cell = (e: string, w: string) => !canDraw(e) ? null : <button key={e} type="button" data-cell title={w.split(' ').slice(0, 4).join(' ')} aria-label={e} aria-pressed={e === value} tabIndex={-1} onClick={() => pick(e)}>{e}</button>;
  const layer = on && at && (
    <div ref={box} className="rx-picker" role="dialog" aria-label={S.sPickTitle} style={{ top: at.top, left: at.left, width: WIDTH, maxHeight: HEIGHT }} onKeyDown={keys}>
      <Input ref={search} type="search" aria-label={S.sPickSearch} placeholder={S.sPickSearch} value={q} onChange={(_, d) => setQ(d.value)} />
      <div className="rx-pmode" role="tablist" aria-label={S.sPickTitle}>
        {([['icons', S.sPickIcons], ['emoji', S.sPickEmoji]] as const).map(([id, text]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{text}</button>)}
      </div>
      {!found && (
        <div className="rx-ptabs" role="group" aria-label={S.sPickCategories}>
          {tab === 'emoji'
            ? CATEGORIES.map((c) => <button key={c.name} type="button" title={c.name} aria-label={c.name} tabIndex={-1} onClick={() => jump(c.name)}>{c.tab}</button>)
            : ICON_CATEGORIES.map((c) => <button key={c.name} type="button" title={c.name} aria-label={c.name} tabIndex={-1} onClick={() => jump(c.name)}><RepoIcon value={`${FLUENT_PREFIX}${c.tab}`} /></button>)}
        </div>
      )}
      <div className="rx-pbody" ref={body}>
        {found ? (
          <section data-section="results" aria-label={S.sPickResults}>
            {found.length === 0 ? <p className="rx-m rx-pnone" role="status">{t('sPickSearchEmpty', { q: q.trim() })}</p> : <div className="rx-pgrid" role="group" aria-label={S.sPickResults}>{tab === 'emoji' ? (found as ReturnType<typeof findIcons>).map(([e, w]) => cell(e, w)) : (found as readonly string[]).map(icell)}</div>}
          </section>
        ) : tab === 'emoji' ? CATEGORIES.map((c) => (
          <section key={c.name} data-section={c.name} aria-label={c.name}>
            <div className="rx-psec">{c.name}</div>
            <div className="rx-pgrid" role="group" aria-label={c.name}>{c.icons.map(([e, w]) => cell(e, w))}</div>
          </section>
        )) : ICON_CATEGORIES.map((c) => (
          <section key={c.name} data-section={c.name} aria-label={c.name}>
            <div className="rx-psec">{c.name}</div>
            <div className="rx-pgrid" role="group" aria-label={c.name}>{c.icons.map(([n]) => icell(n))}</div>
          </section>
        ))}
      </div>
      <div className="rx-pft"><Button size="small" appearance="subtle" icon={<RepoIcon value={auto} />} onClick={() => pick(null)}>{S.sPickDefault}</Button></div>
    </div>
  );
  return (
    <div className="rx-ic">
      <button ref={btn} type="button" className="rx-icb" aria-label={t('sIcon', { repo })} aria-haspopup="dialog" aria-expanded={on} onClick={() => (on ? close() : setOn(true))}><RepoIcon value={value ?? auto} /></button>
      {layer && createPortal(layer, btn.current?.closest('.rx-region') ?? document.body)}
    </div>
  );
}
