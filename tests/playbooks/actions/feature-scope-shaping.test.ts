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

  // @req FR:feature-context/shaping.id.area.reuse
  it('directs reusing an existing area', () => {
    expect(content).toMatch(/reuse an existing area/);
  });

  // @req FR:feature-context/shaping.principles
  it('directs whole-product principles to .xe/product.md', () => {
    expect(content).toMatch(/Whole-product principles go in `\.xe\/product\.md`/);
  });

  // @req FR:feature-context/shaping.end-state
  it('directs specs to carry only the current end state', () => {
    expect(content).toMatch(/Specs describe the current end state/);
    expect(content).toMatch(/roadmap order lives only in the blueprint/);
  });

  // @req FR:feature-context/shaping.end-state.order
  it('keeps roadmap order in the blueprint only', () => {
    expect(content).toMatch(/roadmap order lives only in the blueprint/);
  });

  // @req FR:feature-context/shaping.id.subject
  it('names the ID subject as the feature purpose', () => {
    expect(content).toMatch(/\{area\}-\{subject\}/);
  });

  // @req FR:feature-context/shaping.purpose.split
  // @req FR:feature-context/shaping.purpose.narrow
  it('splits by purpose and scopes below a whole area', () => {
    expect(content).toMatch(/split by purpose, not by layer/);
    expect(content).toMatch(/no feature that covers a whole area/);
  });

  // @req FR:feature-context/shaping.now.no-guess
  // @req FR:feature-context/shaping.now.waves
  it('directs no guessing and wave-only detail', () => {
    expect(content).toMatch(/do not guess/);
    expect(content).toMatch(/a wave defines only what its goal needs/);
  });

  // @req FR:feature-context/shaping.id.single
  it('allows a single-word ID when the area holds one feature', () => {
    expect(content).toMatch(/a single word is fine when its area holds one feature/);
  });
});
