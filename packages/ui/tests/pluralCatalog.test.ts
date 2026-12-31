import { describe, expect, it, vi } from 'vitest';

// The catalog fills {{n}} itself and leaves a plural form as written, as the app's catalog does.
vi.mock('../src/genesis', async (load) => ({
  ...(await load<object>()),
  resolveString: (key: string, vars?: Record<string, unknown>) => (key === 'reactor.capTests' ? '{{n}} {{n#test|tests}}'.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars?.[k] ?? '')) : ''),
}));

describe('a counted word from the loaded catalog', () => {
  /** @req FR:reactor/board-page/look.words */
  it('takes its singular or plural form and never shows the template', async () => {
    const { t } = await import('../src/strings');
    expect(t('capTests', { n: 9 })).toBe('9 tests');
    expect(t('capTests', { n: 1 })).toBe('1 test');
  });
});
