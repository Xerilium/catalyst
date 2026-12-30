/**
 * The owner's edits of a PR that need a value: its milestone, and which PRs wait on it. Each writes only on the owner's click.
 */
import { bodyBlockers, removeDependsOn, stackBlockers } from '@xerilium/catalyst-queue/blocked';
import { pool } from '@xerilium/catalyst-queue/github';
import type { BlockChoice, BlockChoices, BlockWay, Milestone } from '@xerilium/catalyst-queue/schema';
import { WriteError, type GitHubWriter, type OpenPr } from '@xerilium/catalyst-queue/write';
import { ActionError, statusOf } from './action-error';

export interface PrEdits {
  milestones(repo: string): Promise<Milestone[]>;
  setMilestone(key: string, body: unknown): Promise<{ message: string }>;
  /** `way` is `blocks` when not named. */
  blockChoices(key: string, way?: BlockWay): Promise<BlockChoices>;
  setBlocks(key: string, body: unknown, way?: BlockWay): Promise<{ message: string; changed: number[] }>;
}

export interface PrEditDeps {
  signedIn(): Promise<GitHubWriter>;
  /** Reads a PR again; a failed read is no error. */
  reread(key: string): Promise<void>;
  /** The PR as the owner knows it. */
  label(key: string): string;
  /** Refuses a second change of a PR while one runs. */
  locked<T>(key: string, fn: () => Promise<T>): Promise<T>;
}

