/**
 * Suggestions that GitHub facts alone give: milestones to clean up. Pure, with no AI.
 * A suggestion only points at GitHub. `facts` is what a dismissal remembers.
 * @req FR:reactor/followups/facts.rules
 */
export interface MilestoneFacts { number: number; title: string; dueOn?: string; openPrs: number }

export interface Suggestion {
  id: string;
  type: 'overdue' | 'order' | 'undated';
  repo: string;
  url: string;
  facts: string;
  milestone?: string;
  /** `yyyy-mm-dd`. */
  dueOn?: string;
  other?: string;
  otherDueOn?: string;
}

/** A version has a `v` or a dot, so `Sprint 9` is none. The text before it names the line of versions. */
const VERSION = /(?<![\w.])(?:v(\d+(?:\.\d+)*)|(\d+(?:\.\d+)+))(?![\w.])/i;
function versionOf(title: string): { line: string; parts: number[] } | undefined {
  const m = VERSION.exec(title);
  return m ? { line: title.slice(0, m.index).trim().toLowerCase(), parts: (m[1] ?? m[2]!).split('.').map(Number) } : undefined;
}
const compare = (a: number[], b: number[]): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0);
  return 0;
};

/**
 * The suggestions of the open milestones of one repo. `today` is `yyyy-mm-dd`.
 * @req FR:reactor/followups/facts.milestone.overdue
 * @req FR:reactor/followups/facts.milestone.order
 * @req FR:reactor/followups/facts.milestone.undated
 */
export function milestoneSuggestions(repo: string, list: readonly MilestoneFacts[], today: string): Suggestion[] {
  const out: Suggestion[] = [];
  const at = (m: MilestoneFacts, type: 'overdue' | 'order' | 'undated', more: Partial<Suggestion>, facts: (string | undefined)[]): Suggestion => ({
    id: `milestone-${type}:${repo.toLowerCase()}:${m.number}`, type, repo, url: `https://github.com/${repo}/milestone/${m.number}`, milestone: m.title, ...more, facts: facts.join('|'),
  });
  const day = (m: MilestoneFacts) => m.dueOn?.slice(0, 10);
  for (const m of list) {
    const due = day(m);
    if (!m.openPrs) continue;
    if (!due) out.push(at(m, 'undated', {}, [m.title]));
    else if (due < today) out.push(at(m, 'overdue', { dueOn: due }, [m.title, due]));
  }
  const dated = list.flatMap((m) => { const v = versionOf(m.title); return v && m.dueOn ? [{ m, v, due: day(m)! }] : []; });
  for (const high of dated) {
    const late = dated.filter((low) => low.v.line === high.v.line && compare(low.v.parts, high.v.parts) < 0 && low.due > high.due).sort((a, b) => b.due.localeCompare(a.due))[0];
    if (late) out.push(at(high.m, 'order', { dueOn: high.due, other: late.m.title, otherDueOn: late.due }, [high.m.title, high.due, late.m.title, late.due]));
  }
  return out;
}
