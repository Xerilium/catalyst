import { describe, expect, it, vi } from 'vitest';
import { AutopilotCache } from '@xerilium/catalyst-queue/github';
import { WriteError } from '@xerilium/catalyst-queue/write';
import { NOT_AVAILABLE, createAutopilot } from '../src/host/autopilot';

const NAME = 'Status: 🤖 Autopilot';
/** A label reader and a label writer that never reach GitHub. */
const rig = (has: Record<string, boolean>, over: { create?: () => Promise<{ created: boolean }>; set?: () => Promise<{ label: string; added: boolean }> } = {}) => {
  const hasLabel = vi.fn(async (repos: string[]) => new Map(repos.filter((r) => r in has).map((r) => [r, has[r]!])));
  const createLabel = vi.fn(over.create ?? (async () => ({ created: true })));
  const setLabel = vi.fn(over.set ?? (async () => ({ label: NAME, added: true })));
  const enabled: string[] = [];
  const api = createAutopilot({ cache: new AutopilotCache(), label: () => NAME, reader: async () => ({ hasLabel }), writer: async () => ({ createLabel, setLabel }), onEnabled: (r) => { enabled.push(r); } });
  return { api, hasLabel, createLabel, setLabel, enabled };
};

describe('Autopilot per repo', () => {
  // @req FR:reactor/app/host.autopilot
  it('answers the repos without the label, as named, with the label it would create', async () => {
    const { api, hasLabel } = rig({ 'o/on': true, 'o/off': false });
    expect(await api.get(['o/on', 'O/Off', 'o/unknown'])).toEqual({ missing: ['O/Off'], label: { name: NAME, color: '000000', description: 'AI drives this PR to merge, asking you only for decisions' } });
    expect(hasLabel).toHaveBeenCalledTimes(1);
    expect(await api.available('o/off')).toBe(false);
    expect(await api.available('o/on')).toBe(true);
    expect(hasLabel).toHaveBeenCalledTimes(1);
  });
  // @req FR:reactor/app/host.autopilot
  it('counts every repo as available when there is no sign-in', async () => {
    const api = createAutopilot({ cache: new AutopilotCache(), label: () => NAME, reader: async () => { throw new Error('No GitHub token.'); }, writer: async () => { throw new Error('No GitHub token.'); } });
    expect((await api.get(['o/off'])).missing).toEqual([]);
    expect(await api.available('o/off')).toBe(true);
  });
  // @req FR:reactor/app/host.autopilot.enable
  // @req FR:reactor/app/host.autopilot.enable.fresh
  it('creates the label with the policy name and the catalog color and description, then reads the repo as available', async () => {
    const { api, createLabel, enabled } = rig({ 'o/off': false });
    expect((await api.get(['o/off'])).missing).toEqual(['o/off']);
    expect(await api.enable('o/off')).toEqual({ repo: 'o/off', label: { name: NAME, color: '000000', description: 'AI drives this PR to merge, asking you only for decisions' }, created: true });
    expect(createLabel).toHaveBeenCalledWith('o/off', { name: NAME, color: '000000', description: 'AI drives this PR to merge, asking you only for decisions' });
    expect(enabled).toEqual(['o/off']);
    expect((await api.get(['o/off'])).missing).toEqual([]);
  });
  // @req FR:reactor/app/host.autopilot.enable
  it('refuses a name that is not owner/repo, and gives the plain reason of a GitHub refusal', async () => {
    const { api, createLabel } = rig({}, { create: async () => { throw new WriteError(403, 'GitHub says this sign-in cannot do that here.'); } });
    await expect(api.enable('not a repo')).rejects.toMatchObject({ status: 400 });
    expect(createLabel).not.toHaveBeenCalled();
    await expect(api.enable('o/off')).rejects.toMatchObject({ status: 409, message: 'GitHub says this sign-in cannot do that here.' });
  });
  it('words the reason once for every surface', () => expect(NOT_AVAILABLE).toBe("Autopilot isn't available in this repo."));
});

describe('the Autopilot label on a PR', () => {
  // @req FR:reactor/app/host.upgrade.autopilot
  it('adds the policy label to a PR, and says so plainly when the repo has none, with no error', async () => {
    const ok = rig({});
    expect(await ok.api.attach('o/r', 9)).toEqual({ added: true, label: NAME });
    expect(ok.setLabel).toHaveBeenCalledWith('o/r', 9, 'autopilot', 'add', NAME);
    const none = rig({}, { set: async () => { throw new WriteError(404, 'gone'); } });
    expect(await none.api.attach('o/r', 9)).toMatchObject({ added: false, note: expect.stringContaining('has no Status: 🤖 Autopilot label') });
    await expect(ok.api.attach('bad', 9)).rejects.toMatchObject({ status: 400 });
  });
});
