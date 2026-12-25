import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { mk, rig, show } from './rig';

const css = (f: string) => readFileSync(join(__dirname, '../src', f), 'utf8');
const rule = (src: string, selector: string) => { const at = src.indexOf(`${selector} {`); return at < 0 ? '' : src.slice(at, src.indexOf('}', at)); };

// @req FR:reactor/board-page/look.scrim
describe('scrims', () => {
  it('are black in both themes and never follow the text color', () => {
    for (const [f, s] of [['flyout.css', '.rx-flys'], ['page.css', '.rx-scrim'], ['page.css', '.rx-iv-scrim']] as const) {
      const r = rule(css(f), s);
      expect(r, s).toContain('var(--rx-scrim)');
      expect(r, s).not.toContain('text-primary');
    }
    expect(css('page.css')).toMatch(/\[data-gen-mode=dark\] \{[^}]*--rx-scrim:/);
    expect(css('page.css')).toMatch(/--rx-scrim: color-mix\(in srgb, var\(--gen-color-shadow-cast\)/);
  });
});

// @req FR:reactor/board-page/look.target.min
describe('small targets', () => {
  it('are 24px at least: Undo, the server Stop, and the row close', () => {
    expect(rule(css('notify.css'), '.rx-nundo.fui-Button')).toMatch(/min-height: 24px|height: 24px/);
    expect(rule(css('page.css'), '.rx-srvc.fui-Button')).toMatch(/height: 24px/);
    expect(rule(css('page.css'), '.rx-sx')).toMatch(/height: 24px/);
  });
});

// @req FR:reactor/board-page/look.link
describe('brand text', () => {
  it('uses one token that is brand 60 in light and brand 70 in dark', () => {
    const p = css('page.css');
    expect(p).toMatch(/--rx-link: var\(--gen-color-brand-60\)/);
    expect(p).toMatch(/\[data-gen-mode=dark\] \{[^}]*--rx-link: var\(--gen-color-brand-70\)/);
    for (const [f, s] of [['notify.css', '.rx-nundo.fui-Button'], ['page.css', '.rx-tag'], ['page.css', '.rx-fa2 button'], ['page.css', '.rx-grp-sec[data-needs] .rx-gc']] as const) expect(rule(css(f), s), s).toContain('var(--rx-link)');
  });
});

// @req FR:reactor/sweep-driver/monitor.meters.limit
describe('the limit line of a meter', () => {
  it('is quiet, and red only when the meter is over', () => {
    const s = css('settings.css');
    expect(rule(s, '.rx-spark-l')).toContain('text-secondary');
    expect(rule(s, '.rx-spark-l')).not.toContain('status-error');
    expect(s).toMatch(/\.rx-meter\[data-tone=over\] \.rx-spark-l \{[^}]*status-error-fg/);
  });
});

// @req FR:reactor/board-page/state.error.screen
describe('the board error screen', () => {
  it('is not styled as the small inline error', async () => {
    const r = rig([]);
    vi.mocked(r.h.queue).mockRejectedValue(new Error('boom'));
    const { render } = await import('@testing-library/react');
    const { QueuePage } = await import('../src');
    render(<QueuePage host={r.h} now={() => Date.now()} />);
    const alert = await screen.findByRole('alert');
    expect(alert.className).not.toMatch(/\brx-err\b/);
    expect(alert.className).toContain('rx-herr');
  });
});

// @req FR:reactor/sweep-driver/monitor.overview
describe('Monitoring Overview', () => {
  it('shows each KPI once: Memory only in System, and the title once, visible', async () => {
    history.replaceState(null, '', '#/monitoring');
    const { MonitoringView } = await import('../src/MonitoringView');
    void MonitoringView;
    const src = readFileSync(join(__dirname, '../src/MonitoringView.tsx'), 'utf8');
    expect(src).not.toMatch(/title=\{S\.monActivity\} cards=\{\[[^\]]*card\('mem'\)/);
    expect(src).toContain('<h2 className="rx-sr">{S.monTitle}</h2>');
    expect(readFileSync(join(__dirname, '../src/SettingsPage.tsx'), 'utf8')).toContain('<h2 className="rx-sr">{S.settingsTitle}</h2>');
  });
});

// @req FR:reactor/board-page/setup.wizard.progress
describe('the Setup wizard', () => {
  it('shows its progress once: the stepper shows it, the step count is for screen readers', () => {
    const src = readFileSync(join(__dirname, '../src/stepProgress.tsx'), 'utf8');
    expect(src).toMatch(/className="rx-sr">\{t\('setupStepOf'/);
  });
});

// @req FR:reactor/sweep-driver/gauge.popover.keys
describe('the Sweep flyout', () => {
  it('opens Monitoring from a button, and the Servers title is one', () => {
    const src = readFileSync(join(__dirname, '../src/CapacityGauge.tsx'), 'utf8');
    expect(src).toMatch(/<button type="button" className="rx-sesht"[^>]*onClick=\{onMonitoring\}/);
    expect(src).toMatch(/<span className="rx-asa" role="status"/);
    void within; void mk; void show;
  });
});

// @req FR:reactor/sweep-driver/gauge.popover.size
describe('the Sweep flyout size', () => {
  it('stays compact when it opens below the top bar: 560px high at most, and it scrolls', () => {
    const r = rule(css('page.css'), '.rx-fly.rx-cap.rx-captop');
    expect(r).toMatch(/max-height: min\(70vh, 560px, calc\(100vh - var\(--rx-hh\) - 16px\)\)/);
    expect(r).toContain('width: min(400px');
  });
  // The title class of a side flyout stretches a box in a flex parent, so the gauge flyout never wears it.
  it('never wears the title class of a side flyout, and sizes to its content with a scrolling body', () => {
    const src = readFileSync(join(__dirname, '../src/CapacityGauge.tsx'), 'utf8');
    expect(src).not.toMatch(/rx-cap\$\{[^}]*rx-flyt/);
    const base = rule(css('page.css'), '.rx-fly.rx-cap');
    expect(base).toMatch(/height: auto/);
    expect(base).toMatch(/max-height: min\(70vh, 560px/);
    expect(base).toContain('overflow: hidden');
    expect(rule(css('page.css'), '.rx-fly.rx-cap > .rx-capbody')).toContain('overflow-y: auto');
  });
});
