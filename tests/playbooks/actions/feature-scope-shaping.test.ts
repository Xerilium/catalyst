import fs from 'fs';
import path from 'path';

describe('feature-scope action shaping step', () => {
  const content = fs.readFileSync(
    path.join(__dirname, '../../../src/resources/playbooks/actions/feature-scope.md'),
    'utf-8'
  );

  // @req FR:feature-context/spec.shaping.id
  // @req FR:feature-context/spec.shaping.id.area
  // @req FR:feature-context/spec.shaping.id.reuse
  it('directs one-word IDs, nesting by area, and reusing an area folder', () => {
    expect(content).toMatch(/ID is generally one clear word/);
    expect(content).toMatch(/nest in that area's folder/);
    expect(content).toMatch(/reuse an existing area folder/);
  });

  // @req FR:feature-context/spec.shaping.purpose
  // @req FR:feature-context/spec.shaping.purpose.split
  // @req FR:feature-context/spec.shaping.purpose.narrow
  it('splits by purpose and scopes below a whole area', () => {
    expect(content).toMatch(/One distinct purpose/);
    expect(content).toMatch(/each distinct purpose is its own feature/);
    expect(content).toMatch(/no feature covers every capability of its area folder/);
  });

  // @req FR:feature-context/spec.shaping.now
  // @req FR:feature-context/spec.shaping.now.no-guess
  // @req FR:feature-context/spec.shaping.now.waves
  it('directs defining only what is needed now, no guessing, and wave-only detail', () => {
    expect(content).toMatch(/only what is needed now/);
    expect(content).toMatch(/do not guess/);
    expect(content).toMatch(/a wave defines only what its goal needs/);
  });

  // @req FR:feature-context/spec.shaping.principles
  it('directs whole-product principles to .xe/product.md', () => {
    expect(content).toMatch(/Whole-product principles go in `\.xe\/product\.md`/);
  });

  // @req FR:feature-context/spec.shaping.end-state
  it('directs specs to carry only the current end state', () => {
    expect(content).toMatch(/Specs describe the current end state/);
  });

  // @req FR:feature-context/spec.shaping.interfaces
  // @req FR:feature-context/spec.shaping.interfaces.isolated
  it('directs scenarios to own their interfaces without imposing on other scenarios', () => {
    expect(content).toMatch(/Each scenario owns its interfaces/);
    expect(content).toMatch(/no FR imposes a requirement on another scenario/);
  });
});
