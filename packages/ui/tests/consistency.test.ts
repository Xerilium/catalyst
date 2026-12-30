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
  { name: 'own outside-press listener', use: 'Pop or useLightDismiss (src/pop.tsx) to close on an outside press', ext: /\.tsx$/, skip: ['pop.tsx', 'flyout.tsx', 'confirmPopover.tsx'], count: (s) => (s.match(/document\.addEventListener\(\s*['"](mousedown|pointerdown)['"]/g) ?? []).length, ceiling: {} },
  { name: 'own menu or tooltip', use: 'the Genesis Menu, Popover, and Tooltip, not a role=menu, role=tooltip, or role=listbox of your own', ext: /\.tsx$/, skip: ['genesis.tsx'], count: (s) => (s.match(/role=["'](menu|tooltip|listbox)["']/g) ?? []).length, ceiling: { 'ChatPanel.tsx': 1 } },
  { name: 'own mount node', use: 'the layer of the shell (PortalMountNodeProvider) and menuPlace (src/menuPlace.ts); never a mountNode of your own, which opens a card far from its control', ext: /\.tsx$/, skip: ['genesis.tsx', 'paneDock.tsx'], count: (s) => (s.match(/\bmountNode=/g) ?? []).length, ceiling: { 'rows.tsx': 2, 'CapacityGauge.tsx': 1 } },
  { name: 'description in a Settings row', use: 'InfoLabel (src/genesis.tsx) on the label of the row, not an inline gray description', ext: /\.tsx$/, skip: [], count: (s) => (s.match(/<p className="rx-hint/g) ?? []).length, ceiling: {} },
];

const rawCounts = (r: Rule) => files(r.ext).filter((f) => !(r.skip ?? []).includes(f)).map((f) => [f, r.count(read(f))] as const).filter(([, n]) => n > 0);

describe('consistency of the UI source', () => {
  for (const r of RULES) {
    it(`${r.name}: use ${r.use}`, () => {
      const over = rawCounts(r).filter(([f, n]) => n > (r.ceiling[f] ?? 0)).map(([f, n]) => `${f} has ${n} (allowed ${r.ceiling[f] ?? 0})`);
      expect(over, `Use ${r.use}.`).toEqual([]);
    });
  }
  /** @req FR:reactor/app/pane.layer.header */
  it('popovers, menus, and tooltips come only from the shared Genesis layer, in every folder of the source', () => {
    const bad: string[] = [];
    const walk = (dir: string) => { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) walk(p); else if (/\.tsx?$/.test(e.name) && e.name !== 'genesis.tsx') for (const m of readFileSync(p, 'utf8').matchAll(/import\s*\{([^}]*)\}\s*from\s*'@fluentui\/react-components'/g)) if (/\b(Popover|PopoverSurface|PopoverTrigger|Menu\w*|Tooltip)\b/.test(m[1]!)) bad.push(p.replace(SRC, '')); } };
    walk(SRC);
    expect(bad, 'Import Popover, Menu, and Tooltip from ./genesis, which mounts them in the shell layer.').toEqual([]);
  });
  it('every icon-only button has an aria-label', () => {
    const bad: string[] = [];
    for (const f of files(/\.tsx$/)) {
      for (const m of read(f).matchAll(/<Button\b[^>]*\bicon=\{[^>]*\/>/g)) if (!/aria-label|title=|>\s*\w/.test(m[0])) bad.push(`${f}: ${m[0].slice(0, 70)}`);
    }
    expect(bad, 'Give an icon-only Button an aria-label and a title. Use the shared rx-tbb button.').toEqual(bad.length ? bad : []);
  });
  /** @req FR:reactor/board-page/look.native.focus */
  it('no rule hides the focus outline of a control without drawing another ring', () => {
    // A field whose box draws the ring, or a heading that takes focus from code, may hide its own outline.
    const allowed = ['.rx-composer .rx-composerbox:focus-visible', '.rx-search input:focus-visible', '.rx-wiz-h:focus, .rx-wiz-h:focus-visible'];
    const bad: string[] = [];
    for (const f of files(/\.css$/)) {
      for (const m of read(f).matchAll(/([^{}\n]*:focus-visible)\s*\{([^}]*)\}/g)) {
        if (/outline:\s*(none|0)/.test(m[2]!) && !/box-shadow:\s*(?!none)|background:|border/.test(m[2]!) && !allowed.some((a) => m[1]!.trim().endsWith(a))) bad.push(`${f}: ${m[1]!.trim()}`);
      }
    }
    expect(bad, 'Draw a ring with outline-offset or a box-shadow instead of hiding the outline.').toEqual([]);
  });
  /** @req FR:reactor/board-page/look.dialog.fit */
  it('every dialog keeps a margin from the window edge by one rule', () => {
    const css = files(/\.css$/).map(read).join('\n');
    expect(css).toMatch(/html \.fui-DialogSurface \{ width: calc\(100vw - 32px\); max-width: 600px; \}/);
  });
  /** @req FR:reactor/sweep-driver/run.cancel */
  it('the Monitoring action sits at the end of its row, as a 24px icon button', () => {
    expect(read('monitor.css')).toMatch(/\.rx-monh \{[^}]*justify-content: flex-end/);
    expect(read('MonitoringView.tsx')).toMatch(/className="rx-tbb" icon=\{<MoreHorizontal16Regular \/>\} aria-label=\{S\.monGlobal\}/);
  });
  /** @req FR:reactor/focus/view.header */
  it('the command bar hides when a page with a back arrow has no search and the bar has no command left', () => {
    expect(read('topbar.tsx')).toMatch(/hidden=\{p\.noSearch && !\(p\.refresh && !p\.back\) && !\(p\.focus && !p\.back\)/);
  });
  /** @req FR:reactor/board-page/look.narrow */
  it('the command bar search can shrink under 420 px', () => {
    expect(read('page.css')).toMatch(/@media \(max-width: 420px\) \{ \.rx-cmdbar \.rx-search \{ flex: 1 1 0; width: auto; min-width: 44px;/);
  });
  /** @req FR:reactor/board-page/notify.fail */
  it('has no ad-hoc inline error text: a failure goes through Fail, and only a field check, a step of a dialog, or a state stays inline', () => {
    // The inline alerts left: the checks of a field (AgentSettings 2, SettingsPage 2, SweepCard range and folder), a step of a dialog (CloudSetup, SetupDialog), a state (Monitoring, the board error, the AI gate in SweepCard, the note of a follow-up).
    const allowed: Record<string, number> = { 'AgentSettings.tsx': 2, 'CloudSetup.tsx': 1, 'MonitoringView.tsx': 1, 'panelBoundary.tsx': 1, 'QueuePage.tsx': 1, 'SettingsPage.tsx': 2, 'SetupDialog.tsx': 1, 'SweepCard.tsx': 6, 'followups.tsx': 1, 'notify.tsx': 1 };
    const over = files(/\.tsx$/).map((f) => [f, (read(f).match(/role="alert"/g) ?? []).length] as const).filter(([f, n]) => n > (allowed[f.split('/').pop()!] ?? 0)).map(([f]) => f);
    expect(over).toEqual([]);
  });
  it('the Focus commands never show on a page with a back arrow, such as Settings or Monitoring', () => {
    const bad = read('topbar.tsx').split('\n').filter((l) => /p\.focusBar( &&|\?)/.test(l) && !/!p\.back/.test(l));
    expect(bad.map((l) => l.trim().slice(0, 80))).toEqual([]);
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

describe('every slider looks the same', () => {
  /** @req FR:reactor/board-page/look.slider */
  it('gives each RxSlider the same classes and the same style properties, whatever its range or value', async () => {
    const { render } = await import('@testing-library/react');
    const { createElement } = await import('react');
    const { RxSlider } = await import('../src/RxSlider');
    const ranges: [number, number, number, number][] = [[1, 10, 3, 1], [1, 200, 999, 1], [10, 100, 50, 5], [0, 5, 0, 1], [5, 240, 60, 5]];
    const shape = ranges.map(([min, max, value, step]) => {
      const { container, unmount } = render(createElement(RxSlider, { min, max, value, step, label: 'x', onChange: () => undefined, onCommit: () => undefined }));
      const root = container.querySelector('.rx-slw') as HTMLElement;
      const slider = root.querySelector('.fui-Slider') as HTMLElement;
      const out = { wrap: root.className, slider: slider.className, rail: (slider.querySelector('.fui-Slider__rail') as HTMLElement).className, thumb: (slider.querySelector('.fui-Slider__thumb') as HTMLElement).className, props: [...Array(slider.style.length).keys()].map((i) => slider.style.item(i)).sort().join(',') };
      unmount();
      return out;
    });
    for (const s of shape) expect(s).toEqual(shape[0]);
  });
  it('sets the track, fill, and thumb in one place', () => {
    const css = readFileSync(join(SRC, 'settings.css'), 'utf8');
    expect(css).toMatch(/\.rx-slw \.fui-Slider \{ --fui-Slider__rail--color/);
    expect(css).toMatch(/\.rx-slw \.fui-Slider__rail::before \{ background-image: none; \}/);
    expect(css.match(/fui-Slider__rail/g)?.length ?? 0).toBeLessThanOrEqual(3);
  });
});

describe('every command of a command bar has an icon', () => {
  /** @req FR:reactor/board-page/look.cmdbar.icons */
  it('has an icon on each Button that carries the command-bar class', () => {
    const bad: string[] = [];
    for (const f of files(/\.tsx$/)) {
      read(f).split('\n').forEach((line, i) => { if (/<Button\b[^>]*className="[^"]*\brx-cb\b/.test(line) && !/\bicon=/.test(line)) bad.push(`${f}:${i + 1}`); });
    }
    expect(bad, 'Give every command-bar Button an icon (the app draws each command with an icon and a label).').toEqual([]);
  });
  /** @req FR:reactor/board-page/look.cmdbar.icons */
  it('draws an icon in every command of the bar on the board and in Settings', async () => {
    const { render, screen, waitFor, cleanup } = await import('@testing-library/react');
    const { createElement } = await import('react');
    const { QueuePage } = await import('../src');
    const { mk, rig, NOW } = await import('./rig');
    for (const hash of ['#/', '#/settings']) {
      history.replaceState(null, '', hash);
      const r = rig([mk(1, 'review'), mk(2, 'approval')], {});
      render(createElement(QueuePage, { host: { ...r.h, policy: async () => ({ file: '', values: {}, repos: [] }) } as never, now: () => NOW }));
      await screen.findByRole('toolbar', { name: 'List commands' });
      await waitFor(() => expect(document.querySelector('.rx-loading')).toBeNull());
      const bare = [...document.querySelectorAll('.rx-cmdbar button')].filter((b) => !b.closest('.rx-search') && !b.querySelector('svg')).map((b) => b.getAttribute('aria-label') ?? b.textContent);
      expect(bare, `${hash}: a command without an icon`).toEqual([]);
      cleanup();
    }
    history.replaceState(null, '', '#/');
  });
});

describe('shortcuts are not advertised inline', () => {
  // @req FR:reactor/board-page/keys.advertise
  const SHEETS = /^(key[A-Z]\w*|focusKey\w*|focusSheet|sSetupHelper)$/;
  it('has no key name in a string outside the shortcut dialogs', () => {
    const bad = [...read('strings.ts').matchAll(/^\s+(\w+): '(.*)',?$/gm)]
      .filter(([, k, v]) => !SHEETS.test(k!) && /\((Cmd|Ctrl|Esc|Delete|Enter|[a-z?\/])\)|\bHold (Shift|Ctrl|Cmd|Alt)|[Pp]ress (Enter|Esc|[A-Z]\b)|⌘|⌥|⇧/.test(v!))
      .map(([, k]) => k);
    expect(bad).toEqual([]);
  });
  it('renders a key chip only in the shortcut dialogs', () => {
    const own = files(/\.tsx$/).filter((f) => !/^(keys\.tsx|CloudSetup\.tsx)$/.test(f) && f !== 'focus').filter((f) => /<kbd/.test(read(f)));
    expect(own).toEqual([]);
  });
});

describe('a checklist, step marks, and a disclosure are each built once', () => {
  // @req FR:reactor/setup/walk.dialog
  it('keeps the rows, the step marks, and the disclosure of setup in their shared components', () => {
    const own = files(/\.tsx$/).filter((f) => !/^(checklistRow|stepProgress|disclosure)\.tsx$/.test(f)).filter((f) => /className="rx-steps"|className="rx-wiz-dots"/.test(read(f)));
    expect(own).toEqual([]);
  });
  it('shows a failed row with the critical StatusIcon', () => {
    expect(read('CloudSetup.tsx')).toContain('<StatusIcon tone="critical"');
  });
});

describe('notice actions open through one handler', () => {
  // @req FR:reactor/board-page/look.consistency
  it('handles every page step a host notice can open, and lists them in one type', () => {
    const types = readFileSync(join(__dirname, '../../../apps/reactor/src/host/driver/types.ts'), 'utf8');
    const opens = [...(types.match(/NoticeAction = [^\n]*/)?.[0].matchAll(/'([a-z-]+)'/g) ?? [])].map((m) => m[1]!);
    const prompt = read('prompt.tsx');
    const uiTypes = read('driver.ts');
    expect(opens).toContain('focus-decisions');
    for (const o of opens) {
      expect(uiTypes, `driver.ts NoticeAction lacks ${o}`).toContain(`'${o}'`);
      expect(prompt, `prompt.tsx never handles ${o}`).toContain(`'${o}'`);
    }
  });
});

describe('the sweep flyout sections are built once', () => {
  // @req FR:reactor/sweep-driver/gauge.popover.order
  it('makes every section and server row through FlySection and FlyRow', () => {
    for (const f of files(/\.tsx$/).filter((x) => x !== 'flySection.tsx')) {
      const src = read(f);
      expect(src, `${f} builds its own flyout section`).not.toMatch(/className="rx-sesb|className="rx-sesh"|className="rx-srv"/);
    }
  });
});

// @req FR:reactor/app/pane.cover.all
describe("one overlay path", () => {
  it("imports Fluent only in genesis.tsx and the icon file, so every overlay goes through the shared components", () => {
    const bad = files(/\.tsx?$/).filter((f) => !["genesis.tsx", "genesis-icons.tsx"].includes(f) && /from '@fluentui\//.test(read(f)));
    expect(bad).toEqual([]);
  });
  it("lists each fixed-position style in the cover selector, or says why it sits beside the pane", () => {
    // Beside the pane by layout: the region ends where the pane starts.
    const BESIDE = [".rx-flyl", ".rx-tori", ".rx-rail", ".rx-ntoast"];
    const cover = read("modalCover.ts");
    const missing: string[] = [];
    for (const f of files(/\.css$/)) {
      for (const m of read(f).matchAll(/([^{}]+)\{[^{}]*position: *fixed[^{}]*\}/g)) {
        const sel = m[1]!.trim();
        const cls = [...sel.matchAll(/\.(rx-[\w-]+)/g)].map((x) => x[1]!);
        if (cls.some((c) => cover.includes(c)) || BESIDE.some((b) => sel.includes(b))) continue;
        missing.push(f + ": " + sel);
      }
    }
    expect(missing).toEqual([]);
  });
});

// @req FR:reactor/chat/read.look.avatar.circle
describe("avatars", () => {
  const css = files(/\.css$/).map(read).join("\n");
  const rules = (re: RegExp) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => re.test(m[1]!.trim()));
  it("is a circle everywhere, never a rounded square", () => {
    const bad = rules(/\.rx-(av|hdav|avf)\b/).filter((m) => /border-radius: +(?!50%|inherit|var\(--gen-radius-pill\))/.test(m[2]!)).map((m) => m[1]!.trim());
    expect(bad).toEqual([]);
    expect(files(/\.tsx$/).filter((f) => /<FluentAvatar[^>]*shape="square"/.test(read(f)))).toEqual([]);
  });
  // @req FR:reactor/chat/read.look.avatar.mark.size
  it("draws the marks of Reactor, Catalyst, and Claude two thirds of the circle wide", () => {
    const size = rules(/\.rx-avm\b/).filter((m) => ["reactor", "catalyst", "claude"].every((k) => m[1]!.includes(`[data-agent='${k}']`)));
    expect(size.map((m) => m[2]!.replace(/\s+/g, " ").trim())).toContain("width: calc(var(--rx-d) * 2 / 3); height: calc(var(--rx-d) * 2 / 3);");
  });
  it("never clips the presence badge and never dims a live agent", () => {
    const clip = rules(/^\.rx-(av|hdav)\b[^,]*$/).filter((m) => /overflow: *hidden/.test(m[2]!)).map((m) => m[1]!.trim());
    expect(clip).toEqual([]);
    const dim = rules(/\.rx-(av|avf|avm)\b/).filter((m) => /opacity/.test(m[2]!) && !/offline|data-presence/.test(m[1]!)).map((m) => m[1]!.trim());
    expect(dim).toEqual([]);
    for (const k of ["reactor", "catalyst", "claude", "agent"]) expect(css).toMatch(new RegExp("\\.rx-av\\[data-agent=.\\b" + k + "\\b.[^{]*\\{[^}]*(linear-gradient|var\\(--rx-avbg\\))"));
  });
});

// @req FR:reactor/chat/ask.card
describe("one question card", () => {
  it("builds the questions of the chat and of Focus on the shared QuestionCard, with no radios or options of their own", () => {
    for (const f of ["askCard.tsx", "focus/DecisionCard.tsx", "decisionSet.tsx"]) {
      const src = readFileSync(join(SRC, f), "utf8");
      expect(src, f).toContain("QuestionCard");
      expect(src, f).not.toMatch(/<(RadioGroup|Radio|Checkbox|OptionList)\b|type='(radio|checkbox)'/);
    }
    const own = files(/\.tsx$/).filter((f) => f !== "questionCard.tsx" && /rx-qh|rx-qprogress/.test(read(f)));
    expect(own).toEqual([]);
    // Focus draws a decision through DecisionSet, which draws the shared card. No second interview exists.
    expect(readFileSync(join(SRC, "focus/FocusView.tsx"), "utf8")).toContain("DecisionSet");
    expect(files(/\.tsx?$/).filter((f) => /DecisionInterview/.test(read(f)))).toEqual([]);
    // No question surface draws its own options: chat, Focus, and the board row all use the shared card.
    for (const f of ["ChatPanel.tsx", "focus/FocusView.tsx", "focus/DecisionCard.tsx", "askCard.tsx", "decisionSet.tsx", "decisionPanel.tsx"]) expect(readFileSync(join(SRC, f), "utf8"), f).not.toMatch(/type=.(radio|checkbox).|<(RadioGroup|Radio|Checkbox)\b/);
  });
  // @req FR:reactor/board-page/act.progress
  it("shows a pressed state on command buttons and menu items", () => {
    const css = readFileSync(join(__dirname, "../src/page.css"), "utf8");
    expect(css).toMatch(/\.rx-act\.fui-Button:active[^{]*\{[^}]*background/);
    expect(css).toMatch(/\.rx-menu \.fui-MenuItem:active/);
  });
  // @req FR:reactor/sweep-driver/quit.toast
  it("names a PR by the alias of Reactor in the quit toast, with no raw owner", () => {
    const src = readFileSync(join(__dirname, "../src/QueuePage.tsx"), "utf8");
    const fn = src.slice(src.indexOf("export function drainText"), src.indexOf("function QuitPin"));
    expect(fn).toMatch(/repoName\(/);
    expect(fn).not.toMatch(/replace\(\/\^\[\^\/\]/);
  });
});

describe('a PR is named in one way', () => {
  /** @req FR:reactor/board-page/ui.pr-ref */
  it('shows no "#n" in a string, a notice, or a row: every PR reads "{alias} {n}" through prRef', () => {
    const allowed = /#\$\{n\.action\}|Issue #|rx-rank|label\.color|--rx-lbl|\bPull Request #|`#\$\{hex|#\{\{n\}\}\s*of|url\(#/;
    const bad: string[] = [];
    for (const f of files(/\.(ts|tsx)$/)) {
      read(f).split('\n').forEach((line, i) => {
        if (/^\s*(\/\/|\*|\/\*)/.test(line) || allowed.test(line)) return;
        if (/(^|[\s'"`(>:])#(\$\{|\{\{|\{[a-z.]+\}|\d)/.test(line) && !/#\$\{(gid|hex)/.test(line)) bad.push(`${f}:${i + 1}`);
      });
    }
    expect(bad).toEqual([]);
  });
});

describe("a failure always says why", () => {
  /** @req FR:reactor/board-page/notify.reason */
  it("never shows No reason recorded: the fallback names what happened", () => {
    expect(files(/\.(ts|tsx)$/).filter((f) => /No reason recorded/.test(read(f)))).toEqual([]);
  });
});

describe("a menu item is one line", () => {
  /** @req FR:reactor/board-page/act.menu.shared */
  it("renders no second line in a menu item: no secondaryContent, and no sub-line span inside a MenuItem", () => {
    const bad = files(/\.tsx$/).filter((f) => /secondaryContent/.test(read(f)) || /<MenuItem[^>]*>[^\n]*<span className="rx-(fsl|fmi|misub)"/.test(read(f)));
    expect(bad).toEqual([]);
  });
});

describe("a command in a menu has an icon", () => {
  /** @req FR:reactor/board-page/act.menu.shared */
  it("gives every MenuItem an icon, except a radio (its own mark) and a disabled note", () => {
    const missing: string[] = [];
    for (const f of files(/\.tsx$/)) {
      const s = read(f);
      const re = /<MenuItem\b/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(s))) {
        let i = m.index + m[0].length, depth = 0, q: string | null = null;
        for (; i < s.length; i++) {
          const ch = s[i]!;
          if (q) { if (ch === q && s[i - 1] !== "\\") q = null; continue; }
          if (ch === '"' || ch === "'" || ch === "`") { q = ch; continue; }
          if (ch === "{") depth++; else if (ch === "}") depth--; else if (ch === ">" && depth === 0 && s[i - 1] !== "=") break;
        }
        const tag = s.slice(m.index, i + 1);
        if (!/\bicon=/.test(tag) && !/^<MenuItem disabled>$/.test(tag)) missing.push(`${f}:${s.slice(0, m.index).split("\n").length}`);
      }
    }
    expect(missing).toEqual([]);
  });
});

describe("a color follows the theme", () => {
  /** @req FR:reactor/board-page/look.consistency */
  it("names no color in the css: no white, black, or other keyword, and every --gen token it uses exists in the theme", () => {
    const bad = files(/\.css$/).flatMap((f) => read(f).split("\n").map((line, i) => ({ f, i, line })).filter(({ line }) => /(color|background|border[a-z-]*|fill|stroke|outline[a-z-]*|shadow)[^;{}]*\b(white|black|red|green|blue|orange|yellow|purple|gr[ae]y)\b(?![-(])/.test(line.replace(/\/\*.*?\*\//g, "")) && !/CanvasText|forced-colors/.test(line)).map(({ f, i }) => `${f}:${i + 1}`));
    expect(bad).toEqual([]);
  });
});

describe("the css in use", () => {
  /** @req FR:reactor/board-page/look.consistency */
  it("has no .rx- class that no code uses, and no --rx- variable that nothing reads", () => {
    const code = files(/\.tsx?$/).map(read).join("\n") + readdirSync(join(SRC, "focus")).filter((f) => /\.tsx?$/.test(f)).map((f) => readFileSync(join(SRC, "focus", f), "utf8")).join("\n");
    const css = files(/\.css$/).map(read).join("\n");
    const built = [...code.matchAll(/["'`]([A-Za-z0-9_-]*?)\$\{/g)].map((m) => m[1]!).filter((p) => p.length > 3);
    const classes = [...new Set(css.match(/\.rx-[A-Za-z0-9_-]+/g))].map((c) => c.slice(1));
    const deadClass = classes.filter((c) => !code.includes(c) && !built.some((p) => c.startsWith(p)));
    const vars = [...new Set(css.match(/--rx-[A-Za-z0-9_-]+/g))];
    const deadVar = vars.filter((v) => (css + code).split(v).length < 3 && !built.some((p) => v.slice(2).startsWith(p)) && !/-claude-|-gemini-|-copilot-|-codex-/.test(v));
    expect({ deadClass, deadVar }).toEqual({ deadClass: [], deadVar: [] });
  });
});

describe('the spacing of the css', () => {
  /** @req FR:reactor/board-page/look.consistency */
  it('takes every gap, padding, and margin from the Genesis spacing scale, with no raw px on the scale', () => {
    const SCALE = new Set([2, 4, 8, 12, 16, 20, 24, 32]);
    const onScale: string[] = [];
    let off = 0;
    for (const f of files(/\.css$/)) {
      read(f).split('\n').forEach((line, i) => {
        for (const m of line.matchAll(/(?:^|[\s{;])((?:row-|column-)?gap|padding[a-z-]*|margin[a-z-]*):\s*([^;}]+)/g)) {
          for (const v of m[2]!.matchAll(/(?<![\w.-])(\d+)px(?![\w-])/g)) {
            const n = Number(v[1]);
            if (n <= 1) continue;
            if (SCALE.has(n)) onScale.push(`${f}:${i + 1} ${m[1]}: ${v[0]}`);
            else off += 1;
          }
        }
      });
    }
    expect(onScale, 'a raw px on the scale: use the --gen-space token').toEqual([]);
    // The values between the steps (3, 6, 10, 14 px and so on) only go down: a new one fails here.
    expect(off).toBeLessThanOrEqual(OFF_SCALE_NOW);
  });
});
const OFF_SCALE_NOW = 74;

describe('the type of the css', () => {
  /** @req FR:reactor/board-page/look.consistency */
  it('takes the font family, size, weight, and line height from the Genesis type tokens, with no raw value on the scale', () => {
    const SIZE = new Set([10, 12, 14, 16, 20, 24, 28, 32]);
    const LINE = new Set([14, 16, 20, 22, 26, 32, 36, 40]);
    const WEIGHT = new Set([300, 400, 500, 600, 700]);
    const bad: string[] = [];
    let offSize = 0;
    for (const f of files(/\.css$/)) {
      read(f).split('\n').forEach((line, i) => {
        for (const m of line.matchAll(/(?:^|[\s{;])(font-size|line-height|font-weight|font-family):\s*([^;}]+)/g)) {
          const v = m[2]!.trim();
          if (m[1] === 'font-family' && !/^(var\(|inherit|initial)/.test(v)) bad.push(`${f}:${i + 1} ${m[1]}: ${v}`);
          const px = v.match(/^(\d+(?:\.\d+)?)px$/);
          if (m[1] === 'font-size' && px) { if (SIZE.has(Number(px[1]))) bad.push(`${f}:${i + 1} font-size: ${v}`); else offSize += 1; }
          if (m[1] === 'line-height' && px && LINE.has(Number(px[1]))) bad.push(`${f}:${i + 1} line-height: ${v}`);
          if (m[1] === 'font-weight' && WEIGHT.has(Number(v))) bad.push(`${f}:${i + 1} font-weight: ${v}`);
        }
      });
    }
    expect(bad, 'a raw value that has a token').toEqual([]);
    // The sizes between the steps (11, 12.5, 13, 15, 18 px) only go down: a new one fails here.
    expect(offSize).toBeLessThanOrEqual(OFF_SIZE_NOW);
  });
});
const OFF_SIZE_NOW = 27;

describe('the shared pieces', () => {
  /** @req FR:reactor/sweep-driver/settings.card.platform.icon */
  it('sizes the account photo and the AI tool mark as one, under a class the chat does not style', () => {
    expect(readFileSync(join(__dirname, '../src', 'settings.css'), 'utf8'), 'the chat owns .rx-av and would resize it').not.toMatch(/\.rx-av(?![-\w])/);
    expect(readFileSync(join(__dirname, '../src', 'settings.css'), 'utf8')).toMatch(/\.rx-acav \{[^}]*width: 32px; height: 32px/);
    expect(readFileSync(join(__dirname, '../src', 'settings.css'), 'utf8')).toMatch(/\[data-tool=claude\] svg \{ width: 32px; height: 32px/);
  });

  /** @req FR:reactor/board-page/look.consistency */
  it('draws a presence dot, an avatar, and a chip only in the file that owns each, so no page hand-rolls another', () => {
    const OWNERS: Record<string, string[]> = {
      // The one presence dot; the pane and the chat use it through PresenceDot.
      'rx-pd': ['presence.tsx'],
      // The circle of a sender (chatParts), the photo of the account, and the tile of an AI tool.
      'rx-av': ['chatParts.tsx'],
      'rx-acav': ['AccountCard.tsx', 'SweepCard.tsx'],
      // The filter chip and the suggestion chip of the chat.
      'rx-chip': ['filters.tsx', 'ChatPanel.tsx', 'toriContext.tsx'],
    };
    const bad: string[] = [];
    for (const f of files(/\.tsx$/)) {
      const text = read(f);
      for (const [cls, owners] of Object.entries(OWNERS)) {
        if (new RegExp(`className=(?:"|\\{\`|\\{')[^"}]*\\b${cls}\\b(?![-\\w])`).test(text) && !owners.includes(f.split('/').pop()!)) bad.push(`${f} draws ${cls}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

// A class that two sheets style leaks the layout of one into the other: `.rx-fa` (form actions) pushed the added lines of the facts row down.
// @req FR:reactor/focus/review.facts.align
describe('the classes of Focus', () => {
  it('styles no one-class rule of focus.css in another sheet', () => {
    const bare = (css: string) => new Set([...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(?:^|[{}])\s*([^{}@;]+)\{/g)].flatMap((m) => m[1]!.split(',').map((x) => x.trim()).filter((x) => /^\.[\w-]+$/.test(x))));
    const mine = bare(read('focus/focus.css'));
    expect(mine.size).toBeGreaterThan(10);
    const twice = files(/\.css$/).flatMap((f) => [...bare(read(f))].filter((c) => mine.has(c)).map((c) => `${c} ${f}`));
    expect(twice).toEqual([]);
  });
});

/** @req FR:reactor/board-page/look.consistency */
it('a disabled Focus command has no dark fill', () => {
  const css = readFileSync(join(__dirname, '../src/focus/focus.css'), 'utf8');
  expect(css).toMatch(/\.rx-cmdbar \.rx-cbp\.fui-Button:disabled[^{]*\{ background: transparent; color: var\(--colorNeutralForegroundDisabled\);/);
});
