import fs from "fs";
import path from "path";

describe("product.md template validation", () => {
  const templatePath = path.join(
    __dirname,
    "../../src/resources/templates/specs/product.md",
  );
  let content: string;

  beforeAll(() => {
    content = fs.readFileSync(templatePath, "utf-8");
  });

  // @req FR:product-context/product.template
  it("should exist at the template path declared by FR:product.template", () => {
    expect(fs.existsSync(templatePath)).toBe(true);
  });

  // @req FR:product-context/product.template
  describe("FR:product.template: Template standard compliance", () => {
    it("should use {placeholder-name} kebab-case format if placeholders exist", () => {
      const placeholders = content.match(/\{[^}]+\}/g) || [];
      placeholders.forEach((placeholder) => {
        const inner = placeholder.slice(1, -1);
        expect(inner).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      });
    });

    it("should use > [INSTRUCTIONS] prefix for guidance", () => {
      expect(content).toMatch(/> \[INSTRUCTIONS\]/);
    });

    it("should have clear heading hierarchy (H1, H2)", () => {
      expect(content).toMatch(/^# Product Vision/m);
      expect(content).toMatch(/^## /m);
    });
  });

  // @req FR:product-context/product.purpose
  describe("FR:product.purpose: Purpose section", () => {
    it("should include Purpose section", () => {
      expect(content).toMatch(/^## Purpose/m);
    });

    it("should include instruction for product description", () => {
      const purposeSection =
        content.split("## Purpose")[1]?.split(/^## /m)[0] || "";
      expect(purposeSection).toMatch(/> \[INSTRUCTIONS\]/);
      expect(purposeSection).toMatch(
        /what it does|core value|primary benefits|product description/i,
      );
    });
  });

  // @req FR:product-context/product.scenarios

  // @req FR:product-context/product.scenarios.no-nesting
  // @req FR:product-context/product.scenarios.id
  describe("FR:product.scenarios: Scenarios section", () => {
    it("should include Scenarios section", () => {
      expect(content).toMatch(/^## Scenarios/m);
    });

    it("should instruct scenarios to use FR IDs", () => {
      const scenariosSection =
        content.split("## Scenarios")[1]?.split(/^## /m)[0] || "";
      expect(scenariosSection).toMatch(/FR:\{?[a-z][^}]*\}?/i);
    });

    it("should prohibit nested MUST/SHOULD sub-requirements", () => {
      const scenariosSection =
        content.split("## Scenarios")[1]?.split(/^## /m)[0] || "";
      expect(scenariosSection).toMatch(
        /(not|no|without).*(nest|sub-requirement|MUST\/SHOULD)/i,
      );
    });
  });

  // @req FR:product-context/product.journey
  describe("FR:product.journey: Customer Journey section", () => {
    it("should include Customer Journey section", () => {
      expect(content).toMatch(/^## Customer Journey/m);
    });

    it("should reference .xe/customer-journey.md", () => {
      const journeySection =
        content.split("## Customer Journey")[1]?.split(/^## /m)[0] || "";
      expect(journeySection).toMatch(/customer-journey\.md/);
    });
  });

  describe("Regression: dropped sections", () => {
    it("should NOT include Technical Requirements section", () => {
      expect(content).not.toMatch(/^## Technical Requirements/m);
    });

    it("should NOT include System Overview section (merged into Purpose)", () => {
      expect(content).not.toMatch(/^## System Overview/m);
    });

    it("should NOT include Non-Goals section (merged into Purpose)", () => {
      expect(content).not.toMatch(/^## Non-Goals/m);
    });
  });

  // @req FR:product-context/product.strategy
  describe("FR:product.strategy: Product Strategy section", () => {
    it("should include Product Strategy section", () => {
      expect(content).toMatch(/^## Product Strategy/m);
    });

    it("should have strategic priorities list", () => {
      expect(content).toMatch(/^1\. /m);
    });
  });

  // @req FR:product-context/product.principles
  describe("FR:product.principles: Design Principles section", () => {
    it("should include Design Principles section", () => {
      expect(content).toMatch(/^## Design Principles/m);
    });

    it("should have instruction for 3-5 principles", () => {
      const principlesSection =
        content.split("## Design Principles")[1]?.split("##")[0] || "";
      expect(principlesSection).toMatch(/3-5 non-negotiable/i);
    });

    it("should have format examples", () => {
      const principlesSection =
        content.split("## Design Principles")[1]?.split("##")[0] || "";
      expect(principlesSection).toMatch(/\*\*Directive statement\*\*/);
      expect(principlesSection).toMatch(/Examples:/);
    });
  });

  // @req FR:product-context/product.team
  describe("FR:product.team: Team section", () => {
    it("should include Team section", () => {
      expect(content).toMatch(/^## Team/m);
    });

    it("should include Product Manager role", () => {
      expect(content).toMatch(/Product Manager/);
    });

    it("should include Architect role", () => {
      expect(content).toMatch(/Architect/);
    });

    it("should include Engineer role", () => {
      expect(content).toMatch(/Engineer/);
    });
  });

  // @req FR:product-context/product.personas
  describe("FR:product.personas: Personas section", () => {
    it("should include Personas section", () => {
      expect(content).toMatch(/^## Personas/m);
    });

    it("should define persona format", () => {
      const personasSection =
        content.split("## Personas")[1]?.split("##")[0] || "";
      expect(personasSection).toMatch(/\{persona-name\}/);
    });

    it("should reference feature specs using personas in scenarios", () => {
      const personasSection =
        content.split("## Personas")[1]?.split("##")[0] || "";
      expect(personasSection).toMatch(/scenarios/i);
    });
  });

  // Team section body (up to the next H2).
  const teamSection = (text: string): string =>
    text.split(/^## Team\r?\n/m)[1]?.split(/^## /m)[0] || "";
  // Split a Team section on a bold block label (tolerates colon placement and spacing).
  const block = (team: string, label: string): string[] =>
    team.split(new RegExp("^\\s*\\*\\*" + label + "\\s*:?\\s*\\*\\*:?", "m"));
  const agentNames = (): string[] =>
    fs
      .readdirSync(path.join(__dirname, "../../src/resources/ai-plugin/agents"))
      .filter((f) => f.endsWith(".md"))
      .map((f) => f.replace(/\.md$/, ""));
  const readRendered = (): string =>
    fs.readFileSync(path.join(__dirname, "../../.xe/product.md"), "utf-8");

  // @req FR:product-context/product.team
  describe("FR:product.team: Team blocks", () => {
    it("should have one Team section with Team leads, AI agents, AI platforms blocks", () => {
      expect(content.match(/^## Team/gm)).toHaveLength(1);
      const team = teamSection(content);
      expect(team).toMatch(/\*\*Team leads:\*\*/);
      expect(team).toMatch(/\*\*AI agents:\*\*/);
      expect(team).toMatch(/\*\*AI platforms/);
    });

    it("should not have a separate AI Agents section", () => {
      expect(content).not.toMatch(/^## AI Agents/m);
    });
  });

  // @req FR:product-context/product.team.leads
  describe("FR:product.team.leads: Team leads", () => {
    it("should list the leadership roles as humans", () => {
      const leads = block(teamSection(content), "AI agents")[0];
      expect(leads).toMatch(/Product Manager/);
      expect(leads).toMatch(/Architect/);
      expect(leads).toMatch(/Engineer/);
    });
  });

  // @req FR:product-context/product.team.agents
  describe("FR:product.team.agents: Built-in agent roster", () => {
    it("should list every built-in Catalyst agent with a one-line role", () => {
      const names = agentNames();
      expect(names.length).toBeGreaterThan(0);
      const agents =
        block(block(teamSection(content), "AI agents")[1] || "", "AI platforms")[0];
      const lines = agents.split("\n");
      names.forEach((name) => {
        const line = lines.find((l) => l.includes("catalyst:" + name));
        expect(line).toBeDefined();
        expect(
          line!.split("):").slice(1).join("):").trim().length,
        ).toBeGreaterThan(10);
      });
    });
  });

  // @req FR:product-context/product.team.agents.propose
  describe("FR:product.team.agents.propose: Propose new agents", () => {
    it("should instruct to propose new AI agents for product goals", () => {
      expect(teamSection(content)).toMatch(/propose new AI agents/i);
    });
  });

  // @req FR:product-context/product.team.platforms
  describe("FR:product.team.platforms: AI platforms", () => {
    it("should list AI platforms", () => {
      const platforms = block(teamSection(content), "AI platforms")[1] || "";
      expect(platforms).toMatch(/Claude Code/);
      expect(platforms).toMatch(/GitHub Copilot/);
    });
  });

  // @req FR:product-context/product.team.rendered
  describe("FR:product.team.rendered: Rendered product.md", () => {
    it("should include every built-in agent in this repo .xe/product.md", () => {
      const team = teamSection(readRendered());
      expect(team).toMatch(/\*\*AI agents:\*\*/);
      agentNames().forEach((name) =>
        expect(team).toContain("catalyst:" + name),
      );
    });
  });

  describe("FR:product.optimized: Token optimization", () => {
    // @req FR:product-context/product.optimized
    // @req NFR:product-context/cost.token-efficiency
    it("should have concise instructions", () => {
      const instructions =
        content.match(/> \[INSTRUCTIONS\][^]*?(?=\n\n|$)/g) || [];
      instructions.forEach((instruction) => {
        // Product templates allow longer instructions for complex guidance (up to 800 chars)
        expect(instruction.length).toBeLessThan(800);
      });
    });
  });

  describe("NFR:reliability: Template reliability", () => {
    // @req NFR:product-context/reliability.syntax
    it("should use standard markdown syntax", () => {
      expect(content).toMatch(/^# /m);
      expect(content).toMatch(/^## /m);
    });

    // @req NFR:product-context/reliability.structure
    it("should have consistent heading structure", () => {
      // Product Vision template uses H1 for title and H2 for sections
      expect(content).toMatch(/^# Product Vision/m);
      expect(content).toMatch(/^## Purpose/m);
    });

    it("should have consistent instruction block format", () => {
      const instructions = content.match(/> \[INSTRUCTIONS\]/g) || [];
      expect(instructions.length).toBeGreaterThan(0);
    });

    it("should use consistent placeholder format if any placeholders exist", () => {
      const placeholders = content.match(/\{[^}]+\}/g) || [];
      // Product template may not have placeholders, but if it does they should be kebab-case
      placeholders.forEach((placeholder) => {
        const inner = placeholder.slice(1, -1);
        expect(inner).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      });
    });
  });

  // @req FR:feature-context/spec.shaping.principles
  it('should direct whole-product principles to live in the product spec, not in features', () => {
    expect(content).toMatch(/Whole-product principles live here/);
  });
});
