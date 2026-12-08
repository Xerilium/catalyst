import fs from 'fs';
import path from 'path';

describe('product.md template validation', () => {
  const templatePath = path.join(__dirname, '../../src/resources/templates/specs/product.md');
  let content: string;

  beforeAll(() => {
    content = fs.readFileSync(templatePath, 'utf-8');
  });

  // @req FR:product-context/product.template
  it('should exist at the template path declared by FR:product.template', () => {
    expect(fs.existsSync(templatePath)).toBe(true);
  });

  // @req FR:product-context/product.template
  describe('FR:product.template: Template standard compliance', () => {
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

    it('should have clear heading hierarchy (H1, H2)', () => {
      expect(content).toMatch(/^# Product Vision/m);
      expect(content).toMatch(/^## /m);
    });
  });

  // @req FR:product-context/product.purpose
  describe('FR:product.purpose: Purpose section', () => {
    it('should include Purpose section', () => {
      expect(content).toMatch(/^## Purpose/m);
    });

    it('should include instruction for product description', () => {
      const purposeSection = content.split('## Purpose')[1]?.split(/^## /m)[0] || '';
      expect(purposeSection).toMatch(/> \[INSTRUCTIONS\]/);
      expect(purposeSection).toMatch(/what it does|core value|primary benefits|product description/i);
    });
  });

  // @req FR:product-context/product.scenarios


  // @req FR:product-context/product.scenarios.no-nesting
  // @req FR:product-context/product.scenarios.id
  describe('FR:product.scenarios: Scenarios section', () => {
    it('should include Scenarios section', () => {
      expect(content).toMatch(/^## Scenarios/m);
    });

    it('should instruct scenarios to use FR IDs', () => {
      const scenariosSection = content.split('## Scenarios')[1]?.split(/^## /m)[0] || '';
      expect(scenariosSection).toMatch(/FR:\{?[a-z][^}]*\}?/i);
    });

    it('should prohibit nested MUST/SHOULD sub-requirements', () => {
      const scenariosSection = content.split('## Scenarios')[1]?.split(/^## /m)[0] || '';
      expect(scenariosSection).toMatch(/(not|no|without).*(nest|sub-requirement|MUST\/SHOULD)/i);
    });
  });

  // @req FR:product-context/product.journey
  describe('FR:product.journey: Customer Journey section', () => {
    it('should include Customer Journey section', () => {
      expect(content).toMatch(/^## Customer Journey/m);
    });

    it('should reference .xe/customer-journey.md', () => {
      const journeySection = content.split('## Customer Journey')[1]?.split(/^## /m)[0] || '';
      expect(journeySection).toMatch(/customer-journey\.md/);
    });

  });

  describe('Regression: dropped sections', () => {
    it('should NOT include Technical Requirements section', () => {
      expect(content).not.toMatch(/^## Technical Requirements/m);
    });

    it('should NOT include System Overview section (merged into Purpose)', () => {
      expect(content).not.toMatch(/^## System Overview/m);
    });

    it('should NOT include Non-Goals section (merged into Purpose)', () => {
      expect(content).not.toMatch(/^## Non-Goals/m);
    });
  });

  // @req FR:product-context/product.strategy
  describe('FR:product.strategy: Product Strategy section', () => {
    it('should include Product Strategy section', () => {
      expect(content).toMatch(/^## Product Strategy/m);
    });

    it('should have strategic priorities list', () => {
      expect(content).toMatch(/^1\. /m);
    });
  });

  // @req FR:product-context/product.principles
  describe('FR:product.principles: Design Principles section', () => {
    it('should include Design Principles section', () => {
      expect(content).toMatch(/^## Design Principles/m);
    });

    it('should have instruction for 3-5 principles', () => {
      const principlesSection = content.split('## Design Principles')[1]?.split('##')[0] || '';
      expect(principlesSection).toMatch(/3-5 non-negotiable/i);
    });

    it('should have format examples', () => {
      const principlesSection = content.split('## Design Principles')[1]?.split('##')[0] || '';
      expect(principlesSection).toMatch(/\*\*Directive statement\*\*/);
      expect(principlesSection).toMatch(/Examples:/);
    });
  });

  // @req FR:product-context/product.team
  describe('FR:product.team: Team section', () => {
    it('should include Team section', () => {
      expect(content).toMatch(/^## Team/m);
    });

    it('should include Product Manager role', () => {
      expect(content).toMatch(/Product Manager/);
    });

    it('should include Architect role', () => {
      expect(content).toMatch(/Architect/);
    });

    it('should include Engineer role', () => {
      expect(content).toMatch(/Engineer/);
    });

    it('should include AI Reviewers section', () => {
      expect(content).toMatch(/AI Reviewers/);
    });
  });

  // @req FR:product-context/product.personas
  describe('FR:product.personas: Personas section', () => {
    it('should include Personas section', () => {
      expect(content).toMatch(/^## Personas/m);
    });

    it('should define persona format', () => {
      const personasSection = content.split('## Personas')[1]?.split('##')[0] || '';
      expect(personasSection).toMatch(/\{persona-name\}/);
    });

    it('should reference feature specs using personas in scenarios', () => {
      const personasSection = content.split('## Personas')[1]?.split('##')[0] || '';
      expect(personasSection).toMatch(/scenarios/i);
    });
  });

  // Prose lines only: skip blank lines; strip markdown and instruction prefix.
  const sectionProse = (text: string, heading: string): string[] => {
    const body = text.split(new RegExp(`^## ${heading}\\n`, 'm'))[1]?.split(/^## /m)[0] || '';
    return body
      .split('\n')
      .map(line => line.replace(/^>\s*(\[INSTRUCTIONS\])?\s*/, '').replace(/^[-*]\s+/, '').replace(/[*`]/g, '').trim())
      .filter(line => line.length > 0);
  };
  const agentNames = (): string[] =>
    fs
      .readdirSync(path.join(__dirname, '../../src/resources/ai-plugin/agents'))
      .filter(f => f.endsWith('.md'))
      .map(f => f.replace(/\.md$/, ''));
  const readRendered = (): string => fs.readFileSync(path.join(__dirname, '../../.xe/product.md'), 'utf-8');

  // @req FR:product-context/product.team.humans
  describe('FR:product.team.humans: Roles are humans', () => {
    it('should state that Team roles are for humans', () => {
      expect(sectionProse(content, 'Team').join(' ')).toMatch(/roles are for humans/i);
    });
  });

  // @req FR:product-context/product.agents
  describe('FR:product.agents: AI Agents section', () => {
    it('should include AI Agents section after the Team section', () => {
      expect(content).toMatch(/^## AI Agents/m);
      expect(content.indexOf('## AI Agents')).toBeGreaterThan(content.indexOf('## Team'));
    });
  });

  // @req FR:product-context/product.agents.roster
  describe('FR:product.agents.roster: Built-in agent roster', () => {
    it('should list every built-in Catalyst agent with a one-line role', () => {
      const names = agentNames();
      expect(names.length).toBeGreaterThan(0);
      const lines = sectionProse(content, 'AI Agents');
      names.forEach(name => {
        const line = lines.find(l => l.includes('catalyst:' + name));
        expect(line).toBeDefined();
        expect(line!.split('):').slice(1).join('):').trim().length).toBeGreaterThan(10);
      });
    });
  });

  // @req FR:product-context/product.agents.fill-roles
  describe('FR:product.agents.fill-roles: Agents fill roles', () => {
    it('should state that AI agents fill the work of human-owned roles', () => {
      const agents = sectionProse(content, 'AI Agents').join(' ');
      expect(agents).toMatch(/agents fill the work of roles/i);
      expect(agents).toMatch(/humans own the roles/i);
    });
  });

  // @req FR:product-context/product.agents.rendered
  describe('FR:product.agents.rendered: Rendered product.md', () => {
    it('should include every built-in agent in this repo .xe/product.md', () => {
      const rendered = readRendered();
      expect(rendered).toMatch(/^## AI Agents/m);
      agentNames().forEach(name => expect(rendered).toContain('catalyst:' + name));
    });
  });

  // @req FR:product-context/product.ste
  describe('FR:product.ste: Simplified Technical English', () => {
    it.each(['Team', 'AI Agents'])('should keep every %s line under 20 words', heading => {
      const lines = sectionProse(content, heading);
      expect(lines.length).toBeGreaterThan(0);
      lines.forEach(line => expect(line.split(/\s+/).length).toBeLessThan(20));
    });

    it('should keep every AI Agents line in this repo .xe/product.md under 20 words', () => {
      sectionProse(readRendered(), 'AI Agents').forEach(line => expect(line.split(/\s+/).length).toBeLessThan(20));
    });
  });

  describe('FR:product.optimized: Token optimization', () => {
    // @req FR:product-context/product.optimized
    // @req NFR:product-context/cost.token-efficiency
    it('should have concise instructions', () => {
      const instructions = content.match(/> \[INSTRUCTIONS\][^]*?(?=\n\n|$)/g) || [];
      instructions.forEach(instruction => {
        // Product templates allow longer instructions for complex guidance (up to 800 chars)
        expect(instruction.length).toBeLessThan(800);
      });
    });
  });

  describe('NFR:reliability: Template reliability', () => {
    // @req NFR:product-context/reliability.syntax
    it('should use standard markdown syntax', () => {
      expect(content).toMatch(/^# /m);
      expect(content).toMatch(/^## /m);
    });

    // @req NFR:product-context/reliability.structure
    it('should have consistent heading structure', () => {
      // Product Vision template uses H1 for title and H2 for sections
      expect(content).toMatch(/^# Product Vision/m);
      expect(content).toMatch(/^## Purpose/m);
    });

    it('should have consistent instruction block format', () => {
      const instructions = content.match(/> \[INSTRUCTIONS\]/g) || [];
      expect(instructions.length).toBeGreaterThan(0);
    });

    it('should use consistent placeholder format if any placeholders exist', () => {
      const placeholders = content.match(/\{[^}]+\}/g) || [];
      // Product template may not have placeholders, but if it does they should be kebab-case
      placeholders.forEach(placeholder => {
        const inner = placeholder.slice(1, -1);
        expect(inner).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      });
    });
  });
});
