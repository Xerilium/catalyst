import { describe, expect, it } from 'vitest';
import { Config, Logger, AppError, initI18n } from '../src/genesis';

import * as adapter from '../src/genesis';

describe('Genesis adapter', () => {
  it('exports only the config, logging, error, and i18n pieces', () => {
    expect(Object.keys(adapter).sort()).toEqual(['AppError', 'Config', 'ExternalError', 'Logger', 'initI18n']);
  });
  it('exports the config, logging, error, and i18n pieces', () => {
    expect(typeof Config.load).toBe('function');
    expect(typeof Logger).toBe('object');
    expect(typeof AppError).toBe('function');
    expect(typeof initI18n).toBe('function');
  });
});
