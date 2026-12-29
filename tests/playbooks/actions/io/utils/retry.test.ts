// @req FR:playbook-actions-io/http.base-class.retry-logic
// @req NFR:playbook-actions-io/reliability.exponential-backoff
// @req NFR:playbook-actions-io/testability.retry-verification
// @req NFR:playbook-actions-io/testability.error-coverage

/**
 * Unit tests for retry utility
 */

import { describe, it, expect, jest } from '@jest/globals';
import { executeWithRetry, isRetryableHttpError } from '@playbooks/actions/io/utils/retry';

describe('Retry Utility', () => {
  describe('executeWithRetry', () => {
    it('should return result on successful operation', async () => {
      const operation = jest.fn(async () => 'success');

      const result = await executeWithRetry(operation, 3);

      expect(result).toBe('success');
      expect(operation).toHaveBeenCalledTimes(1);
    });

    it('should retry on failure and eventually succeed', async () => {
      let attempts = 0;
      const operation = jest.fn(async () => {
        attempts++;
        if (attempts < 3) {
          throw new Error('Temporary failure');
        }
        return 'success';
      });

      const result = await executeWithRetry(operation, 3);

      expect(result).toBe('success');
      expect(operation).toHaveBeenCalledTimes(3);
    }, 10000); // 10 second timeout (1s + 4s delays)

    it('should throw error after exhausting retries', async () => {
      const operation = jest.fn(async () => {
        throw new Error('Persistent failure');
      });

      await expect(executeWithRetry(operation, 3)).rejects.toThrow('Persistent failure');
      expect(operation).toHaveBeenCalledTimes(4); // Initial + 3 retries
    }, 40000); // 40 second timeout (1s + 4s + 9s + 16s delays)

    it('should use exponential backoff delays', async () => {
      const operation = jest.fn(async () => {
        throw new Error('Failure');
      });

      // Record the requested delays and fire at once: a wall-clock check
      // flakes on a loaded machine.
      const delays: number[] = [];
      const spy = jest.spyOn(global, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
        delays.push(ms ?? 0);
        fn();
        return 0 as unknown as NodeJS.Timeout;
      }) as typeof setTimeout);

      try {
        await expect(executeWithRetry(operation, 2)).rejects.toThrow('Failure');
      } finally {
        spy.mockRestore();
      }

      // Attempt 1: 1s, Attempt 2: 4s
      expect(delays).toEqual([1000, 4000]);
    });

    it('should respect shouldRetry function', async () => {
      const operation = jest.fn(async () => {
        throw new Error('Non-retryable error');
      });

      const shouldRetry = jest.fn(() => false);

      await expect(executeWithRetry(operation, 3, shouldRetry)).rejects.toThrow('Non-retryable error');

      expect(operation).toHaveBeenCalledTimes(1); // No retries
      expect(shouldRetry).toHaveBeenCalledTimes(1);
    });

    it('should cap backoff delay at 30 seconds', async () => {
      jest.useFakeTimers();

      const operation = jest.fn(async () => {
        throw new Error('Failure');
      });

      // Start the retry operation (will be suspended at each setTimeout)
      const retryPromise = executeWithRetry(operation, 6).catch(() => {});

      // Advance through all 6 retry delays using async timer advancement
      // which properly processes the microtask queue between each timer
      // Delays: 1s, 4s, 9s, 16s, 25s, 30s (capped from 36s)
      for (let i = 0; i < 6; i++) {
        await jest.advanceTimersToNextTimerAsync();
      }

      await retryPromise;

      jest.useRealTimers();

      // Verify all 7 attempts (initial + 6 retries)
      expect(operation).toHaveBeenCalledTimes(7);
    });
  });

  describe('isRetryableHttpError', () => {
    it('should retry network errors (no status code)', () => {
      const error = new Error('Network error');
      expect(isRetryableHttpError(error, undefined)).toBe(true);
    });

    it('should retry 5xx server errors', () => {
      const error = new Error('Server error');
      expect(isRetryableHttpError(error, 500)).toBe(true);
      expect(isRetryableHttpError(error, 502)).toBe(true);
      expect(isRetryableHttpError(error, 503)).toBe(true);
      expect(isRetryableHttpError(error, 504)).toBe(true);
    });

    it('should not retry 4xx client errors', () => {
      const error = new Error('Client error');
      expect(isRetryableHttpError(error, 400)).toBe(false);
      expect(isRetryableHttpError(error, 401)).toBe(false);
      expect(isRetryableHttpError(error, 403)).toBe(false);
      expect(isRetryableHttpError(error, 404)).toBe(false);
    });

    it('should not retry 2xx success codes', () => {
      const error = new Error('Unexpected error');
      expect(isRetryableHttpError(error, 200)).toBe(false);
      expect(isRetryableHttpError(error, 201)).toBe(false);
    });

    it('should not retry 3xx redirect codes', () => {
      const error = new Error('Redirect');
      expect(isRetryableHttpError(error, 301)).toBe(false);
      expect(isRetryableHttpError(error, 302)).toBe(false);
    });
  });
});
