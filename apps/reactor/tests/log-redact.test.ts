import { mkdtempSync, readFileSync, readdirSync, statSync, appendFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createLog, scrub } from '../src/host/log';

const dir = () => mkdtempSync(join(tmpdir(), 'reactor-redact-'));
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : []; });

describe('the app log hides what must stay private', () => {
  // @req FR:reactor/queue-feed/fresh.log.private
  it('replaces tokens, mail addresses, and the user name in a path', () => {
    const home = '/Users/jane.doe';
    const cases: [string, RegExp][] = [
      ['failed with ghp_abcdefghijklmnop1234', /ghp_/], ['github_pat_abcdefghijk123456', /github_pat_/], ['key sk-ant-api03-abcdefghijklmnop', /sk-ant/], ['xoxb-12345678901-abc', /xoxb/],
      ['npm_abcdefghijklmnopqrstuvwx', /npm_/], ['AKIAABCDEFGHIJKLMNOP', /AKIA/], ['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdef', /eyJ/],
      ['https://user:pa55word@github.com/o/r.git', /pa55word/], ['Authorization: Bearer abc.def', /abc\.def/],
      ['mail me at jane.doe+x@example.co.uk now', /jane|example/], ['author jane@corp.test', /corp/],
      [`${home}/code/app/file.ts`, /jane/], ['/Users/someone/Library/x', /someone/], ['/home/bob/.xe/y', /bob/], ['C:\\Users\\Carol Smith\\x'.replace(' ', '_'), /Carol/], ['C:/Users/dave/x', /dave/],
    ];
    for (const [text, bad] of cases) expect(scrub(text, home), text).not.toMatch(bad);
    expect(scrub('/Users/someone/x', home)).toBe('/Users/~/x');
    expect(scrub('plain text, no secret: o/r 12', home)).toBe('plain text, no secret: o/r 12');
  });
  // @req FR:reactor/queue-feed/fresh.log.private
  it('hides the home folder and every secret in nested fields and in credential-named keys', () => {
    const file = join(dir(), 'x.log');
    const log = createLog({ file });
    log.write('probe', { path: join(homedir(), 'dev', 'x'), nested: { list: [`a ${homedir()}/b`, 'me@corp.test'] }, apiToken: 'zzzzzzzzzzzz', password: 'hunter2', credential: 'c', headers: { a: 'b' } });
    const text = readFileSync(file, 'utf8');
    expect(text).not.toContain(homedir());
    expect(text).not.toMatch(/corp\.test|zzzz|hunter2|"credential"|"headers"/);
  });
  // @req FR:reactor/queue-feed/fresh.log.rotate
  it('caps the whole log at five files of the size cap, however long the host runs', () => {
    const d = dir();
    const file = join(d, 'r.log');
    const log = createLog({ file, maxBytes: 4_000 });
    for (let i = 0; i < 2_000; i++) log.write('tick', { i, text: 'x'.repeat(200) });
    const files = readdirSync(d).filter((n) => n.startsWith('r.log'));
    expect(files.length).toBeLessThanOrEqual(5);
    // One line of 500 chars at most per field keeps each file near the cap.
    expect(files.reduce((n, f) => n + statSync(join(d, f)).size, 0)).toBeLessThan(5 * (4_000 + 1_000));
    appendFileSync(file, '');
  });
  // @req FR:reactor/queue-feed/fresh.log.private
  it('is never given the environment, a header map, or a token by any call in the host', () => {
    const root = join(__dirname, '..', 'src', 'host');
    const bad: string[] = [];
    for (const f of walk(root)) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/\blog\w*\.write\(\s*'[^']*'\s*,\s*([^\n]*)/g)) {
        if (/process\.env|\benv\b(?!\.\w)|\bheaders\b|\btoken\b|\bsecret\b|\bpassword\b|JSON\.stringify\(\s*(?:req|res|opts|options)\b/i.test(m[1]!)) bad.push(`${f.slice(root.length + 1)}: ${m[0].slice(0, 120)}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
