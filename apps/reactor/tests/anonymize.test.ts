import { describe, expect, it } from 'vitest';
import { anonymize, personalNames } from '../src/host/anonymize';

describe('anonymized error report', () => {
  // @req FR:reactor/app/host.report.anonymize
  it('strips home folders, tokens, emails, and personal names, and keeps the rest of the detail', () => {
    const text = [
      'Error: ENOENT /Users/jdoe/dev/app/x.ts and C:\\Users\\jdoe\\app',
      'Authorization: Bearer abc123secret',
      'token=ghp_abcdefghijklmnopqrstuvwxyz0123456789',
      'Contact jane.doe@example.com or jdoe',
      'at run (/home/jdoe/.xe/reactor/host.js:1:1)',
    ].join('\n');
    const out = anonymize(text, ['jdoe', 'Jane Doe'], '/Users/jdoe');
    expect(out).not.toMatch(/jdoe|abc123secret|ghp_|jane\.doe|example\.com/);
    expect(out).toContain('~/dev/app/x.ts');
    expect(out).toContain('Contact [email] or [user]');
    expect(out).toContain('Error: ENOENT');
  });
  it('keeps a long detail whole and skips names too short to be safe', () => {
    const long = Array.from({ length: 2000 }, (_, i) => `line ${i}`).join('\n');
    expect(anonymize(long, ['ab'], '/Users/x')).toBe(long);
    expect(personalNames(['ab', 'Jane'], { USER: 'jdoe' })).toContain('Jane');
    expect(personalNames(['ab'], {})).not.toContain('ab');
  });
});
