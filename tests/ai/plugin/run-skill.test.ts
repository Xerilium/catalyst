/**
 * @req FR:ai-plugin/skills.run-structure
 * @req FR:ai-plugin/skills.run-structure.inputs
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { fileURLToPath as toFilePath } from 'url';
const TEST_DIR = toFilePath(new URL('.', import.meta.url)).replace(/[\\/]$/, '');

describe('run skill', () => {
  const content = readFileSync(
    join(TEST_DIR, '../../../src/resources/ai-plugin/skills/run.md'),
    'utf-8'
  );

  // @req FR:ai-plugin/skills.run-structure
  // @req FR:ai-plugin/skills.run-structure.inputs
  it('does not describe numbered H2 playbook steps (playbooks use phase/step sections)', () => {
    expect(content).not.toMatch(/numbered H2/i);
  });

  // @req FR:ai-plugin/skills.run-structure
  // @req FR:ai-plugin/skills.run-structure.inputs
  it('does not map to inputs no playbook declares', () => {
    expect(content).not.toContain('feature-description');
    expect(content).not.toMatch(/\(.*execution-mode.*\)/);
  });
});
