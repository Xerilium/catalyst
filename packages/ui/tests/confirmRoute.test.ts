import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Every source of the page, with its text. */
const sources = (dir = join(__dirname, '..', 'src')): [string, string][] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [[join(dir, e.name), readFileSync(join(dir, e.name), 'utf8')] as [string, string]] : []));

describe('a host answer that asks to confirm', () => {
  // @req FR:reactor/board-page/act.draft
  it('reaches the page through one path, the one that asks in the shared popover, so no surface shows it as a failed notice', () => {
    const calls = sources().flatMap(([file, text]) => text.split('\n').map((line, i) => ({ file, line, at: i })).filter((l) => /host\.setAction!?\(\w+, (?!null)/.test(l.line)));
    // The save call of an action sits in the page action: it repeats with only the confirms the owner accepted, each asked in the shared popover.
    const act = calls.filter((c) => /confirm: accepted/.test(c.line));
    expect(act).toHaveLength(1);
    const text = readFileSync(act[0]!.file, 'utf8');
    expect(text).toMatch(/const need = \(e as \{ confirm\?: string \}\)\.confirm;[\s\S]{0,300}askConfirm\(ask\)[\s\S]{0,200}accepted\.push\(need\)/);
    // A confirm is never a blanket true: it names what the owner accepted, so the cost note of a Loop does not skip a draft review.
    expect(text).not.toMatch(/confirm: true/);
    // Every other save of an action is an undo, which never meets a confirm: it removes or flips what the owner just did.
    for (const c of calls.filter((x) => !/confirm: accepted/.test(x.line))) expect(c.line).toMatch(/undo|op: |null|replaces|\{ kind: drop|setAction!\(key, \{ kind, op/);
  });
  // @req FR:reactor/board-page/act.draft
  it('has every surface that runs an action (the top bar, the strip, Focus, the row and its menu) call the page action, which holds the confirm', () => {
    const all = sources();
    // No surface other than the page saves an action itself; the queue only cancels one with null.
    expect(all.filter(([f, text]) => !/(QueuePage|host)\.tsx?$/.test(f) && /setAction\??\.?\(\s*[\w.]+,\s*(?!\s*null)/.test(text.replace(/\/\*[\s\S]*?\*\//g, '')) && !/host\.ts$/.test(f)).map(([f]) => f)).toEqual([]);
    // The pane toolbar and its menu run the page action.
    const page = all.find(([f]) => /QueuePage\.tsx$/.test(f))![1];
    expect(page).toMatch(/onAct: \(r, k\) => void act\(r, k as ActionKind\)/);
  });
});
