import fs from 'fs';
import path from 'path';
import { fileURLToPath as toFilePath } from 'url';
const TEST_DIR = toFilePath(new URL('.', import.meta.url)).replace(/[\\/]$/, '');

describe('competitive-analysis.md template validation', () => {
  const templatePath = path.join(TEST_DIR, '../../src/resources/templates/specs/competitive-analysis.md');
  let content: string;

  beforeAll(() => {
    content = fs.readFileSync(templatePath, 'utf-8');
  });

  // @req FR:product-context/competitive.template
  it('should exist at the template path declared by FR:competitive.template', () => {
    expect(fs.existsSync(templatePath)).toBe(true);
  });

  // @req FR:product-context/competitive.template
  describe('FR:competitive.template: Template standard compliance', () => {
    it('should use {placeholder-name} kebab-case format if placeholders exist', () => {
      const placeholders = content.match(/\{[^}]+\}/g) || [];
      placeholders.forEach(placeholder => {
        const inner = placeholder.slice(1, -1);
        expect(inner).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      });
    });

    it('should use > [INSTRUCTIONS] prefix for guidance', () => {
      expect(content).toMatch(/> \[INSTRUCTIONS\]/);
    });

    it('should have clear heading hierarchy (H1, H2, H3)', () => {
      expect(content).toMatch(/^# Competitive Analysis/m);
      expect(content).toMatch(/^## /m);
      expect(content).toMatch(/^### /m);
    });
  });

  // @req FR:product-context/competitive.assessment
  describe('FR:competitive.assessment: Should We Build This? section', () => {
    it('should include Should We Build This? section', () => {
      expect(content).toMatch(/^## Should We Build This\?/m);
    });

    const requiredElements = [
      'Problem severity',
      'demand',
      'Team',
      'risks',
      'Go/no-go',
    ];

    requiredElements.forEach(element => {
      it(`should address ${element}`, () => {
        const section = content.split('## Should We Build This?')[1]?.split('##')[0] || '';
        expect(section).toMatch(new RegExp(element, 'i'));
      });
    });
  });

  // @req FR:product-context/competitive.landscape
  describe('FR:competitive.landscape: Competitive Landscape section', () => {
    it('should include Competitive Landscape section', () => {
      expect(content).toMatch(/^## Competitive Landscape/m);
    });

    it('should have competitor template with strengths', () => {
      expect(content).toMatch(/\*\*Strengths:\*\*/);
    });

    it('should have competitor template with weaknesses', () => {
      expect(content).toMatch(/\*\*Weaknesses:\*\*/);
    });

    it('should have competitor template with customer sentiment', () => {
      expect(content).toMatch(/\*\*Customer Sentiment:\*\*/);
    });
  });

  // @req FR:product-context/competitive.tablestakes
  describe('FR:competitive.tablestakes: Table-Stakes Features section', () => {
    it('should include Table-Stakes Features section', () => {
      expect(content).toMatch(/^## Table-Stakes Features/m);
    });

    it('should have instruction about competing', () => {
      const section = content.split('## Table-Stakes Features')[1]?.split('##')[0] || '';
      expect(section).toMatch(/compete/i);
    });
  });

  // @req FR:product-context/competitive.differentiation
  describe('FR:competitive.differentiation: Revolutionary Differentiation section', () => {
    it('should include Revolutionary Differentiation section', () => {
      expect(content).toMatch(/^## Revolutionary Differentiation/m);
    });

    it('should have instruction about 10x better', () => {
      const section = content.split('## Revolutionary Differentiation')[1]?.split('##')[0] || '';
      expect(section).toMatch(/10x better/i);
    });

    it('should emphasize bold innovation', () => {
      const section = content.split('## Revolutionary Differentiation')[1]?.split('##')[0] || '';
      expect(section).toMatch(/bold|game-changing|revolutionary/i);
    });
  });

  // @req FR:product-context/competitive.positioning
  describe('FR:competitive.positioning: Recommended Positioning section', () => {
    it('should include Recommended Positioning section', () => {
      expect(content).toMatch(/^## Recommended Positioning/m);
    });

    it('should include Target Segment', () => {
      expect(content).toMatch(/\*\*Target Segment\*\*/);
    });

    it('should include Positioning', () => {
      expect(content).toMatch(/\*\*Positioning\*\*/);
    });

    it('should include Key Message', () => {
      expect(content).toMatch(/\*\*Key Message\*\*/);
    });
  });

  // @req FR:product-context/competitive.optimized
  describe('FR:competitive.optimized: Token optimization', () => {
    it('should have concise instructions', () => {
      const instructions = content.match(/> \[INSTRUCTIONS\][^]*?(?=\n\n|$)/g) || [];
      instructions.forEach(instruction => {
        // Each instruction block should be under 400 characters for product templates
        expect(instruction.length).toBeLessThan(400);
      });
    });

    it('should emphasize honesty and revolutionary thinking', () => {
      expect(content).toMatch(/brutally honest|revolutionary|10x better/i);
    });
  });
});
