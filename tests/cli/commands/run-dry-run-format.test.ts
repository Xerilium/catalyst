/**
 * Tests for the dry-run input cell rendering in `catalyst run --dry-run`.
 */

import { formatDryRunInput } from '../../../src/cli/commands/run.js';

describe('formatDryRunInput', () => {
  /** @req FR:cli-engine/run.dry-run.input-value */
  it('shows the bound value with its type', () => {
    expect(
      formatDryRunInput({ name: 'pr-number', type: 'number', value: 1143 })
    ).toBe('1143 (number)');
  });

  /** @req FR:cli-engine/run.dry-run.input-value */
  it('shows strings unquoted and objects as JSON', () => {
    expect(formatDryRunInput({ name: 'l', type: 'string', value: 'x' })).toBe(
      'x (string)'
    );
    expect(
      formatDryRunInput({ name: 'o', type: 'object', value: { a: 1 } })
    ).toBe('{"a":1} (object)');
  });

  /** @req FR:cli-engine/run.dry-run.input-unbound */
  it('shows only the type when the input is unbound', () => {
    expect(formatDryRunInput({ name: 'u', type: 'string' })).toBe('string');
  });

  /** @req FR:cli-engine/run.dry-run.input-value */
  it('shows an empty string as quotes instead of treating it as unbound', () => {
    expect(formatDryRunInput({ name: 'e', type: 'string', value: '' })).toBe(
      '"" (string)'
    );
  });

  /** @req FR:cli-engine/run.dry-run.input-value */
  it('does not throw on values JSON cannot serialize', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() =>
      formatDryRunInput({ name: 'c', type: 'object', value: circular })
    ).not.toThrow();
    expect(
      formatDryRunInput({ name: 'b', type: 'number', value: BigInt(5) })
    ).toBe('5 (number)');
  });

  /** @req FR:cli-engine/run.dry-run.input-value */
  it('collapses newlines and truncates long values', () => {
    expect(
      formatDryRunInput({ name: 'm', type: 'string', value: 'a\nb' })
    ).toBe('a b (string)');
    const cell = formatDryRunInput({
      name: 'long',
      type: 'string',
      value: 'x'.repeat(200)
    });
    expect(cell).toBe(`${'x'.repeat(59)}… (string)`);
  });
});

describe('formatDryRunInput secret masking', () => {
  /** @req FR:cli-engine/run.dry-run.input-secret */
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
    expect(formatDryRunInput({ name, type: 'string', value: 'hunter2' })).toBe(
      '******** (string)'
    );
  });

  /** @req FR:cli-engine/run.dry-run.input-value */
  it.each(['pr-number', 'monkey', 'keyword', 'title'])(
    'does not mask ordinary input %s',
    name => {
      expect(formatDryRunInput({ name, type: 'string', value: 'v' })).toBe(
        'v (string)'
      );
    }
  );

  /** @req FR:cli-engine/run.dry-run.input-unbound
   * @req FR:cli-engine/run.dry-run.input-secret */
  it('keeps unbound secret-like inputs showing only the type', () => {
    expect(formatDryRunInput({ name: 'github-token', type: 'string' })).toBe(
      'string'
    );
  });
});
