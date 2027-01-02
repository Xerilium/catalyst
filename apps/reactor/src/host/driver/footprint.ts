/**
 * The footprint of each process on macOS: the memory that only the process uses. The working set that Electron reports
 * also counts the shared framework pages that the system maps from files, so it reads several times higher than what the app costs.
 * @req FR:reactor/sweep-driver/memory.footprint
 */
const UNIT: Record<string, number> = { B: 1 / 1048576, KB: 1 / 1024, MB: 1, GB: 1024 };

/** Reads the lines `Name [pid]: 64-bit    Footprint: 152 MB` of the `footprint` tool; the answer is MB by pid. */
export function parseFootprint(out: string): Map<number, number> {
  const m = new Map<number, number>();
  for (const line of out.split('\n')) {
    const x = /\[(\d+)\]:.*Footprint:\s*([\d.]+)\s*(B|KB|MB|GB)\b/.exec(line);
    if (x) m.set(Number(x[1]), Math.round(Number(x[2]) * UNIT[x[3]!]! * 10) / 10);
  }
  return m;
}

/** Reads the footprint of some pids; empty where the tool is missing or fails. */
export async function readFootprint(pids: number[], run: (cmd: string, args: string[]) => Promise<{ code: number; out: string }>): Promise<Map<number, number>> {
  if (!pids.length) return new Map();
  try {
    const r = await run('footprint', pids.map(String));
    return parseFootprint(r.out);
  } catch { return new Map(); }
}
