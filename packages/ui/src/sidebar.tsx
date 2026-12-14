/**
 * The sidebar: the same filters as the chip bar, as a source list with a count on each item.
 */
import { useEffect, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { isNeedsMe, type QueueRow } from '@xerilium/catalyst-queue/schema';
import { ToggleButton } from './genesis';
import { LATEST, latestCount, milestoneChips, repoChips, repoName, visible, type MilestoneChip, type Sel } from './board';
import { S } from './strings';

/** The window width from which the sidebar shows. @req FR:reactor/board-page/filter.sidebar */
export const SIDEBAR_MIN_WINDOW = 1100;
export const SIDEBAR_WIDTH = { min: 180, def: 208, max: 280 } as const;
const KEY = 'reactor.sidebar';
const clamp = (n: number) => Math.max(SIDEBAR_WIDTH.min, Math.min(SIDEBAR_WIDTH.max, Math.round(n)));

const read = (): { hidden: boolean; width: number } => {
  try { const x = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { hidden?: unknown; width?: unknown }; return { hidden: x.hidden === true, width: typeof x.width === 'number' ? clamp(x.width) : SIDEBAR_WIDTH.def }; } catch { return { hidden: false, width: SIDEBAR_WIDTH.def }; }
};

/**
 * Whether the sidebar shows, and its width. The View menu hides it; the choice stays in the window's storage.
 * @req FR:reactor/board-page/filter.sidebar
 * @req FR:reactor/board-page/filter.sidebar.size
 * @req FR:reactor/board-page/filter.sidebar.chips
 */
export function useSidebar() {
  const [win, setWin] = useState(() => window.innerWidth);
  const [s, setS] = useState(read);
  useEffect(() => { const f = () => setWin(window.innerWidth); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);
  const save = (next: { hidden: boolean; width: number }) => { setS(next); try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* no storage */ } };
  const fits = win >= SIDEBAR_MIN_WINDOW;
  return {
    /** The window is wide enough to hold a sidebar. */
    fits, shown: fits && !s.hidden, width: s.width, win,
    toggle: () => save({ ...s, hidden: !s.hidden }),
    resize: (w: number | undefined) => save({ ...s, width: w === undefined ? SIDEBAR_WIDTH.def : clamp(w) }),
  };
}

/** The count of a needs-me item: the Needs me rows under the repo, milestone, and search filters. */
export const needsCount = (rows: QueueRow[], sel: Sel): number => visible(rows, sel).filter((r) => isNeedsMe(r.group)).length;

/**
 * Needs me, the milestones, and the repos by project, each with its count. A zero item is muted.
 * @req FR:reactor/board-page/filter.sidebar.items
 * @req FR:reactor/board-page/filter.sidebar.same
 * @req FR:reactor/board-page/filter.sidebar.zero
 */
export function Sidebar({ rows, sel, projects, firstRepos, needsMe, width, onNeedsMe, onRepos, onMilestones, onResize }: { rows: QueueRow[]; sel: Sel; projects?: string[]; firstRepos?: string[]; needsMe: boolean; width: number; onNeedsMe: (on: boolean) => void; onRepos: (r: string[]) => void; onMilestones: (m: string[]) => void; onResize: (w: number | undefined) => void }) {
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const ms = milestoneChips(rows, sel);
  const msLabel = (m: MilestoneChip) => (m.name ? m.name : S.noMilestone);
  const item = (key: string, on: boolean, emoji: string, label: string, n: number, click: () => void, title?: string) => (
    <ToggleButton key={key} appearance="subtle" className="rx-si" checked={on} data-zero={n === 0 || undefined} title={title} aria-label={`${label} ${n}`} onClick={click}>
      <span className="rx-se" aria-hidden>{emoji}</span><span className="rx-sl">{label}</span><span className="rx-sn">{n}</span>
    </ToggleButton>
  );
  const drag = (e: PointerEvent) => { if (e.buttons === 1) onResize(e.clientX); };
  const key = (e: KeyboardEvent) => { if (e.key === 'ArrowLeft') { e.preventDefault(); onResize(width - 16); } else if (e.key === 'ArrowRight') { e.preventDefault(); onResize(width + 16); } };
  return (
    <aside className="rx-sb" aria-label={S.sidebarLabel} style={{ width }}>
      <div className="rx-sbt" />
      <div className="rx-sbl">
        {item('needs', needsMe, '🎯', S.needsMe.replace('🎯 ', ''), needsCount(rows, sel), () => onNeedsMe(!needsMe), S.needsMeTip)}
        <h3>{S.milestones}</h3>
        {item('latest', sel.milestones.includes(LATEST), '⭐', S.latest, latestCount(rows, sel), () => onMilestones(toggle(sel.milestones, LATEST)))}
        {ms.map((m) => item(`m:${m.key}`, sel.milestones.includes(m.key), m.name ? m.repos.map((r) => r.emoji).join('') : '∅', msLabel(m), m.count, () => onMilestones(toggle(sel.milestones, m.key))))}
        {repoChips(rows, sel, projects, firstRepos).map((c) => (
          <div key={c.name} role="group" aria-label={c.name}>
            <h3>{c.name}</h3>
            {c.chips.map((x) => item(`r:${x.repo}`, sel.repos.includes(x.repo), x.emoji, repoName(x.repo), x.count, () => onRepos(toggle(sel.repos, x.repo)), x.repo))}
          </div>
        ))}
      </div>
      <div className="rx-sbr" role="separator" aria-orientation="vertical" aria-label={S.sidebarResize} tabIndex={0} aria-valuenow={width} aria-valuemin={SIDEBAR_WIDTH.min} aria-valuemax={SIDEBAR_WIDTH.max}
        onPointerDown={(e) => (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)} onPointerMove={drag} onDoubleClick={() => onResize(undefined)} onKeyDown={key} />
    </aside>
  );
}
