import { describe, expect, it } from 'vitest';
import { Config, Logger, AppError, initI18n } from '../src/genesis';

describe('Genesis adapter', () => {
  // @req FR:reactor/app/arch.adapter.file
  // @req FR:reactor/app/arch.adapter.surface
  it('exports the config, logging, error, and i18n pieces', () => {
    expect(typeof Config.load).toBe('function');
    expect(typeof Logger).toBe('object');
    expect(typeof AppError).toBe('function');
    expect(typeof initI18n).toBe('function');
  });
});
