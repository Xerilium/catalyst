import * as fs from "fs";
import * as path from "path";

/**
 * Removes the compiled output that `tsc` writes beside each source file. A later
 * `tsx` run loads a stale `.js` in place of its `.ts`.
 * @req FR:devops-build/build.clean.compiled
 */
export function removeCompiled(dir: string): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      removeCompiled(file);
      continue;
    }
    const stem = /^(.*?)(\.d\.ts|\.d\.ts\.map|\.js|\.js\.map)$/.exec(file)?.[1];
    if (stem && (fs.existsSync(`${stem}.ts`) || fs.existsSync(`${stem}.tsx`))) {
      fs.rmSync(file);
    }
  }
}
