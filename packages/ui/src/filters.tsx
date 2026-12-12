/**
 * The filter bar: search, repo chips in containers, and milestone chips with a menu.
 */
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { Button, Input, Menu, MenuItemCheckbox, MenuList, MenuPopover, MenuTrigger, ToggleButton } from './genesis';
import { LATEST, latestCount, latestTip, milestoneChips, milestoneMenu, repoChips, type MilestoneChip, type Sel } from './board';
import { S } from './strings';

/**
 * Search box, repo chips by project, and the milestone row.
 * @req FR:reactor/board-page/filter.search
 * @req FR:reactor/board-page/filter.repo
 * @req FR:reactor/board-page/filter.repo.group
 * @req FR:reactor/board-page/filter.repo.tip
 * @req FR:reactor/board-page/filter.milestone
 * @req FR:reactor/board-page/filter.milestone.menu
 * @req FR:reactor/board-page/filter.milestone.menu.item
 * @req FR:reactor/board-page/filter.milestone.name
 * @req FR:reactor/board-page/filter.milestone.latest.tip
 * @req FR:reactor/board-page/filter.repo.order
 * @req FR:reactor/board-page/filter.repo.emoji
 * @req FR:reactor/board-page/filter.counts.zero
 */
export function FilterBar({ rows, sel, projects, onSearch, onRepos, onMilestones }: { rows: QueueRow[]; sel: Sel; projects?: string[]; onSearch: (s: string) => void; onRepos: (r: string[]) => void; onMilestones: (m: string[]) => void }) {
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const ms = milestoneChips(rows, sel);
  const emojis = (m: MilestoneChip) => m.repos.map((r) => r.emoji).join('');
  const chipLabel = (m: MilestoneChip) => (m.name ? `${emojis(m)} ${m.name} ${m.count}` : `${S.noMilestone} ${m.count}`);
  const tip = (m: MilestoneChip) => (m.name ? `${m.repos.map((r) => r.repo).join(', ')}${m.dueOn ? ` · due ${m.dueOn.slice(0, 10)}` : ''}` : S.noMilestoneTip);
  const menuLabel = (m: MilestoneChip) => (m.name ? `${m.repos.map((r) => `${r.emoji} ${r.repo.split('/')[1] ?? r.repo}`).join(', ')} · ${m.name}` : S.noMilestone);
  return (
    <div className="rx-top">
      <div className="rx-bar"><Input type="search" className="rx-search" aria-label={S.searchLabel} placeholder={S.search} value={sel.search} onChange={(_, d) => onSearch(d.value)} /></div>
      <div className="rx-bar">
        {repoChips(rows, sel, projects).map((c) => (
          <span key={c.name} role="group" aria-label={c.name} className="rx-grp">
            <span className="rx-lbl">{c.name}</span>
            {c.chips.map((x) => (
              <ToggleButton key={x.repo} size="small" shape="circular" className="rx-chip" checked={sel.repos.includes(x.repo)} data-zero={x.count === 0 || undefined} title={x.repo} onClick={() => onRepos(toggle(sel.repos, x.repo))}>{x.emoji} {x.count}</ToggleButton>
            ))}
          </span>
        ))}
        <span role="group" aria-label={S.milestones} className="rx-grp">
          <span className="rx-lbl" title={S.milestones}>📍</span>
          <ToggleButton size="small" shape="circular" className="rx-chip" checked={sel.milestones.includes(LATEST)} title={[S.latestTip, ...latestTip(rows)].join('\n')} data-zero={latestCount(rows, sel) === 0 || undefined} onClick={() => onMilestones(toggle(sel.milestones, LATEST))}>⭐ {S.latest} {latestCount(rows, sel)}</ToggleButton>
          {ms.filter((m) => sel.milestones.includes(m.key)).map((m) => (
            <ToggleButton key={m.key} size="small" shape="circular" className="rx-chip" checked title={tip(m)} onClick={() => onMilestones(toggle(sel.milestones, m.key))}>{chipLabel(m)}</ToggleButton>
          ))}
          <Menu persistOnItemClick checkedValues={{ ms: sel.milestones.filter((k) => k !== LATEST) }} onCheckedValueChange={(_, d) => onMilestones([...sel.milestones.filter((k) => k === LATEST), ...d.checkedItems])}>
            <MenuTrigger disableButtonEnhancement><Button size="small" shape="circular" className="rx-chip" aria-label={S.milestoneMenu} title={S.milestoneMenu}>⋯</Button></MenuTrigger>
            <MenuPopover>
              <MenuList>
                {milestoneMenu(ms).map((m) => <MenuItemCheckbox key={m.key} name="ms" value={m.key} title={tip(m)}><span className="rx-mi"><span>{menuLabel(m)}</span><span className="rx-mc">{m.count}</span></span></MenuItemCheckbox>)}
              </MenuList>
            </MenuPopover>
          </Menu>
        </span>
      </div>
    </div>
  );
}
