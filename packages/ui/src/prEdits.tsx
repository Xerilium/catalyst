/**
 * The edits of a PR that need a value: its Milestone submenu, the New milestone dialog, and the Blocks… dialog.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { BlockChoices, BlockWay, Milestone } from '@xerilium/catalyst-queue/schema';
import { Add16Regular, Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dismiss16Regular, Input, Menu, PortalMountNodeProvider, Prohibited16Regular, MenuDivider, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, Search16Regular, Spinner, Target16Regular } from './genesis';
import { errorText } from './errorText';
import { menuPlace } from './menuPlace';
import { Fail } from './notify';
import { S, t } from './strings';

/** What the owner picked in the submenu; `new` opens the dialog. */
export type MilestonePick = { number: number; title: string; dueOn?: string } | null | 'new';

/**
 * The open milestones of the repo, with the current one checked, then New milestone… and Remove milestone. They load when the submenu opens; no choice is suggested.
 * @req FR:reactor/board-page/act.milestone
 */
export function MilestoneMenu({ current, disabled, load, onPick, column }: { current?: string; disabled: boolean; load: () => Promise<Milestone[]>; onPick: (p: MilestonePick) => void; column: HTMLElement | null }) {
  const [state, setState] = useState<{ list?: Milestone[]; error?: string }>({});
  const asked = useRef(false);
  // One read for each open of the submenu: a pointer that moves into it asks to open again.
  const fetchList = () => { if (asked.current) return; asked.current = true; load().then((list) => setState({ list })).catch((e: unknown) => setState({ error: errorText(e) })); };
  const menu = (
    <Menu positioning={menuPlace(column, 'after', 'start')} onOpenChange={(_, d) => { if (d.open) fetchList(); else { asked.current = false; setState({}); } }}>
      <MenuTrigger disableButtonEnhancement>
        <MenuItem icon={<Target16Regular aria-hidden />} title={S.msHint} disabled={disabled}>{S.msName}</MenuItem>
      </MenuTrigger>
      <MenuPopover className="rx-menu">
        <MenuList checkedValues={{ milestone: current ? [current] : [] }}>
          {!state.list && !state.error && <MenuItem disabled icon={<Spinner size="extra-tiny" />}>{S.msLoading}</MenuItem>}
          {state.error && <MenuItem disabled icon={<Prohibited16Regular />} title={state.error}>{state.error}</MenuItem>}
          {state.list?.map((m) => <MenuItemRadio key={m.number} name="milestone" value={m.title} onClick={() => { if (m.title !== current) onPick(m); }}>{m.title}</MenuItemRadio>)}
          <MenuDivider />
          <MenuItem icon={<Add16Regular aria-hidden />} onClick={() => onPick('new')}>{S.msNew}</MenuItem>
          {current && <MenuItem icon={<Dismiss16Regular aria-hidden />} onClick={() => onPick(null)}>{S.msRemove}</MenuItem>}
        </MenuList>
      </MenuPopover>
    </Menu>
  );
  // The submenu stays inside the board column, as the menu around it does.
  return column ? <PortalMountNodeProvider value={column}>{menu}</PortalMountNodeProvider> : menu;
}

