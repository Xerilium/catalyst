/** Registered checkouts, stored in `~/.config/catalyst/schedule.json`. */

import * as fs from 'fs';
import * as path from 'path';

export class Registry {
  constructor(private readonly file: string) {}

  roots(): string[] {
    try {
      const doc = JSON.parse(fs.readFileSync(this.file, 'utf8')) as { roots?: unknown };
      return Array.isArray(doc.roots) ? doc.roots.filter((r): r is string => typeof r === 'string') : [];
    } catch { return []; }
  }

  private save(roots: string[]): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify({ roots }, null, 2) + '\n');
  }

  /**
   * @req FR:playbook-triggers/install.register
   */
  add(root: string): void {
    const roots = this.roots();
    if (!roots.includes(root)) { this.save([...roots, root]); }
  }

  /**
   * @req FR:playbook-triggers/install.uninstall
   */
  remove(root: string): void {
    this.save(this.roots().filter((r) => r !== root));
  }

  /**
   * @req FR:playbook-triggers/install.uninstall.all
   */
  clear(): void {
    this.save([]);
  }
}
