/**
 * The cloud file: the sessions Reactor started and still tracks, and the last cloud check of each repo.
 * It lets a restart track a session again in place of a second start.
 */
import { readJsonFile } from '../atomic';
import { readFileSync } from 'node:fs';
import { writeAtomic } from '../actions';
import { reactorPath } from '../userdir';

/** A session Reactor started for one request. */
export interface CloudSession {
  /** The request id. */
  request: string;
  /** The id in the run line the session writes. */
  line: string;
  /** The id of the registry run that tracks it now. */
  run: string;
  key: string;
  url: string;
  at: string;
  /** True after the wait for a result ended with none. */
  waiting?: boolean;
}

/** The last cloud check of a repo. */
export interface RepoCheck {
  state: 'checking' | 'pass' | 'fail';
  at: string;
  reason?: string;
  url?: string;
}

export interface CloudState { sessions: CloudSession[]; repos: Record<string, RepoCheck> }

export interface CloudStore {
  get(): CloudState;
  session(request: string): CloudSession | undefined;
  byRun(run: string): CloudSession | undefined;
  put(s: CloudSession): void;
  drop(request: string): void;
  repo(repo: string): RepoCheck | undefined;
  setRepo(repo: string, c: RepoCheck): void;
}

/** `~/.xe/reactor/cloud.json`. @req FR:reactor/sweep-driver/cloud.start.once */
export const cloudFile = (): string => reactorPath('cloud.json');

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;

/**
 * @req FR:reactor/sweep-driver/cloud.start.once
 * @req FR:reactor/sweep-driver/cloud.validate.keep
 */
export function createCloudStore(file: string = cloudFile()): CloudStore {
  let state: CloudState = { sessions: [], repos: {} };
  try {
    const x: unknown = readJsonFile(file);
    if (isObj(x)) state = { sessions: Array.isArray(x.sessions) ? (x.sessions as CloudSession[]).filter((s) => isObj(s) && typeof s.request === 'string' && typeof s.url === 'string') : [], repos: isObj(x.repos) ? (x.repos as Record<string, RepoCheck>) : {} };
  } catch { /* no file yet, or a bad one */ }
  const save = () => { try { writeAtomic(file, { v: 1, ...state }); } catch { /* a file that cannot be saved never stops a run */ } };
  const k = (repo: string) => repo.toLowerCase();
  return {
    get: () => ({ sessions: state.sessions.map((s) => ({ ...s })), repos: { ...state.repos } }),
    session: (request) => state.sessions.find((s) => s.request === request),
    byRun: (run) => state.sessions.find((s) => s.run === run),
    put(s) { state.sessions = [...state.sessions.filter((x) => x.request !== s.request), s]; save(); },
    drop(request) { const n = state.sessions.length; state.sessions = state.sessions.filter((x) => x.request !== request); if (n !== state.sessions.length) save(); },
    repo: (repo) => state.repos[k(repo)],
    setRepo(repo, c) { state.repos = { ...state.repos, [k(repo)]: c }; save(); },
  };
}
