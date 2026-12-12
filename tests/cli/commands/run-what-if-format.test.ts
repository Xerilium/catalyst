/**
 * Tests for the what-if input cell rendering in `catalyst run --what-if`.
 */

import { formatWhatIfInput } from '../../../src/cli/commands/run';

describe('formatWhatIfInput', () => {
  /** @req FR:cli-engine/run.what-if.input-value */
  it('shows the bound value with its type', () => {
    expect(
      formatWhatIfInput({ name: 'pr-number', type: 'number', value: 1143 })
    ).toBe('1143 (number)');
  });

  /** @req FR:cli-engine/run.what-if.input-value */
  it('shows strings unquoted and objects as JSON', () => {
    expect(formatWhatIfInput({ name: 'l', type: 'string', value: 'x' })).toBe(
      'x (string)'
    );
    expect(
      formatWhatIfInput({ name: 'o', type: 'object', value: { a: 1 } })
    ).toBe('{"a":1} (object)');
  });

  /** @req FR:cli-engine/run.what-if.input-unbound */
  it('shows only the type when the input is unbound', () => {
    expect(formatWhatIfInput({ name: 'u', type: 'string' })).toBe('string');
  });

  /** @req FR:cli-engine/run.what-if.input-value */
  it('shows an empty string as quotes instead of treating it as unbound', () => {
    expect(formatWhatIfInput({ name: 'e', type: 'string', value: '' })).toBe(
      '"" (string)'
    );
  });

  /** @req FR:cli-engine/run.what-if.input-value */
  it('does not throw on values JSON cannot serialize', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() =>
      formatWhatIfInput({ name: 'c', type: 'object', value: circular })
    ).not.toThrow();
    expect(
      formatWhatIfInput({ name: 'b', type: 'number', value: BigInt(5) })
    ).toBe('5 (number)');
  });

  /** @req FR:cli-engine/run.what-if.input-value */
  it('collapses newlines and truncates long values', () => {
    expect(
      formatWhatIfInput({ name: 'm', type: 'string', value: 'a\nb' })
    ).toBe('a b (string)');
    const cell = formatWhatIfInput({
      name: 'long',
      type: 'string',
      value: 'x'.repeat(200)
    });
    expect(cell).toBe(`${'x'.repeat(59)}… (string)`);
  });
});

describe('formatWhatIfInput secret masking', () => {
  /** @req FR:cli-engine/run.what-if.input-secret */
  it.each([
    'github-token',
    'api-key',
    'apiKey',
    'client_secret',
    'db-password',
    'key',
    'private-key',
    'auth-credentials'
  ])('masks the value of secret-like input %s', name => {
    expect(formatWhatIfInput({ name, type: 'string', value: 'hunter2' })).toBe(
      '******** (string)'
    );
  });

  /** @req FR:cli-engine/run.what-if.input-value */
  it.each(['pr-number', 'monkey', 'keyword', 'title'])(
    'does not mask ordinary input %s',
    name => {
      expect(formatWhatIfInput({ name, type: 'string', value: 'v' })).toBe(
        'v (string)'
      );
    }
  );

  /** @req FR:cli-engine/run.what-if.input-unbound
   * @req FR:cli-engine/run.what-if.input-secret */
  it('keeps unbound secret-like inputs showing only the type', () => {
    expect(formatWhatIfInput({ name: 'github-token', type: 'string' })).toBe(
      'string'
    );
  });
});
