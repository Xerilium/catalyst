/**
 * The one AI call of Tori: `claude -p` with no tools.
 * It gets the environment of a run, so it never holds a GitHub or registry token. It needs none: it reads only the text it is given.
 * @req FR:reactor/tori/run.cost
 */
import { execTool } from '../proc';
import { runEnv } from '../driver/safety';
import { TORI_REPLY_MS } from '../limits';

type Exec = (cmd: string, args: string[], o: { env: NodeJS.ProcessEnv; timeout: number }) => Promise<{ code: number; out: string }>;

export function claudeComplete(env: NodeJS.ProcessEnv = process.env, exec: Exec = execTool): (prompt: string, model: string) => Promise<string> {
  return async (prompt, model) => {
    const r = await exec('claude', ['-p', '--name', 'Catalyst-Reactor-Tori', '--model', model, '--tools', '', '--permission-mode', 'default', prompt], { env: runEnv(env), timeout: TORI_REPLY_MS });
    return r.code === 0 ? r.out : '';
  };
}