/** A title and an optional due date. @req FR:reactor/board-page/act.milestone.new */
export function NewMilestoneDialog({ title, onCreate, onCancel }: { /** The PR by its friendly name. */ title: string; onCreate: (m: { title: string; dueOn?: string }) => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [due, setDue] = useState('');
  const ok = !!name.trim();
  const submit = () => { if (ok) onCreate({ title: name.trim(), ...(due ? { dueOn: due } : {}) }); };
  return (
    <Dialog open modalType="alert" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface aria-label={t('msNewTitle', { ref: title })}>
        <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <DialogBody>
            <DialogTitle>{t('msNewTitle', { ref: title })}</DialogTitle>
            <DialogContent className="rx-form">
              <label>{S.msTitle}<Input value={name} onChange={(_, d) => setName(d.value)} /></label>
              <label>{S.msDue}<Input type="date" value={due} onChange={(_, d) => setDue(d.value)} /></label>
            </DialogContent>
            <DialogActions>
              <Button type="submit" appearance="primary" disabled={!ok}>{S.msCreate}</Button>
              <Button onClick={onCancel}>{S.approveCancel}</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

/**
 * The one picker of both directions, what this PR waits on and what waits on it: a search, the current ones checked, and all of the milestone or the repo. A locked choice says why.
 * @req FR:reactor/board-page/act.blocks
 * @req FR:reactor/board-page/act.blocks.all
 * @req FR:reactor/board-page/act.blocks.locked
 * @req FR:reactor/board-page/act.blocks.save
 */
export function BlocksDialog({ way, title, load, onSave, onCancel }: { way: BlockWay; title: string; load: () => Promise<BlockChoices>; onSave: (change: { add: number[]; remove: number[] }) => void; onCancel: () => void }) {
  const [data, setData] = useState<BlockChoices | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [on, setOn] = useState<Set<number>>(() => new Set());
  useEffect(() => { let live = true; load().then((d) => { if (live) { setData(d); setOn(new Set(d.choices.filter((c) => c.waits).map((c) => c.number))); } }).catch((e: unknown) => { if (live) setError(errorText(e)); }); return () => { live = false; }; /* The list loads once, when the dialog opens. */ }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.choices ?? []).filter((c) => !needle || `${c.number} ${c.title}`.toLowerCase().includes(needle));
  }, [data, q]);
  const add = data?.choices.filter((c) => !c.waits && on.has(c.number)).map((c) => c.number) ?? [];
  const remove = data?.choices.filter((c) => c.waits && !on.has(c.number)).map((c) => c.number) ?? [];
  const name = t(way === 'blockedBy' ? 'blockedByTitle' : 'blocksTitle', { ref: title });
  const all = (only: (c: BlockChoices['choices'][number]) => boolean) => setOn((s) => new Set([...s, ...(data?.choices.filter((c) => !c.locked && only(c)).map((c) => c.number) ?? [])]));
  return (
    <Dialog open modalType="alert" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface aria-label={name}>
        <DialogBody>
          <DialogTitle>{name}</DialogTitle>
          <DialogContent>
            <Input type="search" role="searchbox" contentBefore={<Search16Regular aria-hidden />} placeholder={S.blocksSearch} aria-label={S.blocksSearch} value={q} onChange={(_, d) => setQ(d.value)} />
            <div className="rx-people-all">
              {data?.milestone && <Button size="small" onClick={() => all((c) => !!c.inMilestone)}>{S.blocksMilestone}</Button>}
              <Button size="small" disabled={!data} onClick={() => all(() => true)}>{S.blocksRepo}</Button>
            </div>
            <ul className="rx-people" aria-label={t('blocksTitle', { ref: title })}>
              {!data && !error && <li className="rx-m">{S.blocksLoading}</li>}
              {error && <li><Fail id="rx-blocks-error" text={error} /></li>}
              {data && shown.length === 0 && <li className="rx-m">{S.blocksNone}</li>}
              {shown.map((c) => (
                <li key={c.number}>
                  <Checkbox label={`${c.number} ${c.title}`} checked={on.has(c.number)} disabled={!!c.locked} onChange={(_, d) => setOn((s) => { const next = new Set(s); if (d.checked) next.add(c.number); else next.delete(c.number); return next; })} />
                  {c.locked && <span className="rx-m">{S[`blocks_${c.locked}`]}</span>}
                </li>
              ))}
            </ul>
          </DialogContent>
          <DialogActions>
            <Button appearance="primary" disabled={!add.length && !remove.length} onClick={() => onSave({ add, remove })}>{S.blocksSave}</Button>
            <Button onClick={onCancel}>{S.approveCancel}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
