/**
 * The groups guide: a flyout that explains every PR group, in board order, from the one description of each group.
 */
import { createContext, Fragment, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { GROUP_ORDER, GROUP_TREE, type GroupId, type ParentId } from '@xerilium/catalyst-queue/schema';
import { Button, Dismiss16Regular, DrawerBody, DrawerHeader, DrawerHeaderTitle, OverlayDrawer } from './genesis';
import { layers } from './board';
import { S, groupDesc, groupTitle } from './strings';

type Id = GroupId | ParentId;
const Guide = createContext<((id?: Id) => void) | undefined>(undefined);

/** Opens the groups guide, at one group when given; undefined outside a guide provider. */
export const useGuide = () => useContext(Guide);

/**
 * Holds the guide for the page under it, so any balloon can open it.
 * @req FR:reactor/board-page/guide
 * @req FR:reactor/board-page/guide.keys
 */
export function GroupsGuideProvider({ children }: { children: ReactNode }) {
  const [at, setAt] = useState<Id | null | undefined>(undefined);
  const back = useRef<HTMLElement | null>(null);
  const open = useCallback((id?: Id) => { back.current = document.activeElement as HTMLElement | null; setAt(id ?? null); }, []);
  const close = () => { setAt(undefined); requestAnimationFrame(() => back.current?.focus?.()); };
  return (
    <Guide.Provider value={open}>
      {children}
      {at !== undefined && <GroupsGuide at={at} onClose={close} />}
    </Guide.Provider>
  );
}

/**
 * The flyout: every group in board order, each parent with its sub-groups under it, each with its title and description. The group it opened at is marked and in view.
 * @req FR:reactor/board-page/guide
 * @req FR:reactor/board-page/guide.source
 * @req FR:reactor/board-page/guide.target
 */
function GroupsGuide({ at, onClose }: { at: Id | null; onClose: () => void }) {
  const marked = useRef<HTMLDivElement>(null);
  useEffect(() => { const id = requestAnimationFrame(() => marked.current?.scrollIntoView?.({ block: 'center' })); return () => cancelAnimationFrame(id); }, [at]);
  const entry = (id: Id, sub: boolean) => {
    const H = sub ? 'h4' : 'h3';
    const here = id === at;
    return (
      <div className="rx-gitem" ref={here ? marked : undefined} aria-current={here || undefined} data-sub={sub || undefined}>
        <H className="rx-gname">{groupTitle(id)}</H>
        <p className="rx-gdesc">{groupDesc(id)}</p>
      </div>
    );
  };
  const all = layers(GROUP_ORDER.map((id) => ({ id, rows: [] })));
  return (
    <OverlayDrawer open position="end" size="medium" className="rx-guide" aria-label={S.gGuideTitle} onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DrawerHeader>
        <DrawerHeaderTitle action={<Button appearance="subtle" aria-label={S.gGuideClose} icon={<Dismiss16Regular />} onClick={onClose} />}>{S.gGuideTitle}</DrawerHeaderTitle>
      </DrawerHeader>
      <DrawerBody>
        <p className="rx-m">{S.gGuideIntro}</p>
        {all.map((l) => l.parent
          ? <section key={l.id} className="rx-gpar" aria-label={groupTitle(l.id)}>{entry(l.id, false)}<div className="rx-gkids">{GROUP_TREE[l.id].map((g) => <Fragment key={g}>{entry(g, true)}</Fragment>)}</div></section>
          : <Fragment key={l.id}>{entry(l.id, false)}</Fragment>)}
      </DrawerBody>
    </OverlayDrawer>
  );
}