const KEY = /^(?!\.{1,2}\/)[A-Za-z0-9._-]+\/(?!\.{1,2}#)[A-Za-z0-9._-]+#\d+$/;
const split = (key: string): [string, number] => {
  if (!KEY.test(key)) throw new ActionError(400, 'That is not a PR.');
  return [key.slice(0, key.indexOf('#')), Number(key.slice(key.indexOf('#') + 1))];
};
const plain = (e: unknown): unknown => (e instanceof WriteError ? new ActionError(statusOf(e), e.message) : e);
const why = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const nums = (v: unknown): number[] => {
  if (!Array.isArray(v) || !v.every((x) => Number.isInteger(x) && x > 0)) throw new ActionError(400, 'That is not a list of PRs.');
  return [...new Set(v as number[])];
};

type Blockers = (repo: string, n: number) => Promise<{ repo: string; number: number }[]>;

/**
 * The PRs that PR `n` waits on, through any number of steps, so none of them can wait on it.
 * @req FR:reactor/actions/blocks.cycle
 */
async function waitsOnAll(direct: Blockers, repo: string, n: number): Promise<Set<string>> {
  const seen = new Set<string>();
  const next: [string, number][] = [[repo.toLowerCase(), n]];
  while (next.length) {
    for (const b of await direct(...next.pop()!)) {
      const id = `${b.repo}#${b.number}`;
      if (seen.has(id)) continue;
      seen.add(id);
      next.push([b.repo, b.number]);
    }
  }
  return seen;
}

/** The open PRs of each repo, and what each PR waits on by its base branch, its body lines, and the native list of GitHub, each read once. */
function graph(w: GitHubWriter, repo: string): { open(repo: string): Promise<OpenPr[]>; direct: Blockers } {
  const lists = new Map<string, Promise<OpenPr[]>>();
  const open = (r: string): Promise<OpenPr[]> => {
    const id = r.toLowerCase();
    // Another repo that cannot be read adds no edge; the repo of the PR must read.
    if (!lists.has(id)) lists.set(id, id === repo.toLowerCase() ? w.openPrs(repo) : w.openPrs(r).catch(() => []));
    return lists.get(id)!;
  };
  const edges = new Map<string, ReturnType<Blockers>>();
  const direct: Blockers = (r, n) => {
    const id = `${r.toLowerCase()}#${n}`;
    if (!edges.has(id)) edges.set(id, (async () => {
      const list = await open(r);
      const pr = list.find((p) => p.number === n);
      // A closed PR holds nothing back.
      return pr ? [...stackBlockers(pr, list), ...bodyBlockers(pr.body, pr.repo, n), ...(await w.blockedBy(r, n))] : [];
    })());
    return edges.get(id)!;
  };
  return { open, direct };
}

/** @req FR:reactor/actions/blocks.list */
async function readChoices(w: GitHubWriter, repo: string, n: number, way: BlockWay): Promise<BlockChoices> {
  const { open, direct } = graph(w, repo);
  const all = await open(repo);
  const self = all.find((p) => p.number === n);
  if (!self) throw new ActionError(409, 'This PR is not open.');
  const id = (x: number) => `${repo.toLowerCase()}#${x}`;
  // What the PR waits on already: none of them can wait on it.
  const before = way === 'blocks' ? await waitsOnAll(direct, repo, n) : undefined;
  const choices: BlockChoice[] = [];
  await pool(all.filter((p) => p.number !== n), 6, async (p) => {
    // The PR whose body holds the line, and the PR it names.
    const [waiting, blocker] = way === 'blocks' ? [p, self] : [self, p];
    const stacked = stackBlockers(waiting, all).some((b) => b.number === blocker.number);
    const named = bodyBlockers(waiting.body, waiting.repo, waiting.number).some((b) => b.number === blocker.number && b.repo === repo.toLowerCase());
    const waits = stacked || named;
    const cycle = async () => (before ? before.has(id(p.number)) : (await waitsOnAll(direct, repo, p.number)).has(id(n)));
    const locked = stacked ? 'stack' as const : named && removeDependsOn(waiting.body, waiting.repo, waiting.number, blocker.number).locked ? 'text' as const : !waits && (await cycle()) ? 'cycle' as const : undefined;
    choices.push({ number: p.number, title: p.title, waits, ...(locked ? { locked } : {}), ...(self.milestone && p.milestone === self.milestone ? { inMilestone: true } : {}) });
  });
  return { choices: choices.sort((a, b) => a.number - b.number), ...(self.milestone ? { milestone: self.milestone } : {}) };
}

const REFUSED: Record<NonNullable<BlockChoice['locked']>, string> = {
  cycle: 'would make a loop of PRs that wait on each other',
  stack: 'waits because of its branch. Change its base branch on GitHub',
  text: 'has other text on its dependency line. Edit it on GitHub',
};

const count = (n: number) => `${n} PR${n === 1 ? '' : 's'}`;

export function createPrEdits({ signedIn, reread, label, locked }: PrEditDeps): PrEdits {
  return {
    // @req FR:reactor/actions/milestone.list
    async milestones(repo) {
      if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repo)) throw new ActionError(400, 'That is not a repo.');
      try { return await (await signedIn()).openMilestones(repo); } catch (e) { throw plain(e); }
    },
    /**
     * @req FR:reactor/actions/milestone.set
     * @req FR:reactor/actions/milestone.create
     * @req FR:reactor/actions/milestone.create.partial
     */
    async setMilestone(key, body) {
      const [repo, n] = split(key);
      const b = (body ?? {}) as { number?: unknown; title?: unknown; dueOn?: unknown };
      const title = typeof b.title === 'string' ? b.title.trim() : '';
      const dueOn = typeof b.dueOn === 'string' && b.dueOn ? b.dueOn : undefined;
      const pick = b.number === null || (Number.isInteger(b.number) && (b.number as number) > 0) ? (b.number as number | null) : undefined;
      if (pick === undefined && !title) throw new ActionError(400, 'Pick a milestone or give a title.');
      if (dueOn && (!/^\d{4}-\d{2}-\d{2}$/.test(dueOn) || Number.isNaN(Date.parse(dueOn)))) throw new ActionError(400, 'That is not a date.');
      const at = label(key);
      return locked(key, async () => {
        const w = await signedIn();
        try {
          if (pick === null) {
            await w.setMilestone(repo, n, null);
            await reread(key);
            return { message: `Removed the milestone of ${at}.` };
          }
          if (pick !== undefined) {
            const name = (await w.openMilestones(repo)).find((m) => m.number === pick)?.title;
            if (!name) throw new ActionError(409, 'That milestone is not open.');
            await w.setMilestone(repo, n, pick);
            await reread(key);
            return { message: `Set the milestone of ${at} to ${name}.` };
          }
          const made = await w.createMilestone(repo, title, dueOn);
          try { await w.setMilestone(repo, n, made.number); } catch (e) { throw new ActionError(502, `Created milestone ${made.title}, but could not set it on ${at}. ${why(e)}`); }
          await reread(key);
          return { message: `Created milestone ${made.title} and set it on ${at}.` };
        } catch (e) { throw plain(e); }
      });
    },
    async blockChoices(key, way = 'blocks') {
      const [repo, n] = split(key);
      try { return await readChoices(await signedIn(), repo, n, way); } catch (e) { throw plain(e); }
    },
    /**
     * @req FR:reactor/actions/blocks.line
     * @req FR:reactor/actions/blocks.cycle
     * @req FR:reactor/actions/blocks.partial
     * @req FR:reactor/actions/blocks.click
     */
    async setBlocks(key, body, way = 'blocks') {
      const [repo, n] = split(key);
      const b = (body ?? {}) as { add?: unknown; remove?: unknown };
      const add = nums(b.add);
      const remove = nums(b.remove);
      const at = label(key);
      const other = (x: number) => label(`${repo}#${x}`);
      return locked(key, async () => {
        const w = await signedIn();
        let choices: BlockChoice[];
        try { ({ choices } = await readChoices(w, repo, n, way)); } catch (e) { throw plain(e); }
        // The whole save is checked before the first write. @req FR:reactor/actions/blocks.cycle
        const edits = [...add.map((x) => ({ x, on: true })), ...remove.map((x) => ({ x, on: false }))].filter(({ x, on }) => {
          const c = choices.find((y) => y.number === x);
          if (!c) { if (!on) return false; throw new ActionError(409, `${other(x)} is not open.`); }
          if (c.waits === on) return false;
          if (c.locked) throw new ActionError(409, `${other(x)} ${REFUSED[c.locked]}.`);
          return true;
        });
        const changed: number[] = [];
        const failed: string[] = [];
        if (way === 'blockedBy') {
          // Every line is in the body of this PR, so one write saves them all.
          try {
            if (edits.length && (await w.editDependsOn(repo, n, edits.filter((e) => e.on).map((e) => e.x), edits.filter((e) => !e.on).map((e) => e.x)))) changed.push(...edits.map((e) => e.x));
          } catch (e) { throw plain(e); }
          if (changed.length) await reread(key);
        } else {
          for (const { x, on } of edits) {
            try { if (await w.editDependsOn(repo, x, on ? [n] : [], on ? [] : [n])) changed.push(x); } catch (e) { failed.push(`Could not change ${other(x)}: ${why(e)}`); }
          }
          for (const x of changed) await reread(`${repo}#${x}`);
        }
        // @req FR:reactor/actions/blocks.partial
        if (failed.length) throw new ActionError(502, `${changed.length ? `Saved ${changed.length} change${changed.length === 1 ? '' : 's'}. ` : ''}${failed.join(' ')}`);
        const added = edits.filter((e) => e.on && changed.includes(e.x)).length;
        const dropped = changed.length - added;
        const said = (way === 'blockedBy'
          ? [added ? `${at} now waits on ${count(added)}.` : '', dropped ? `${at} no longer waits on ${count(dropped)}.` : '']
          : [added ? `${count(added)} now ${added === 1 ? 'waits' : 'wait'} on ${at}.` : '', dropped ? `${count(dropped)} no longer ${dropped === 1 ? 'waits' : 'wait'} on ${at}.` : '']
        ).filter(Boolean).join(' ');
        return { message: said || `Nothing changed on ${at}.`, changed };
      });
    },
  };
}
