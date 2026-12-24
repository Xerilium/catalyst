import fs from 'fs';
import path from 'path';

describe('competitive-analysis.md template validation', () => {
  const templatePath = path.join(__dirname, '../../src/resources/templates/specs/competitive-analysis.md');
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

  // @req FR:product-context/competitive.sourced
  describe('FR:competitive.sourced: Sourcing requirements', () => {
    it('should require a Sources line on every competitor entry', () => {
      expect(content).toMatch(/\*\*Sources:\*\*/);
    });

    it('should define `not yet researched` as the unsourced default', () => {
      expect(content).toMatch(/not yet researched/);
    });

    it('should forbid inventing sentiment, pricing, or scale', () => {
      expect(content).toMatch(/Never invent Customer Sentiment, pricing, or scale/i);
    });

    it('should require primary sources gathered before writing', () => {
      expect(content).toMatch(/Research before writing/i);
      expect(content).toMatch(/Model recall is not a source/i);
    });
  });

  // @req FR:product-context/competitive.freshness
  describe('FR:competitive.freshness: Staleness tracking', () => {
    it('should carry a dated full-sweep marker with a staleness window', () => {
      expect(content).toMatch(/\*\*Last full sweep: \{sweep-date\}\.\*\*/);
      expect(content).toMatch(/\{staleness-window\}/);
    });

    it('should carry a per-entry Reviewed date', () => {
      expect(content).toMatch(/_Reviewed: \{review-date\}/);
    });

    it('should require inline dates on figures and releases', () => {
      expect(content).toMatch(/Date every figure, ranking, and named release inline/i);
    });

    it('should instruct re-sweeping when past the staleness window', () => {
      expect(content).toMatch(/Re-sweep on cadence/i);
    });
  });

  // @req FR:product-context/competitive.decisions
  describe('FR:competitive.decisions: Research/interpretation separation and owner gating', () => {
    it('should state that vendor entries hold no conclusions', () => {
      expect(content).toMatch(/durable research/i);
      expect(content).toMatch(/Conclusions live in the document that drew them/i);
    });

    it('should mark each owner-decision section with a status', () => {
      const ownerSections = ['## Should We Build This?', '## Revolutionary Differentiation', '## Recommended Positioning'];
      ownerSections.forEach(heading => {
        const section = content.split(heading)[1]?.split(/\n## /)[0] || '';
        expect(section).toMatch(/Status: \{decision-status\}/);
      });
    });

    it('should default owner decisions to unconfirmed', () => {
      expect(content).toMatch(/Status: unconfirmed AI proposal/);
      expect(content).toMatch(/Status: owner-confirmed YYYY-MM-DD/);
    });
  });

  // @req FR:product-context/competitive.rules
  describe('FR:competitive.rules: Durable evidence rules', () => {
    it('should include an Evidence rules section', () => {
      expect(content).toMatch(/^## Evidence rules/m);
    });

    it('should keep evidence rules as body content, not an instruction block', () => {
      const section = content.split('## Evidence rules')[1] || '';
      expect(section.length).toBeGreaterThan(0);
      expect(section).not.toMatch(/> \[INSTRUCTIONS\]/);
    });

    it('should survive instruction stripping', () => {
      const stripped = content.replace(/^> .*$/gm, '');
      expect(stripped).toMatch(/^## Evidence rules/m);
      expect(stripped).toMatch(/Never invent Customer Sentiment/);
      expect(stripped).toMatch(/\*\*Last full sweep: \{sweep-date\}\.\*\*/);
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
