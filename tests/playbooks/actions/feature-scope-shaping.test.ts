import fs from 'fs';
import path from 'path';

describe('feature-scope action shaping step', () => {
  const content = fs.readFileSync(
    path.join(__dirname, '../../../src/resources/playbooks/actions/feature-scope.md'),
    'utf-8'
  );

  // @req FR:feature-context/shaping.guidance.scope
  it('directs IDs, purpose, folders, and defining only what is needed now', () => {
    expect(content).toMatch(/\{area\}-\{subject\}/);
    expect(content).toMatch(/One distinct purpose/);
    expect(content).toMatch(/folder of features/);
    expect(content).toMatch(/only what is needed now/);
  });
});
