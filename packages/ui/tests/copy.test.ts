import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** The words of the page. Each rule here is one rule of the copy standard that a machine can check. */
const lines = readFileSync('src/strings.ts', 'utf8').split('\n');
const values: { key: string; text: string }[] = [];
for (const l of lines) {
  const m = l.match(/^\s+([A-Za-z0-9_]+):\s*(['`"])(.*)\2,?\s*(\/\/.*)?$/);
  if (m) values.push({ key: m[1]!, text: m[3]! });
}
const bad = (test: (v: string, k: string) => boolean) => values.filter((e) => test(e.text, e.key)).map((e) => e.key);

// @req FR:reactor/board-page/look.copy
describe('the copy rules', () => {
  it('reads the strings', () => { expect(values.length).toBeGreaterThan(1500); });
  it('uses one ellipsis character, never three dots', () => { expect(bad((v) => v.includes('...'))).toEqual([]); });
  it('uses the en dash with spaces for a break, never a hyphen or an em dash', () => { expect(bad((v) => / - /.test(v) || v.includes('\u2014'))).toEqual([]); });
  it('says PR, never pull request', () => { expect(bad((v) => /pull request/i.test(v))).toEqual([]); });
  it('writes Autopilot with a capital', () => { expect(bad((v) => /autopilot/.test(v) && !/Autopilot/.test(v))).toEqual([]); });
  // The first word after a colon takes a capital, in every message of the page. The allowlist holds code, paths, URLs, and times.
  it('capitalizes the first word after a colon', () => {
    const code = /(?:https?|file|mailto|localhost|owner\/repo|gh pr view)$/i;
    const hits = values.filter((e) => [...e.text.matchAll(/(\S*): ([a-z])/g)].some((m) => !code.test(m[1] ?? '') && !/^[\d.]+$/.test(m[1] ?? ''))).map((e) => e.key);
    expect(hits).toEqual([]);
  });
  it('capitalizes the first word after a colon in the other text of the page: seed data, labels, and templates', () => {
    const hits: string[] = [];
    for (const f of readdirSync('src').filter((x) => /\.tsx?$/.test(x) && x !== 'strings.ts' && x !== 'emojiData.ts')) {
      readFileSync(`src/${f}`, 'utf8').split('\n').forEach((l, i) => {
        if (/^\s*(\/\/|\*|\/\*)|=>|import /.test(l)) return;
        if (/['"`>][A-Z][A-Za-z #{}]+: [a-z][a-z ]+[^'"`<]*['"`<]/.test(l)) hits.push(`${f}:${i + 1}`);
      });
    }
    expect(hits).toEqual([]);
  });
  it('has no doubled space', () => { expect(bad((v) => /\S {2,}\S/.test(v))).toEqual([]); });
  it('tells the owner to select, never to click, tap, or press a control', () => {
    const allowed = new Set(['capNavTip', 'sWebInfo', 'sSessionsWarn']);
    expect(bad((v, k) => !allowed.has(k) && /\b(click|tap)\b/i.test(v))).toEqual([]);
  });
  it('has no exclamation mark, no please, and no sorry', () => {
    const allowed = new Set(['restateComment']);
    expect(bad((v, k) => !allowed.has(k) && (/!/.test(v) || /\b(please|sorry|oops|unfortunately)\b/i.test(v)))).toEqual([]);
  });
  it('has no placeholder text', () => { expect(bad((v) => /lorem|\btbd\b|\btodo\b|xxx/i.test(v))).toEqual([]); });
  it('writes the placeholder of a box in one form', () => {
    expect(values.find((e) => e.key === 'chatPhDefault')?.text).toBe('Message {{name}}. Type / for commands.');
  });
});

// @req FR:reactor/board-page/look.controls.info
describe('the info balloon', () => {
  it('has one pattern: the info icon is drawn only by the shared InfoLabel and the status icon', () => {
    const files = ['AccountCard.tsx', 'genesis.tsx', 'notify.tsx', 'statusIcon.tsx'];
    const src = (f: string) => readFileSync(`src/${f}`, 'utf8');
    const { readdirSync } = require('node:fs') as typeof import('node:fs');
    const all = [...readdirSync('src').filter((f) => f.endsWith('.tsx')), ...readdirSync('src/focus').filter((f) => f.endsWith('.tsx')).map((f) => `focus/${f}`)];
    const users = all.filter((f) => /\bInfo16Regular\b|\bInfo20Regular\b/.test(src(f)));
    expect(users.filter((f) => !files.includes(f))).toEqual([]);
  });
});

// @req FR:reactor/board-page/look.copy
describe("the help of a setting", () => {
  it("is one or two short sentences, with no jargon", () => {
    const help = values.filter((e) => /^s[A-Za-z0-9_]*(Info|Hint)$/.test(e.key));
    expect(help.length, "help strings found").toBeGreaterThan(20);
    const long = help.filter((e) => e.text.length > 150 || e.text.split(/(?<=[.!?])\s+/).length > 2).map((e) => e.key);
    expect(long).toEqual([]);
    expect(help.filter((e) => /\bheuristic|\bSDK\b|\bdaemon|\bpayload|\bidempot|\bregex|\bstdout|\bcgroup/i.test(e.text)).map((e) => e.key)).toEqual([]);
  });
});

// @req FR:reactor/board-page/look.copy
describe("the empty and missing words", () => {
  it("has no raw No data, N/A, null, undefined, or NaN in a string", () => {
    expect(bad((v) => /\\bno data\\b|\\bn\/a\\b|\\bnull\\b|\\bundefined\\b|\\bNaN\\b/i.test(v))).toEqual([]);
  });
});

// @req FR:reactor/board-page/look.copy
describe("the strings in use", () => {
  it("has no string that no code reads: a key shows in the source outside strings.ts, or as the stem of a built key", () => {
    const own = readdirSync("src", { withFileTypes: true });
    const src = [...own.filter((e) => e.isFile() && /\.tsx?$/.test(e.name) && e.name !== "strings.ts").map((e) => readFileSync(`src/${e.name}`, "utf8")), ...readdirSync("src/focus").filter((f) => /\.tsx?$/.test(f)).map((f) => readFileSync(`src/focus/${f}`, "utf8"))].join("\n");
    const own2 = readFileSync("src/strings.ts", "utf8");
    const words = new Set(src.match(/[A-Za-z0-9_]+/g));
    const stems = [...(src + own2).matchAll(/[A-Za-z0-9]+_(?=\$\{|['"`]\s*\+)/g)].map((m) => m[0]);
    const stems2 = [...(src + own2).matchAll(/['"`]([A-Za-z0-9]+_?)\$\{/g)].map((m) => m[1]!);
    const all = [...stems, ...stems2];
    const unused = values.map((e) => e.key).filter((k) => !words.has(k) && !all.some((s) => k.startsWith(s)) && (own2.match(new RegExp(`\\b${k}\\b`, "g")) ?? []).length < 2);
    expect(unused).toEqual([]);
  });
});
