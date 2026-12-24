/**
 * Launch overrides: `REACTOR_TORI` and `REACTOR_AUTO_SWEEP` set a switch for one launch.
 * They sit over the saved settings and never write them; a change of that setting by the owner ends the override.
 * @req FR:reactor/tori/run.launch
 */
const SWITCHES = [
  { env: 'REACTOR_TORI', key: 'tori.fix' },
  { env: 'REACTOR_AUTO_SWEEP', key: 'queue.agent.auto' },
] as const;

const parse = (v: string | undefined): 'true' | 'false' | undefined => {
  const s = (v ?? '').trim().toLowerCase();
  return /^(on|true|1|yes)$/.test(s) ? 'true' : /^(off|false|0|no)$/.test(s) ? 'false' : undefined;
};

export interface Launch {
  /** The settings with the open overrides on top. */
  apply(values: Record<string, string>): Record<string, string>;
  /** The owner changed these settings: their overrides end. */
  changed(keys: string[]): void;
  /** True while Auto-sweep is forced on for this launch. */
  autoOn(): boolean;
}

export function createLaunch(env: NodeJS.ProcessEnv): Launch {
  const open = new Map<string, string>();
  for (const s of SWITCHES) { const v = parse(env[s.env]); if (v) open.set(s.key, v); }
  return {
    apply: (values) => (open.size ? { ...values, ...Object.fromEntries(open) } : values),
    changed: (keys) => { for (const k of keys) open.delete(k); },
    autoOn: () => open.get('queue.agent.auto') === 'true',
  };
}
