import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOTS = [join(__dirname, '../src/host'), join(__dirname, '../electron'), join(__dirname, '../../../packages/queue/src')];
const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : /\.ts$/.test(e.name) && !/\.d\.ts$/.test(e.name) ? [join(d, e.name)] : []));
const LIT = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g;

/** Every string literal of a source file with its line, with comment lines left out. */
function literals(file: string): { line: number; text: string }[] {
  const src = readFileSync(file, 'utf8');
  const lines = src.split('\n');
  const out: { line: number; text: string }[] = [];
  src.replace(LIT, (all, a, b, c, off: number) => {
    const line = src.slice(0, off).split('\n').length;
    if (/^\s*(\/\/|\*|\/\*)/.test(lines[line - 1]!)) return all;
    out.push({ line, text: (a ?? b ?? c ?? '') as string });
    return all;
  });
  return out;
}
const all = ROOTS.flatMap(files).flatMap((f) => literals(f).map((l) => ({ ...l, file: f.replace(/^.*\/(?=apps|packages)/, '') })));
const rel = (x: { file: string; line: number }) => `${x.file}:${x.line}`;

// Text of the app the owner reads: a sentence that starts with a capital and has a colon followed by a lowercase word.
const COLON = /^[A-Z][A-Za-z' ]*: [a-z][a-z]*(?=[ ,.;]|$)/;
// Code, commands, and values that follow a colon with no sentence: the allowlist.
const ALLOW = [/^Usage: /, /^(Voice|Review|Snooze|Run now|Approve|Take out of draft|Assign to me|Hand off|Assign back to me|Ask for a new review|Request changes|Pin|Autopilot|Sweep|Needs live test|Refresh|Assist|Release (blocker|priority|stretch)): /, /^Say what to do: /, /^Your answer: /];

describe('the copy of the host', () => {
  // @req NFR:reactor/chat/copy.colon
  it('capitalizes the first word after a colon in every owner-visible sentence', () => {
    const bad = all.filter((l) => COLON.test(l.text) && !ALLOW.some((a) => a.test(l.text)) && !/[/=`{}<>]|\.(ts|json)\b/.test(l.text.split(': ')[1]!.split(' ')[0]!)).map((l) => `${rel(l)} ${l.text.slice(0, 80)}`);
    expect(bad).toEqual([]);
  });
  // @req FR:reactor/actions/intent.context
  it('never says Working on it, and never puts an action id in a sentence', () => {
    const ids = /\b(run-now|hand-off|re-request-review|assign-back|assign-me|request-changes)\b/;
    const bad = all.filter((l) => /Working on it/.test(l.text) || (l.text.includes(' ') && ids.test(l.text) && !/[`$]|--|\bnode_modules\b|^\W|=>|\/api\//.test(l.text) && /^[A-Z]/.test(l.text) && !l.text.startsWith('Propose '))).map((l) => `${rel(l)} ${l.text.slice(0, 80)}`);
    expect(bad).toEqual([]);
  });
});
