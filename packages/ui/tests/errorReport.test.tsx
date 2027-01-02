import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ErrorFlyout, ReportContext, anonymize } from '../src/errorReport';

describe('anonymize', () => {
  /** @req FR:reactor/board-page/error.report.anon */
  it('removes home folders, emails, tokens, GitHub links, and PR names', () => {
    const out = anonymize('ENOENT /Users/jane/dev/app/x.ts and C:\\Users\\jane\\app, mail jane@example.com, ghp_abcdefghijklmnop1234, Bearer abcdef1234567890xyz, see https://github.com/acme/app/pull/5 and acme/app#5, key 0123456789abcdef0123456789abcdef');
    expect(out).not.toMatch(/jane|example\.com|ghp_|abcdef1234567890xyz|acme|0123456789abcdef/);
    expect(out).toContain('ENOENT ~/dev/app/x.ts');
    expect(out).toContain('[email]');
    expect(out).toContain('[token]');
  });
});

describe('the shared error flyout', () => {
  /** @req FR:reactor/board-page/error.flyout @req FR:reactor/board-page/error.report */
  it('offers Report a bug with the anonymized error, and none without an error', async () => {
    const report = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(<ReportContext.Provider value={report}><ErrorFlyout open onClose={() => undefined} title="Failed" what="Run failed" error="Failed in /Users/jane/app for jane@example.com">x</ErrorFlyout></ReportContext.Provider>);
    await user.click(screen.getByRole('button', { name: 'Report a bug' }));
    expect(report).toHaveBeenCalledWith({ title: 'Run failed', actual: 'Failed in /Users/jane/app for jane@example.com' });
    rerender(<ReportContext.Provider value={report}><ErrorFlyout open onClose={() => undefined} title="Done" what="x">x</ErrorFlyout></ReportContext.Provider>);
    expect(within(document.body).queryByRole('button', { name: 'Report a bug' })).toBeNull();
  });

  /** @req FR:reactor/board-page/error.flyout */
  it('is the only way a source file shows error details', () => {
    const dir = join(__dirname, '..', 'src');
    for (const f of readdirSync(dir).filter((n) => /\.tsx$/.test(n))) {
      const src = readFileSync(join(dir, f), 'utf8');
      if (/<Flyout[^>]*title=\{(?:S\.sAiErrTitle|note\.text)/.test(src)) throw new Error(`${f} opens an error flyout with no Report a bug`);
    }
  });
});
