import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { QuestionSet } from '@xerilium/catalyst-queue/question';
import { DecisionSet } from '../src/decisionSet';
import { FocusRail } from '../src/focus/FocusRail';
import { FocusView } from '../src/focus/FocusView';
import { S } from '../src/strings';
import { mk, NOW } from './rig';

const src = (f: string) => readFileSync(resolve(__dirname, '../src', f), 'utf8');
const view = (rows: ReturnType<typeof mk>[], extra: Record<string, unknown> = {}) =>
  render(<FocusView rows={rows} now={NOW} item={() => undefined} open={() => undefined} act={vi.fn()} onShow={vi.fn()} onExit={vi.fn()} {...extra} />);

describe('a question of a PR', () => {
  // @req FR:reactor/decisions/card.where
  it('preselects no option, not even the recommended one', () => {
    const set: QuestionSet = { version: 1, id: 's', summary: 's', state: 'open', questions: [{ id: 'q', header: 'H', question: 'Which?', options: [{ label: 'One', recommended: true }, { label: 'Two' }] }] };
    render(<DecisionSet set={set} prKey="acme/app#1" open={() => undefined} />);
    for (const r of screen.getAllByRole('radio')) expect(r).not.toBeChecked();
  });
});

describe('access', () => {
  // @req FR:reactor/focus/enter.key
  it('announces no dead shortcut on the Focus button', () => {
    expect(src('topbar.tsx')).not.toContain('aria-keyshortcuts="f"');
  });
  // @req FR:reactor/focus/a11y.contrast
  it('dims text with color tokens, never with opacity', () => {
    const rules = `${src('focus/focus.css')}\n${src('chat.css')}`.split('\n');
    for (const at of ['[data-focusing] .rx-rail,', '.rx-fo-sh span {', '.rx-chatmsg[data-queued] {']) {
      const rule = rules.find((l) => l.includes(at))!;
      expect(rule, at).not.toContain('opacity');
      expect(rule, at).toContain('color');
    }
  });
  // @req FR:reactor/board-page/look.icons
  it('draws icons, not emoji, on a row', () => {
    expect(src('rows.tsx')).not.toMatch(/💬|🤖|ACTION_ICON|⚡/u);
  });
  // @req FR:reactor/focus/progress.track.a11y
  it('reads the card progress out', () => {
    render(<FocusRail keys={['a', 'b', 'c']} at="b" done={['a']} />);
    const bar = screen.getByRole('progressbar', { name: S.focusProgress });
    expect(bar).toHaveAttribute('aria-valuenow', '1');
    expect(bar).toHaveAttribute('aria-valuemax', '3');
    expect(bar).toHaveAttribute('aria-valuetext', '1 of 3 done');
  });
});

describe('the Focus card', () => {
  // @req FR:reactor/focus/card.content.why
  it('says why it is next', () => {
    view([mk(1, 'approval', { milestone: { name: 'Beta' }, importance: 'blocker' } as never, { action: 'approve', minutes: 4 })]);
    expect(screen.getByTestId('focus-next').textContent).toMatch(/· 4 min$/);
  });
});

describe('the empty Focus', () => {
  const mine = mk(1, 'approval', {}, { action: 'approve' });
  // @req FR:reactor/focus/states.empty.count
  it('says the owner is clear and counts the PRs that Reactor works on', () => {
    view([], { all: [] });
    expect(screen.getByRole('heading', { name: S.focusClear2 })).toBeTruthy();
    expect(screen.getByTestId('focus-empty').textContent).toContain('Reactor works on 0 PRs.');
  });
  // @req FR:reactor/focus/states.empty.scope
  // @req FR:reactor/focus/states.empty.clear
  it('says the filter is empty, counts what waits elsewhere, and clears the filter', async () => {
    const clear = vi.fn();
    view([], { all: [mine], onClearScope: clear });
    expect(screen.getByRole('heading', { name: S.focusEmptyScope })).toBeTruthy();
    expect(screen.getByTestId('focus-empty').textContent).toContain('1 PR waits elsewhere.');
    await userEvent.setup().click(screen.getByRole('button', { name: S.focusClearFilter }));
    expect(clear).toHaveBeenCalledOnce();
  });
  // @req FR:reactor/focus/states.stale
  it('warns that the data is old and keeps the card', () => {
    view([mine], { stale: 'Updated 2h ago' });
    expect(screen.getByTestId('focus-stale')).toHaveTextContent('Updated 2h ago');
    expect(screen.getByTestId('focus-card')).toBeTruthy();
  });
});

describe('counts', () => {
  // @req FR:reactor/board-page/open.shown.total
  // @req FR:reactor/board-page/open.brand.window
  it('counts the rows of the list in the subtitle, and the title counts the rows of the Needs me tile', () => {
    const page = src('QueuePage.tsx');
    expect(page).toContain('const total = countOf(boardRows);');
    expect(page).toContain('countOf(counted(boardRows, sel))');
    expect(page).toContain('needsMeCount(boardRows)');
  });
  // @req FR:reactor/sweep-driver/monitor.queued.total
  it('takes the Queued for AI header from the host totals', () => {
    expect(src('MonitoringView.tsx')).toContain("t('queueCounts', { queued: queue?.totals ? totals.queued :");
  });
});
