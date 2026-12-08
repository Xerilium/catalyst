/**
 * Tests for schedule file loading.
 */

import { parseSchedule } from '../../../src/scheduling/schedule-file';

const ok = `
id: pr-sweep
description: Sweep PRs
tz: America/Los_Angeles
on:
  - every: 2h
  - cron: "20 16 * * 1-5"
check: { script: .xe/scripts/check.sh }
playbook: { path: sweep, inputs: { a: b }, ai: true }
catch-up: all
max-age: 3h
timeout: 30m
retry: { max: 1, backoff: 10m, on: [timeout] }
host: laptop
env: [GH_TOKEN]
`;

const parse = (text: string, file = 'pr-sweep.yaml', scope: 'repo' | 'user' = 'repo') =>
  parseSchedule({ file, text, scope });

describe('parseSchedule', () => {
  // @req FR:playbook-triggers/config.@yaml
  // @req FR:playbook-triggers/config.input
  // @req FR:playbook-triggers/$schedule
  // @req FR:playbook-triggers/config.output
  it('loads a valid schedule with normalized values', () => {
    const r = parse(ok);
    expect(r.errors).toEqual([]);
    expect(r.schedule).toMatchObject({
      id: 'pr-sweep',
      enabled: true,
      tz: 'America/Los_Angeles',
      catchUp: 'all',
      maxAgeMs: 3 * 3600_000,
      timeoutMs: 1_800_000,
      retry: { max: 1, backoffMs: 600_000, on: ['timeout'] },
      host: 'laptop',
      env: ['GH_TOKEN'],
      scope: 'repo',
    });
    expect(r.schedule?.playbook).toEqual({ path: 'sweep', inputs: { a: 'b' }, ai: true });
  });

  it('applies defaults', () => {
    const r = parse('id: a\non: [{ every: 1h }]\nplaybook: { path: p }', 'a.yaml');
    expect(r.schedule).toMatchObject({
      enabled: true,
      catchUp: 'latest',
      maxAgeMs: 6 * 3600_000,
      timeoutMs: 3600_000,
      retry: { max: 2, backoffMs: 300_000, on: ['error', 'timeout'] },
      env: [],
    });
  });

  // @req FR:playbook-triggers/config.id
  it('rejects an id that differs from the file name', () => {
    const r = parse(ok, 'other.yaml');
    expect(r.schedule).toBeUndefined();
    expect(r.errors.join()).toMatch(/other\.yaml.*id/);
  });

  // @req FR:playbook-triggers/config.invalid
  it('reports each problem by file and field', () => {
    const r = parse('id: a\non: []\nplaybook: {}\ncatch-up: sometimes\ntimeout: soon', 'a.yaml');
    expect(r.schedule).toBeUndefined();
    const text = r.errors.join('\n');
    expect(text).toMatch(/a\.yaml: on/);
    expect(text).toMatch(/a\.yaml: playbook\.path/);
    expect(text).toMatch(/a\.yaml: catch-up/);
    expect(text).toMatch(/a\.yaml: timeout/);
  });

  it('reports invalid YAML', () => {
    expect(parse('id: [', 'a.yaml').errors[0]).toMatch(/a\.yaml/);
  });

  // @req FR:playbook-triggers/config.triggers
  // @req FR:playbook-triggers/config.triggers.unknown
  it('rejects trigger types other than cron, every, at', () => {
    const r = parse('id: a\non: [{ github: {} }]\nplaybook: { path: p }', 'a.yaml');
    expect(r.errors.join()).toMatch(/a\.yaml: on\[0\].*github/);
  });

  // @req FR:playbook-triggers/trigger.every.minimum
  it('rejects an interval under five minutes', () => {
    const r = parse('id: a\non: [{ every: 4m }]\nplaybook: { path: p }', 'a.yaml');
    expect(r.errors.join()).toMatch(/on\[0\]/);
  });

  it('rejects a bad cron expression and a bad at instant', () => {
    expect(parse('id: a\non: [{ cron: "x" }]\nplaybook: { path: p }', 'a.yaml').errors.join()).toMatch(/on\[0\]/);
    expect(parse('id: a\non: [{ at: tomorrow }]\nplaybook: { path: p }', 'a.yaml').errors.join()).toMatch(/on\[0\]/);
  });

  // @req FR:playbook-triggers/config.cwd.warn
  it('warns when a user-scope schedule names a bare playbook with no playbook.cwd', () => {
    const text = 'id: a\non: [{ every: 1h }]\nplaybook: { path: sweep }';
    expect(parse(text, 'a.yaml', 'user').warnings.join()).toMatch(/playbook\.cwd/);
    expect(parse(text, 'a.yaml', 'repo').warnings).toEqual([]);
  });

  // @req FR:playbook-triggers/config.unknown-keys
  it('rejects unknown keys inside retry, check and playbook', () => {
    const base = (extra: string) => `id: a\non: [{ every: 1h }]\n${extra}`;
    expect(parse(base('playbook: { path: p }\nretry: { mx: 0 }'), 'a.yaml').errors.join()).toMatch(/a\.yaml: retry\.mx/);
    expect(parse(base('playbook: { path: p }\ncheck: { script: g.sh, timout: 5m }'), 'a.yaml').errors.join()).toMatch(/check\.timout/);
    expect(parse(base('playbook: { path: p, cwdd: /x }'), 'a.yaml').errors.join()).toMatch(/playbook\.cwdd/);
  });

  it('rejects a retry that is not a mapping, such as retry: 0', () => {
    const r = parse('id: a\non: [{ every: 1h }]\nplaybook: { path: p }\nretry: 0', 'a.yaml');
    expect(r.errors.join()).toMatch(/a\.yaml: retry must be a mapping/);
  });

  // @req FR:playbook-triggers/config.check
  it('rejects a check with neither script nor playbook', () => {
    const r = parse('id: a\non: [{ every: 1h }]\ncheck: { timeout: 5s }\nplaybook: { path: p }', 'a.yaml');
    expect(r.errors.join()).toMatch(/a\.yaml: check/);
  });

  // @req FR:playbook-triggers/config.check.timeout
  it('rejects a check timeout over ten minutes', () => {
    const base = 'id: a\non: [{ every: 1h }]\nplaybook: { path: p }\n';
    expect(parse(base + 'check: { script: .xe/g.sh, timeout: 11m }', 'a.yaml').errors.join()).toMatch(/check\.timeout/);
    expect(parse(base + 'check: { script: .xe/g.sh, timeout: 10m }', 'a.yaml').errors).toEqual([]);
  });

  // @req FR:playbook-triggers/config.script-path
  it('rejects a repo-scope script outside .xe/', () => {
    const base = 'id: a\non: [{ every: 1h }]\nplaybook: { path: p }\n';
    expect(parse(base + 'check: { script: scripts/x.sh }', 'a.yaml').errors.join()).toMatch(/check\.script/);
    expect(parse(base + 'check: { script: .xe/../x.sh }', 'a.yaml').errors.join()).toMatch(/check\.script/);
    expect(parse(base + 'check: { script: /bin/x.sh }', 'a.yaml').errors.join()).toMatch(/check\.script/);
    expect(parse(base + 'check: { script: .xe/scripts/x.sh }', 'a.yaml').errors).toEqual([]);
  });

  it('allows any script path in user scope', () => {
    const r = parse('id: a\non: [{ every: 1h }]\nplaybook: { path: p }\ncheck: { script: /opt/x.sh }', 'a.yaml', 'user');
    expect(r.errors).toEqual([]);
  });

  // @req FR:playbook-triggers/config.secrets
  it('rejects an env entry that is not a bare variable name', () => {
    const r = parse('id: a\non: [{ every: 1h }]\nplaybook: { path: p }\nenv: ["TOKEN=abc"]', 'a.yaml');
    expect(r.errors.join()).toMatch(/a\.yaml: env\[0\]/);
  });

  // @req FR:playbook-triggers/config.ai-check
  it('warns when playbook.ai is true and there is no check', () => {
    const r = parse('id: a\non: [{ every: 1h }]\nplaybook: { path: p, ai: true }', 'a.yaml');
    expect(r.errors).toEqual([]);
    expect(r.warnings.join()).toMatch(/a\.yaml.*check/);
  });

  it('allows cwd in user scope only', () => {
    const text = 'id: a\non: [{ every: 1h }]\nplaybook: { path: p, cwd: ~/dev/x }';
    expect(parse(text, 'a.yaml', 'repo').errors.join()).toMatch(/playbook\.cwd/);
    expect(parse(text, 'a.yaml', 'user').errors).toEqual([]);
  });
});
