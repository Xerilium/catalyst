/**
 * A long report of an agent lists Decisions, Open threads and Suggested tasks, which Reactor already shows in Needs decision and Suggested tasks.
 * This splits those sections from the rest, so the chat folds them into one line.
 * @req FR:reactor/chat/read.report
 */
export interface FoldedSection { title: string; count: number; text: string }

const HEAD = /^(?:#{1,6}\s*|\*\*)(Decisions?|Open threads?|Suggested tasks?)\b[^\n]*$/i;
const ANY_HEAD = /^(?:#{1,6}\s|\*\*[^*\n]+\*\*\s*:?\s*$)/;
const ITEM = /^(?:[-*]|\d+\.)\s+\S/;

/** The text without the folded sections, and the sections with their item counts. A section needs a list, and never comes before the first paragraph. */
export function foldReport(text: string): { kept: string; sections: FoldedSection[] } {
  const lines = text.split('\n');
  const kept: string[] = [];
  const sections: FoldedSection[] = [];
  let i = 0;
  let inCode = false;
  while (i < lines.length) {
    const line = lines[i]!;
    if (/^```/.test(line)) inCode = !inCode;
    const m = !inCode ? HEAD.exec(line.trim()) : null;
    if (m && kept.some((l) => l.trim() !== '' && !ANY_HEAD.test(l.trim()))) {
      let j = i + 1;
      while (j < lines.length && !ANY_HEAD.test(lines[j]!.trim())) j += 1;
      const body = lines.slice(i + 1, j);
      const count = body.filter((l) => ITEM.test(l)).length;
      if (count > 0) {
        const name = m[1]!.toLowerCase();
        sections.push({ title: name.startsWith('decision') ? 'Decisions' : name.startsWith('open') ? 'Open threads' : 'Suggested tasks', count, text: lines.slice(i, j).join('\n').trim() });
        i = j;
        continue;
      }
    }
    kept.push(line);
    i += 1;
  }
  return sections.length ? { kept: kept.join('\n').trim(), sections } : { kept: text, sections: [] };
}
