import { join } from 'node:path';
import { S } from '../src/strings';
import { settingName } from '../src/monitor';
import { glyphFit } from '../src/CapacityGauge';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { QueuePage, SettingsView, type DriverView, type PolicyView, type Run } from '../src';
import type { Cause, Preflight, Usage } from '../src/capacity';
import { badgeOf, queueTotals, railText } from '../src/capacity';
import { mk, NOW, rig, ready } from './rig';


export const view = (over: Partial<DriverView> = {}): DriverView => ({ enabled: true, state: 'running', capacity: { binding: 'sessions', meters: [{ kind: 'sessions', used: 2, limit: 3 }, { kind: 'servers', used: 1, limit: 2 }, { kind: 'cpu', used: 41, limit: 80 }, { kind: 'mem', used: 58, limit: 85 }] }, ...over });
export const run = (id: string, over: Partial<Run> = {}): Run => ({ id, key: 'acme/app#12', kind: 'review', backend: 'sdk', startedAt: new Date(NOW - 180_000).toISOString(), status: 'running', cpu: 12, memMB: 340, servers: 0, attempt: 1, ...over });

export const PASS: Preflight = { ok: true, checks: [{ id: 'claude', ok: true, reason: '' }, { id: 'auth', ok: true, reason: '' }, { id: 'limits', ok: true, reason: '' }] };
export const SIGNED_OUT: Preflight = { ok: false, checks: [{ id: 'claude', ok: true, reason: '' }, { id: 'auth', ok: false, reason: 'Claude Code is not signed in.' }, { id: 'limits', ok: true, reason: '' }, { id: 'manager', ok: false, optional: true, reason: 'No Sweep Manager runs.' }] };

/** A host over a driver the test steers. */
export function drive(start: DriverView = view(), runs: Run[] = [run('abcdef123')]) {
  const s = { view: start, runs, listeners: [] as (() => void)[], policy: {} as Record<string, string>, pf: PASS as Preflight };
  const host = {
    driver: vi.fn(async () => structuredClone(s.view)),
    sweepNow: vi.fn(async () => structuredClone(s.view)),
    pauseDriver: vi.fn(async (p: boolean) => { s.view = { ...s.view, state: p ? 'paused' : 'running' }; return structuredClone(s.view); }),
    runs: vi.fn(async () => structuredClone(s.runs)),
    preflight: vi.fn(async () => structuredClone(s.pf)),
    clearFailedRuns: vi.fn(async () => { const n = s.runs.filter((r) => ['failed', 'gaveup', 'timeout'].includes(r.status)).length; s.runs = s.runs.filter((r) => !['failed', 'gaveup', 'timeout'].includes(r.status)); return n; }),
    stopRun: vi.fn(async (id: string) => { s.runs = s.runs.map((r) => (r.id === id ? { ...r, status: 'cancelled' as const } : r)); }),
    onRuns: vi.fn((fn: () => void) => { s.listeners.push(fn); return () => undefined; }),
    policy: vi.fn(async (next?: Record<string, string>) => { if (next) { s.policy = { ...s.policy, ...next }; if ('queue.agent.auto' in next) s.view = { ...s.view, enabled: next['queue.agent.auto'] === 'true' }; } return { file: '/x', values: s.policy, repos: [] } as PolicyView; }),
  };
  return { s, host };
}
export const page = async (d = drive()) => {
  const r = rig([mk(1, 'review')], {}, {}, d.host as never);
  render(<QueuePage host={r.h} now={() => NOW} />);
  await ready();
  return { ...d, r };
};
export const ring = () => screen.findByRole('button', { name: /^Sweep: / });
