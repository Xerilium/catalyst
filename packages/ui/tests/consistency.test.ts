/**
 * Self-enforcing consistency: the app reuses its shared components instead of making a new one for each place.
 * Each rule counts its violations per file against a ceiling. A new violation fails the test; fixing one lowers the ceiling.
 * @req FR:reactor/board-page/look.consistency
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '../src');
const files = (ext: RegExp) => readdirSync(SRC).filter((f) => ext.test(f) && f !== 'emojiData.ts');
const read = (f: string) => readFileSync(join(SRC, f), 'utf8');

interface Rule { name: string; use: string; ext: RegExp; skip?: string[]; count: (src: string) => number; ceiling: Record<string, number> }

const RULES: Rule[] = [
  { name: 'slider', use: 'RxSlider (src/RxSlider.tsx) for every slider', ext: /\.tsx$/, skip: ['RxSlider.tsx', 'genesis.tsx'], count: (s) => (s.match(/<Slider[\s>]/g) ?? []).length, ceiling: {} },
  { name: 'status glyph', use: 'StatusIcon (src/statusIcon.tsx) for warning, critical, info, and success marks, never a typed glyph', ext: /\.tsx$/, count: (s) => (s.match(/[▲⚠△▼⛔]/g) ?? []).length, ceiling: {} },
  { name: 'status icon import', use: 'StatusIcon (src/statusIcon.tsx), not Warning or ErrorCircle icons, for a status mark', ext: /\.tsx$/, skip: ['genesis.tsx', 'statusIcon.tsx'], count: (s) => (s.match(/<(Warning|ErrorCircle|Info)16(Regular|Filled)\b/g) ?? []).length, ceiling: { 'MonitoringView.tsx': 1, 'ChatPanel.tsx': 1, 'AccountCard.tsx': 1 } },
  { name: 'hex color', use: 'a --gen-color-* token, never a hex color', ext: /\.(tsx|css)$/, count: (s) => (s.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b(?![\w-])/g) ?? []).filter((m) => !/^#[0-9]+$/.test(m)).length, ceiling: { 'AccountCard.tsx': 1, 'notify.tsx': 1, 'about.css': 20, 'settings.css': 1 } },
  { name: 'own outside-press listener', use: 'Pop or useLightDismiss (src/pop.tsx) to close on an outside press', ext: /\.tsx$/, skip: ['pop.tsx', 'flyout.tsx'], count: (s) => (s.match(/document\.addEventListener\(\s*['"](mousedown|pointerdown)['"]/g) ?? []).length, ceiling: {} },
  { name: 'own menu or tooltip', use: 'the Genesis Menu, Popover, and Tooltip, not a role=menu, role=tooltip, or role=listbox of your own', ext: /\.tsx$/, skip: ['genesis.tsx'], count: (s) => (s.match(/role=["'](menu|tooltip|listbox)["']/g) ?? []).length, ceiling: { 'ChatPanel.tsx': 1 } },
  { name: 'description in a Settings row', use: 'InfoLabel (src/genesis.tsx) on the label of the row, not an inline gray description', ext: /\.tsx$/, skip: [], count: (s) => (s.match(/<p className="rx-hint/g) ?? []).length, ceiling: { 'SettingsPage.tsx': 4 } },
];

const rawCounts = (r: Rule) => files(r.ext).filter((f) => !(r.skip ?? []).includes(f)).map((f) => [f, r.count(read(f))] as const).filter(([, n]) => n > 0);

describe('consistency of the UI source', () => {
  for (const r of RULES) {
    it(`${r.name}: use ${r.use}`, () => {
      const over = rawCounts(r).filter(([f, n]) => n > (r.ceiling[f] ?? 0)).map(([f, n]) => `${f} has ${n} (allowed ${r.ceiling[f] ?? 0})`);
      expect(over, `Use ${r.use}.`).toEqual([]);
    });
  }
  it('every icon-only button has an aria-label', () => {
    const bad: string[] = [];
    for (const f of files(/\.tsx$/)) {
      for (const m of read(f).matchAll(/<Button\b[^>]*\bicon=\{[^>]*\/>/g)) if (!/aria-label|title=|>\s*\w/.test(m[0])) bad.push(`${f}: ${m[0].slice(0, 70)}`);
    }
    expect(bad, 'Give an icon-only Button an aria-label and a title. Use the shared rx-tbb button.').toEqual(bad.length ? bad : []);
  });
  it('the warning and critical colors come from the status tokens', () => {
    for (const f of files(/\.css$/)) {
      for (const line of read(f).split('\n')) {
        if (/\[data-tone=(warn|warning)\]/.test(line) && /color:/.test(line)) expect(line, `${f}: warning color must use --gen-color-status-warning-*`).toMatch(/--gen-color-status-warning-|--gen-color-text-/);
        if (/\[data-tone=(error|critical)\]/.test(line) && /(^|[^-])color:/.test(line)) expect(line, `${f}: critical color must use --gen-color-status-error-*`).toMatch(/--gen-color-status-error-/);
      }
    }
  });
});
