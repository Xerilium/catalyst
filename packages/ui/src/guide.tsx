/**
 * The groups guide: a flyout that explains every PR group, in board order, from the one description of each group.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { GROUP_ORDER, GROUP_TREE, PARENT_ORDER, isNeedsMe, type GroupId, type ParentId } from '@xerilium/catalyst-queue/schema';
import { Search16Regular } from './genesis';
import { Flyout } from './flyout';
import { layers } from './board';
import { splitEmoji } from './icons';
import './guide.css';
import { S, groupDesc, groupTitle, t } from './strings';

type Id = GroupId | ParentId;
/** The number of PRs the board shows in each group now. */
export type GuideCounts = Partial<Record<Id, number>>;
interface GuideApi { open: (id?: Id) => void; counts: (c: GuideCounts) => void }
const Guide = createContext<GuideApi | undefined>(undefined);

/** Opens the groups guide, at one group when given; undefined outside a guide provider. */
export const useGuide = () => useContext(Guide)?.open;
/** Gives the guide the counts the board shows now. @req FR:reactor/board-page/guide.count */
export const useGuideCounts = () => useContext(Guide)?.counts;

/**
 * Holds the guide for the page under it, so any balloon can open it.
 * @req FR:reactor/board-page/guide
 * @req FR:reactor/board-page/guide.keys
 */
export function GroupsGuideProvider({ children }: { children: ReactNode }) {
  const [at, setAt] = useState<Id | null | undefined>(undefined);
  const [counts, setCounts] = useState<GuideCounts>({});
  const open = useCallback((id?: Id) => setAt(id ?? null), []);
  const [api] = useState<GuideApi>(() => ({ open, counts: setCounts }));
  return (
    <Guide.Provider value={api}>
      {children}
      <GroupsGuide at={at} counts={counts} onClose={() => setAt(undefined)} />
    </Guide.Provider>
  );
}

/**
 * The counts of the groups the board shows: 0 for a group with no row, and each parent the sum of its sub-groups.
 * @req FR:reactor/board-page/guide.count
 */
export function guideCounts(groups: { id: GroupId; rows: unknown[] }[]): GuideCounts {
  const c: GuideCounts = {};
  for (const id of GROUP_ORDER) c[id] = groups.find((g) => g.id === id)?.rows.length ?? 0;
  for (const p of PARENT_ORDER) c[p] = GROUP_TREE[p].reduce((n, g) => n + (c[g] ?? 0), 0);
  return c;
}

/** True when the group, or one of its sub-groups, waits on the owner. */
const needsYou = (id: Id): boolean => (id in GROUP_TREE ? GROUP_TREE[id as ParentId].some((g) => isNeedsMe(g)) : isNeedsMe(id as GroupId));

/**
 * The flyout: every group in board order, each parent with its sub-groups under it, each with its title, count, and description.
 * The group it opened at is marked and in view.
 * @req FR:reactor/board-page/guide
 * @req FR:reactor/board-page/guide.source
 * @req FR:reactor/board-page/guide.target
 * @req FR:reactor/board-page/guide.find
 * @req FR:reactor/board-page/guide.you
 * @req FR:reactor/board-page/guide.count
 */
function GroupsGuide({ at, counts, onClose }: { at: Id | null | undefined; counts: GuideCounts; onClose: () => void }) {
  const [q, setQ] = useState('');
  const marked = useRef<HTMLDivElement>(null);
  const open = at !== undefined;
  useEffect(() => { if (!open) return; setQ(''); const id = requestAnimationFrame(() => marked.current?.scrollIntoView?.({ block: 'center' })); return () => cancelAnimationFrame(id); }, [at, open]);
  const needle = q.trim().toLowerCase();
  const hit = (id: Id) => !needle || `${groupTitle(id)} ${groupDesc(id)}`.toLowerCase().includes(needle);
  const all = layers(GROUP_ORDER.map((id) => ({ id, rows: [] })));
  const shown = all.flatMap((l) => {
    if (!l.parent) return hit(l.id) ? [{ id: l.id as Id, kids: [] as GroupId[] }] : [];
    const kids = GROUP_TREE[l.id].filter(hit);
    return hit(l.id) ? [{ id: l.id as Id, kids: [...GROUP_TREE[l.id]] }] : kids.length ? [{ id: l.id as Id, kids }] : [];
  });

  const head = (id: Id, sub: boolean) => {
    const H = sub ? 'h4' : 'h3';
    const [emoji, rest] = splitEmoji(groupTitle(id));
    const n = counts[id];
    return (
      <div className="rx-gitem" ref={id === at ? marked : undefined} aria-current={id === at || undefined} data-sub={sub || undefined} data-you={needsYou(id) || undefined}>
        <div className="rx-gline">
          <H className="rx-gname">{emoji ? <><span className="rx-gico">{emoji}</span> {rest}</> : groupTitle(id)}</H>
          {needsYou(id) && <span className="rx-gyou">{S.gGuideYou}</span>}
          {n !== undefined && <span className="rx-gnum" data-zero={n === 0 || undefined} aria-label={t('gGuideCount', { n })}>{n}</span>}
        </div>
        <p className="rx-gdesc">{groupDesc(id)}</p>
      </div>
    );
  };
  return (
    <Flyout open={open} onClose={onClose} title={S.gGuideTitle} className="rx-guide"
      toolbar={<>
        <p className="rx-gintro">{S.gGuideIntro}</p>
        <label className="rx-gfind"><Search16Regular aria-hidden /><input type="search" value={q} placeholder={S.gGuideFind} aria-label={S.gGuideFind} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape' && q) { e.preventDefault(); e.stopPropagation(); setQ(''); } }} /></label>
      </>}>
      {shown.map((l) => (
        <section key={l.id} className="rx-gpar" aria-label={groupTitle(l.id)}>
          {head(l.id, false)}
          {l.kids.length > 0 && <div className="rx-gkids">{l.kids.map((g) => <div key={g}>{head(g, true)}</div>)}</div>}
        </section>
      ))}
      {shown.length === 0 && <p className="rx-gnone" role="status">{t('gGuideNone', { q: q.trim() })}</p>}
    </Flyout>
  );
}
