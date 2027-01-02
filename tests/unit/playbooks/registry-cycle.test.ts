/**
 * The provider statically imports the generated catalogs, which import the
 * action and loader classes, some of which import the provider back. Any one of
 * those modules may load first.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const SRC = fileURLToPath(new URL('../../../src/playbooks', import.meta.url));
const modules = ['actions', 'engine', 'registry', 'types', 'yaml'].flatMap((dir) =>
  fs
    .readdirSync(path.join(SRC, dir), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.d.ts'))
    .map((file) => path.join(dir, file)),
);

describe('playbook module cycles', () => {
  /** @req FR:devops-build/build.compile.esm */
  it.each(modules)('loads %s first', async (file) => {
    vi.resetModules();
    await expect(import(path.join(SRC, file))).resolves.toBeDefined();
  });
});
