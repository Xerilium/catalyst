/**
 * The no-match state.
 */
import { Button, Dismiss16Regular } from './genesis';
import { LATEST, NONE, repoName, type Sel } from './board';
import { S, t } from './strings';
import type { Suggestion } from './suggest';

/**
 * The block shown when the filters hide every row: one removable chip for each active filter, and a button that drops them all.
 * @req FR:reactor/board-page/open.none
 * @req FR:reactor/board-page/open.none.chips
 * @req FR:reactor/board-page/open.none.clear
 * @req FR:reactor/board-page/open.none.stay
 */
export function NoMatch({ note = S.noMatch, sel, needsMe, onNeedsMe, onRepos, onMilestones, onSearch, onClear, suggestions = [], onPick }: { suggestions?: Suggestion[]; onPick?: (s: Suggestion) => void; note?: string; sel: Sel; needsMe: boolean; onNeedsMe: (on: boolean) => void; onRepos: (r: string[]) => void; onMilestones: (m: string[]) => void; onSearch: (s: string) => void; onClear: () => void }) {
  const chips: { key: string; label: string; drop: () => void }[] = [
    ...(needsMe ? [{ key: 'needs', label: S.needsMe, drop: () => onNeedsMe(false) }] : []),
    ...sel.repos.map((r) => ({ key: `r:${r}`, label: repoName(r), drop: () => onRepos(sel.repos.filter((x) => x !== r)) })),
    ...sel.milestones.map((m) => ({ key: `m:${m}`, label: m === LATEST ? S.latest : m === NONE ? S.noMilestone : m, drop: () => onMilestones(sel.milestones.filter((x) => x !== m)) })),
    ...(sel.search.trim() ? [{ key: 's', label: `“${sel.search.trim()}”`, drop: () => onSearch('') }] : []),
  ];
  return (
    <section className="rx-none" aria-label={S.activeFilters}>
      <p className="rx-note">{note}</p>
      {/* The ways to PRs come before the ways to drop a filter. @req FR:reactor/board-page/open.none.suggest */}
      {suggestions.length > 0 && <div className="rx-nc" role="group" aria-label={S.showInstead}><span className="rx-m">{S.showInstead}</span>{suggestions.map((x) => <Button key={x.key} size="small" appearance="secondary" onClick={() => onPick?.(x)}>{t('suggestion', { name: x.label, n: x.count })}</Button>)}</div>}
      <div className="rx-nc">
        {chips.map((c) => <Button key={c.key} size="small" shape="circular" className="rx-chip" aria-label={t('removeFilter', { name: c.label })} icon={<Dismiss16Regular />} iconPosition="after" onClick={c.drop}>{c.label}</Button>)}
        <Button size="small" appearance="primary" onClick={onClear}>{S.clearFilters}</Button>
      </div>
    </section>
  );
}
