import { describe, it, expect } from 'vitest';
import { existsSync } from "fs";
import { readFile } from "fs/promises";
import { join } from "path";
import { fileURLToPath as toFilePath } from 'url';
const TEST_DIR = toFilePath(new URL('.', import.meta.url)).replace(/[\\/]$/, '');

/**
 * Tests for command routing and workflow integrity
 */
describe("Backward Compatibility", () => {
  const PLAYBOOKS_DIR = join(TEST_DIR, "../../../src/resources/playbooks");

  describe("Command Compatibility", () => {
    const COMMANDS_DIR = join(
      TEST_DIR,
      "../../../src/resources/ai-plugin/skills",
    );

    // @req FR:feature-workflow/workflow.@ai-skill.create
    // @req FR:feature-workflow/workflow.@playbook.create
    it("/catalyst:create command should exist", () => {
      const path = join(COMMANDS_DIR, "create.md");
      expect(existsSync(path)).toBe(true);
    });

    // @req FR:feature-workflow/workflow.@ai-skill.change
    // @req FR:feature-workflow/workflow.@playbook.change
    it("/catalyst:change command should exist", () => {
      const path = join(COMMANDS_DIR, "change.md");
      expect(existsSync(path)).toBe(true);
    });

    // @req FR:feature-workflow/workflow.@ai-skill.fix
    // @req FR:feature-workflow/workflow.@playbook.fix
    it("/catalyst:fix command should exist", () => {
      const path = join(COMMANDS_DIR, "fix.md");
      expect(existsSync(path)).toBe(true);
    });

    // @req FR:feature-workflow/workflow.@ai-skill.explore
    // @req FR:feature-workflow/workflow.@playbook.explore
    it("/catalyst:explore command should exist", () => {
      const path = join(COMMANDS_DIR, "explore.md");
      expect(existsSync(path)).toBe(true);
    });

    // @req FR:feature-workflow/workflow.discover.resume
    // @req FR:feature-workflow/workflow.discover.resume.closeout.acknowledge
    // @req FR:feature-workflow/workflow.discover.resume.run-skip.target
    // @req FR:feature-workflow/workflow.discover.resume.gaps.reopen
    // @req FR:feature-workflow/workflow.discover.resume.incomplete
    // @req FR:feature-workflow/workflow.discover.resume.completed
    // @req FR:feature-workflow/workflow.discover.resume.entry-question.alternate
    // @req FR:feature-workflow/workflow.discover.resume.entry-question.recommend
    // @req FR:feature-workflow/workflow.discover.resume.route
    it("Commands should reference correct orchestrators", async () => {
      const commands = [
        { file: "create.md", orchestrator: "create-feature.md" },
        { file: "change.md", orchestrator: "update-feature.md" },
        { file: "fix.md", orchestrator: "repair-feature.md" },
        { file: "explore.md", orchestrator: "explore-feature.md" },
      ];

      for (const { file, orchestrator } of commands) {
        const path = join(COMMANDS_DIR, file);
        const content = await readFile(path, "utf-8");

        expect(content).toMatch(new RegExp(orchestrator.replace(".md", "")));
      }
    });
  });

  describe("Feature Workflow Integrity", () => {
    // @req FR:feature-workflow/workflow.@ai-skill.create
    // @req FR:feature-workflow/workflow.@playbook.create
    // @req FR:feature-workflow/workflow.@ai-skill.change
    // @req FR:feature-workflow/workflow.@playbook.change
    // @req FR:feature-workflow/workflow.@ai-skill.fix
    // @req FR:feature-workflow/workflow.@playbook.fix
    // @req FR:feature-workflow/workflow.@ai-skill.explore
    // @req FR:feature-workflow/workflow.@playbook.explore
    // @req FR:feature-workflow/workflow.@ai-skill.rollout
    // @req FR:feature-workflow/workflow.@playbook.rollout
    it("All work-types should have orchestrators", () => {
      expect(existsSync(join(PLAYBOOKS_DIR, "create-feature.md"))).toBe(true);
      expect(existsSync(join(PLAYBOOKS_DIR, "update-feature.md"))).toBe(true);
      expect(existsSync(join(PLAYBOOKS_DIR, "repair-feature.md"))).toBe(true);
      expect(existsSync(join(PLAYBOOKS_DIR, "explore-feature.md"))).toBe(true);
      expect(existsSync(join(PLAYBOOKS_DIR, "start-rollout.md"))).toBe(true);
    });

    // @req FR:feature-workflow/workflow.@ai-skill.create
    // @req FR:feature-workflow/workflow.@playbook.create
    // @req FR:feature-workflow/workflow.@ai-skill.change
    // @req FR:feature-workflow/workflow.@playbook.change
    // @req FR:feature-workflow/workflow.@ai-skill.fix
    // @req FR:feature-workflow/workflow.@playbook.fix
    // @req FR:feature-workflow/workflow.@ai-skill.explore
    // @req FR:feature-workflow/workflow.@playbook.explore
    // @req FR:feature-workflow/workflow.@ai-skill.rollout
    it("All work-types should have commands", () => {
      const COMMANDS_DIR = join(
        TEST_DIR,
        "../../../src/resources/ai-plugin/skills",
      );

      expect(existsSync(join(COMMANDS_DIR, "create.md"))).toBe(true);
      expect(existsSync(join(COMMANDS_DIR, "change.md"))).toBe(true);
      expect(existsSync(join(COMMANDS_DIR, "fix.md"))).toBe(true);
      expect(existsSync(join(COMMANDS_DIR, "explore.md"))).toBe(true);
      expect(existsSync(join(COMMANDS_DIR, "rollout.md"))).toBe(true);
    });

    // @req FR:feature-workflow/workflow.@playbook.rollout
    // @req FR:feature-workflow/workflow.execute
    // @req FR:feature-workflow/workflow.execute.dispatch
    // @req FR:feature-workflow/workflow.execute.command
    it("start-rollout.md should dispatch each work-type via its slash command", async () => {
      const content = await readFile(
        join(PLAYBOOKS_DIR, "start-rollout.md"),
        "utf-8",
      );
      // Reads the declared Execute command from the rollout run section
      expect(content).toMatch(/\*\*Execute\*\*/);
      // Dispatches to all four work-type slash commands (each resolves to its playbook via commands/*.md)
      expect(content).toMatch(/\/catalyst:(?:\{[^}]*\bcreate\b[^}]*\}|create\b)/);
      expect(content).toMatch(/\/catalyst:(?:\{[^}]*\bchange\b[^}]*\}|change\b)/);
      expect(content).toMatch(/\/catalyst:(?:\{[^}]*\bfix\b[^}]*\}|fix\b)/);
      expect(content).toMatch(/\/catalyst:(?:\{[^}]*\bexplore\b[^}]*\}|explore\b)/);
    });
  });
});
