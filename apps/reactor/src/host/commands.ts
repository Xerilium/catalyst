/**
 * The commands and skills the owner has, found by name: user commands, user skills, and the skills and commands of installed plugins.
 * It reads folder and file names only, never a file body.
 */
import { readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface CommandsApi { list(): string[] }

const dirs = (p: string): string[] => { try { return readdirSync(p).filter((n) => { try { return statSync(join(p, n)).isDirectory(); } catch { return false; } }); } catch { return []; } };
const files = (p: string): string[] => { try { return readdirSync(p); } catch { return []; } };
const isMd = (n: string) => n.endsWith('.md') && !n.startsWith('.');
const skillsIn = (root: string, prefix: string): string[] => dirs(root).filter((d) => files(join(root, d)).includes('SKILL.md')).map((d) => `/${prefix}${d}`);
const commandsIn = (root: string, prefix: string): string[] => files(root).filter(isMd).map((f) => `/${prefix}${f.slice(0, -3)}`);

/**
 * @req FR:reactor/app/host.commands
 */
export function createCommands({ env = process.env, home = homedir() }: { env?: NodeJS.ProcessEnv; home?: string } = {}): CommandsApi {
  const root = env.CLAUDE_CONFIG_DIR || join(home, '.claude');
  return {
    list() {
      const out = [...commandsIn(join(root, 'commands'), ''), ...skillsIn(join(root, 'skills'), '')];
      // plugins/cache/{marketplace}/{plugin}/{version}: the newest version name that sorts last is enough for a list of names.
      const cache = join(root, 'plugins', 'cache');
      for (const market of dirs(cache)) for (const plugin of dirs(join(cache, market))) {
        const version = dirs(join(cache, market, plugin)).sort().at(-1);
        if (!version) continue;
        const base = join(cache, market, plugin, version);
        out.push(...skillsIn(join(base, 'skills'), `${plugin}:`), ...commandsIn(join(base, 'commands'), `${plugin}:`));
      }
      return [...new Set(out)].sort((a, b) => a.localeCompare(b));
    },
  };
}
