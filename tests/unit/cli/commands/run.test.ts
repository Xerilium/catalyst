/**
 * Unit tests for run command argument parsing
 * @req FR:run.execute
 * @req FR:errors.InvalidInput
 */

import { parseInputs, validatePlaybookId } from '../../../../src/cli/commands/run.js';
import { CatalystError } from '../../../../src/core/errors.js';

describe('run command', () => {
  describe('parseInputs', () => {
    // @req FR:run.execute
    it('should parse single --input key=value', () => {
      const inputs = parseInputs(['name=value']);
      expect(inputs).toEqual({ name: 'value' });
    });

    // @req FR:run.execute
    it('should parse multiple --input flags', () => {
      const inputs = parseInputs(['key1=value1', 'key2=value2', 'key3=value3']);
      expect(inputs).toEqual({
        key1: 'value1',
        key2: 'value2',
        key3: 'value3'
      });
    });

    // @req FR:run.execute
    it('should handle values containing equals signs', () => {
      const inputs = parseInputs(['config=key=value']);
      expect(inputs).toEqual({ config: 'key=value' });
    });

    // @req FR:run.execute
    it('should handle empty value after equals', () => {
      const inputs = parseInputs(['empty=']);
      expect(inputs).toEqual({ empty: '' });
    });

    // @req FR:errors.InvalidInput
    it('should throw InvalidInput for missing equals sign', () => {
      try {
        parseInputs(['invalid']);
        expect.fail('Expected to throw');
      } catch (error) {
        expect(error).toBeInstanceOf(CatalystError);
        expect((error as CatalystError).code).toBe('InvalidInput');
      }
    });

    // @req FR:run.execute
    it('should return empty object for empty input array', () => {
      const inputs = parseInputs([]);
      expect(inputs).toEqual({});
    });

    // @req FR:run.execute
    it('should return empty object for undefined input', () => {
      const inputs = parseInputs(undefined as unknown as string[]);
      expect(inputs).toEqual({});
    });

    // Note: Type coercion now happens in the engine based on playbook input types
    // See coerceInputTypes in validators.ts
    it('should keep all values as strings (coercion happens in engine)', () => {
      const inputs = parseInputs(['flag=true', 'count=42', 'name=hello']);
      expect(inputs).toEqual({ flag: 'true', count: '42', name: 'hello' });
      expect(typeof inputs.flag).toBe('string');
      expect(typeof inputs.count).toBe('string');
      expect(typeof inputs.name).toBe('string');
    });
  });

  describe('validatePlaybookId', () => {
    // @req FR:run.execute
    it('should accept valid playbook IDs', () => {
      expect(() => validatePlaybookId('start-blueprint')).not.toThrow();
      expect(() => validatePlaybookId('my-playbook')).not.toThrow();
      expect(() => validatePlaybookId('playbook123')).not.toThrow();
    });

    // @req FR:errors.MissingPlaybookId
    it('should throw MissingPlaybookId for empty string', () => {
      try {
        validatePlaybookId('');
        expect.fail('Expected to throw');
      } catch (error) {
        expect(error).toBeInstanceOf(CatalystError);
        expect((error as CatalystError).code).toBe('MissingPlaybookId');
      }
    });

    // @req FR:errors.MissingPlaybookId
    it('should throw MissingPlaybookId for undefined', () => {
      try {
        validatePlaybookId(undefined as unknown as string);
        expect.fail('Expected to throw');
      } catch (error) {
        expect(error).toBeInstanceOf(CatalystError);
        expect((error as CatalystError).code).toBe('MissingPlaybookId');
      }
    });

    // @req FR:errors.MissingPlaybookId
    it('should throw MissingPlaybookId for whitespace-only string', () => {
      try {
        validatePlaybookId('   ');
        expect.fail('Expected to throw');
      } catch (error) {
        expect(error).toBeInstanceOf(CatalystError);
        expect((error as CatalystError).code).toBe('MissingPlaybookId');
      }
    });
  });
});
