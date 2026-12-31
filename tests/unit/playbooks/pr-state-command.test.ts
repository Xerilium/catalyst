/**
 * The `catalyst pr state` command, run through the real engine against a fake GitHub
 */
import { execFileSync, execSync } from 'child_process';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { Engine } from '../../../src/playbooks/engine/engine';
import { PlaybookProvider } from '../../../src/playbooks/registry/playbook-provider';
import { StatePersistence } from '../../../src/playbooks/persistence/state-persistence';
import { emptyState, parseBody, renderBody } from '../../../src/pr-state/format';

jest.mock('child_process', () => ({ ...jest.requireActual('child_process'), execSync: jest.fn(), execFileSync: jest.fn() }));
const gh = execFileSync as jest.MockedFunction<typeof execFileSync>;
const shell = execSync as jest.MockedFunction<typeof execSync>;

const COMMAND = path.join(__dirname, '../../../src/resources/cli-commands/pr/state.yaml');

let runsDir: string;
let calls: string[];
let body: string | undefined;

beforeEach(() => {
  runsDir = mkdtempSync(path.join(tmpdir(), 'pr-state-'));
  calls = [];
  body = undefined;
  gh.mockReset();
  shell.mockReset();
  gh.mockImplementation(((_file: string, args: string[], opts?: { input?: string }) => {
    const a = args.join(' ');
    calls.push(a);
    const c = () => ({
      id: 9, body, author_association: 'OWNER', user: { login: 'me', type: 'User' },
      created_at: '2026-01-01T00:00:00Z', updated_at: 'u', html_url: 'https://github.com/o/r/pull/3#issuecomment-9',
    });
    if (a.endsWith('--jq .state')) { return 'open'; }
    if (a.includes('/comments --paginate --slurp')) { return JSON.stringify([body ? [c()] : []]); }
    if (a.includes('-X POST') || a.includes('-X PATCH')) {
      body = JSON.parse(opts!.input!).body;
      return JSON.stringify(c());
    }
    if (a.includes('issues/comments/9')) { return JSON.stringify(c()); }
    throw new Error(`unexpected gh call: ${a}`);
  }) as never);
});
afterEach(() => rmSync(runsDir, { recursive: true, force: true }));

const run = async (inputs: Record<string, unknown>) => {
  const playbook = await PlaybookProvider.getInstance().loadPlaybook(COMMAND);
  return new Engine(undefined, new StatePersistence(runsDir)).run(playbook, inputs);
};

describe('pr state command', () => {
  // @req FR:cli-pr/state.read
  // @req FR:pull-request-workflow/state.plain
  it('reads the state as JSON with only the GitHub API', async () => {
    body = renderBody({ ...emptyState(), rev: 2, decisions: [{ id: 'd', text: 'D' }] });
    const result = await run({ 'pr-number': 3, repository: 'o/r' });
    expect(result.status).toBe('completed');
    const out = result.outputs?.result as { state: { rev: number }; id: number };
    expect(out.state.rev).toBe(2);
    expect(out.id).toBe(9);
    expect(calls.some((c) => c.includes('-X'))).toBe(false);
    expect(shell).not.toHaveBeenCalled();
  });

  // @req FR:cli-pr/state.write
  it('merges a JSON patch and writes it', async () => {
    const result = await run({ 'pr-number': 3, repository: 'o/r', patch: '{"followUps":[{"id":"f","text":"Docs"}]}' });
    expect(result.status).toBe('completed');
    expect((result.outputs?.result as { changed: boolean }).changed).toBe(true);
    expect(parseBody(body!)!.state.followUps).toEqual([{ id: 'f', text: 'Docs' }]);
  });

  // @req FR:cli-pr/state.write
  // @req FR:playbook-actions-git/github-pr-state-set.close
  it('closes the state with a closed status patch', async () => {
    body = renderBody(emptyState());
    const result = await run({ 'pr-number': 3, repository: 'o/r', patch: '{"status":"closed"}' });
    expect(result.status).toBe('completed');
    expect(parseBody(body!)!.state.status).toBe('closed');
  });
});
