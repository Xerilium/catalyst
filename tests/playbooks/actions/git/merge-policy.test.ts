import {
  DEFAULT_POLICY,
  catalystCheckResult,
  hasCatalyst,
  hasConsoleError,
  hasPlaywright,
  inactiveFor,
  installCommand,
  isExcluded,
  localCiComment,
  lastActivity,
  parseMergePolicy,
  playwrightCommand,
  repoMatches,
  requiredChecksNotPassing,
  waiverDays,
} from "@playbooks/actions/git/merge-policy.js";

const DAY = 24 * 60 * 60 * 1000;

describe("parseMergePolicy", () => {
  // @req FR:playbook-actions-git/github-pr-gates.config.default
  it("defaults to no exclusions, no waivers, and a lenient check", () => {
    expect(parseMergePolicy(undefined)).toEqual(DEFAULT_POLICY);
    expect(parseMergePolicy("")).toEqual(DEFAULT_POLICY);
    expect(parseMergePolicy("{}")).toEqual(DEFAULT_POLICY);
    expect(parseMergePolicy('{"labels":{}}')).toEqual(DEFAULT_POLICY);
    expect(DEFAULT_POLICY.strictCheck).toBe(false);
    expect(DEFAULT_POLICY.checks).toBe("remote-local");
  });

  // @req FR:playbook-actions-git/github-pr-gates.config.keys
  it("reads excludeRepos, approvalWaiverDays, and strictCheck", () => {
    const text = JSON.stringify({
      pullRequests: {
        merge: {
          excludeRepos: ["*/finops-hubs", "Org/*"],
          approvalWaiverDays: { "*/printer": 7 },
          strictCheck: true,
          checks: "remote",
        },
      },
    });
    expect(parseMergePolicy(text)).toEqual({
      excludeRepos: ["*/finops-hubs", "Org/*"],
      approvalWaiverDays: { "*/printer": 7 },
      strictCheck: true,
      checks: "remote",
    });
  });

  // @req FR:playbook-actions-git/github-pr-gates.config.keys
  it("ignores values of the wrong type, and counts only a true strictCheck", () => {
    const merge = {
      excludeRepos: "x",
      approvalWaiverDays: { a: "seven", b: -1 },
      strictCheck: "yes",
      checks: "github",
    };
    expect(
      parseMergePolicy(JSON.stringify({ pullRequests: { merge } })),
    ).toEqual(DEFAULT_POLICY);
  });

  // @req FR:playbook-actions-git/github-pr-gates.config.invalid
  it("throws on JSON it cannot read, so the gates fail closed", () => {
    expect(() => parseMergePolicy("{ nope")).toThrow(
      expect.objectContaining({ code: "MergeConfigInvalid" }),
    );
  });

  // @req FR:playbook-actions-git/github-pr-gates.config.invalid
  it.each(["[]", "\"x\"", "null"])(
    "fails closed when the config is %s, not a JSON object",
    (text) => {
      expect(() => parseMergePolicy(text)).toThrow(
        expect.objectContaining({ code: "MergeConfigInvalid" }),
      );
    },
  );
});

describe("repository matching", () => {
  // @req FR:playbook-actions-git/github-pr-gates.config.match
  it.each([
    ["allytehq/finops-hubs", "*/finops-hubs", true],
    ["AllyteHQ/FinOps-Hubs", "*/finops-hubs", true],
    [
      "FinOps-Open-Cost-And-Usage-Spec/FOCUS-Spec",
      "FinOps-Open-Cost-And-Usage-Spec/*",
      true,
    ],
    ["xerilium/printer", "xerilium/printer", true],
    ["xerilium/printer", "*/*", true],
    ["xerilium/prime", "*/printer", false],
    ["other/printer", "xerilium/printer", false],
    ["xerilium/printer", "printer", false],
  ])("%s against %s is %s", (repo, pattern, expected) => {
    expect(repoMatches(repo, pattern)).toBe(expected);
  });

  // @req FR:playbook-actions-git/github-pr-gates.excluded
  it("excludes a repository on the never-merge list", () => {
    const policy = { ...DEFAULT_POLICY, excludeRepos: ["*/finops-hubs"] };
    expect(isExcluded("a/finops-hubs", policy)).toBe(true);
    expect(isExcluded("a/other", policy)).toBe(false);
    expect(isExcluded("a/finops-hubs", DEFAULT_POLICY)).toBe(false);
  });

  // @req FR:playbook-actions-git/github-pr-gates.waiver
  it("finds the waiver days for a listed repository", () => {
    const policy = {
      ...DEFAULT_POLICY,
      approvalWaiverDays: { "*/printer": 7 },
    };
    expect(waiverDays("xerilium/printer", policy)).toBe(7);
    expect(waiverDays("xerilium/prime", policy)).toBeUndefined();
  });
});

describe("inactivity", () => {
  const now = Date.parse("2026-11-10T00:00:00Z");
  const ago = (n: number) => new Date(now - n * DAY).toISOString();

  // @req FR:playbook-actions-git/github-pr-gates.waiver.activity
  it("takes the latest commit, review, or comment by a person", () => {
    expect(
      lastActivity({
        createdAt: ago(20),
        commits: [{ committedDate: ago(10) }],
        reviews: [
          { author: { login: "rev" }, submittedAt: ago(5) },
          { author: { login: "copilot[bot]" }, submittedAt: ago(1) },
        ],
        comments: [
          { author: { login: "github-actions[bot]" }, createdAt: ago(0) },
        ],
      }),
    ).toBe(now - 5 * DAY);
  });

  // @req FR:playbook-actions-git/github-pr-gates.waiver.activity.ready
  it("counts marking the PR ready for review", () => {
    expect(lastActivity({ createdAt: ago(20), readyAt: ago(2) })).toBe(now - 2 * DAY);
    expect(lastActivity({ createdAt: ago(20), readyAt: "" })).toBe(now - 20 * DAY);
  });

  // @req FR:playbook-actions-git/github-pr-gates.waiver.activity
  it("knows nothing when nothing is dated", () => {
    expect(lastActivity({})).toBeUndefined();
  });

  // @req FR:playbook-actions-git/github-pr-gates.waiver
  it("is inactive from the listed day on, and never when activity is unknown", () => {
    expect(inactiveFor(now - 7 * DAY, now, 7)).toBe(true);
    expect(inactiveFor(now - 6.9 * DAY, now, 7)).toBe(false);
    expect(inactiveFor(undefined, now, 7)).toBe(false);
  });
});

describe("what a repository runs", () => {
  // @req FR:playbook-actions-git/github-pr-gates.playwright.detect
  it("has Playwright tests with a config file or the dependency", () => {
    expect(hasPlaywright(["playwright.config.ts"], undefined)).toBe(true);
    expect(hasPlaywright(["playwright.config.mjs"], {})).toBe(true);
    expect(
      hasPlaywright(["a.ts"], { devDependencies: { "@playwright/test": "1" } }),
    ).toBe(true);
    expect(
      hasPlaywright(["playwright.config.md"], {
        dependencies: { playwright: "1" },
      }),
    ).toBe(false);
  });

  // @req FR:playbook-actions-git/github-pr-gates.catalyst-check.detect
  it("has Catalyst when it is a dependency", () => {
    expect(
      hasCatalyst({ devDependencies: { "@xerilium/catalyst": "1" } }),
    ).toBe(true);
    expect(hasCatalyst({ dependencies: { "@xerilium/catalyst": "1" } })).toBe(
      true,
    );
    expect(hasCatalyst({ dependencies: { other: "1" } })).toBe(false);
    expect(hasCatalyst(undefined)).toBe(false);
  });

  // @req FR:playbook-actions-git/github-pr-gates.playwright.command
  it("runs the e2e script, else npx playwright test", () => {
    expect(
      playwrightCommand({ scripts: { "test:e2e": "x", playwright: "y" } }),
    ).toEqual({ file: "npm", args: ["run", "test:e2e"] });
    expect(playwrightCommand({ scripts: { playwright: "y" } })).toEqual({
      file: "npm",
      args: ["run", "playwright"],
    });
    expect(playwrightCommand({ scripts: { test: "jest" } })).toEqual({
      file: "npx",
      args: ["playwright", "test"],
    });
    expect(playwrightCommand(undefined)).toEqual({
      file: "npx",
      args: ["playwright", "test"],
    });
  });

  // @req FR:playbook-actions-git/github-pr-gates.tests.install
  it("installs with the lockfile the repository has", () => {
    expect(installCommand(["pnpm-lock.yaml"]).file).toBe("pnpm");
    expect(installCommand(["yarn.lock"]).file).toBe("yarn");
    expect(installCommand(["package-lock.json"])).toEqual({
      file: "npm",
      args: ["ci"],
    });
    expect(installCommand([])).toEqual({ file: "npm", args: ["install"] });
  });

  // @req FR:playbook-actions-git/github-pr-gates.tests.no-token
  it("hides the GitHub token from tests in Actions only", async () => {
    const { run } = await import("@playbooks/actions/git/pr-gates-action.js");
    const show = ["-e", "process.stdout.write(String(process.env.GH_TOKEN || \"none\"))"];
    const saved = { ...process.env };
    try {
      process.env.GH_TOKEN = "secret";
      process.env.GITHUB_ACTIONS = "true";
      expect(run("node", show, process.cwd()).stdout).toBe("none");
      delete process.env.GITHUB_ACTIONS;
      expect(run("node", show, process.cwd()).stdout).toBe("secret");
    } finally {
      process.env = saved;
    }
  });

  // @req FR:playbook-actions-git/github-pr-gates.tests.no-token
  it("hides the check-run token from tests in Actions too", async () => {
    const { run } = await import("@playbooks/actions/git/pr-gates-action.js");
    const show = ["-e", "process.stdout.write(String(process.env.CATALYST_CHECKS_TOKEN || \"none\"))"];
    const saved = { ...process.env };
    try {
      process.env.CATALYST_CHECKS_TOKEN = "secret";
      process.env.GITHUB_ACTIONS = "true";
      expect(run("node", show, process.cwd()).stdout).toBe("none");
    } finally {
      process.env = saved;
    }
  });

  // @req FR:playbook-actions-git/github-pr-gates.tests.install
  it.each([
    [
      "the packageManager field with no lockfile",
      [],
      { packageManager: "pnpm@9.1.0" },
      "pnpm",
      ["install"],
    ],
    [
      "the packageManager field over a stray lockfile",
      ["package-lock.json"],
      { packageManager: "pnpm@9.1.0" },
      "pnpm",
      ["install"],
    ],
    [
      "yarn from the packageManager field",
      [],
      { packageManager: "yarn@4.0.0" },
      "yarn",
      ["install"],
    ],
    [
      "pnpm-workspace.yaml with no lockfile",
      ["pnpm-workspace.yaml"],
      {},
      "pnpm",
      ["install"],
    ],
    [
      "an npm lockfile over pnpm-workspace.yaml",
      ["package-lock.json", "pnpm-workspace.yaml"],
      {},
      "npm",
      ["ci"],
    ],
    [
      "a bun lockfile",
      ["bun.lock"],
      {},
      "bun",
      ["install", "--frozen-lockfile"],
    ],
  ])(
    "installs with the repo's own manager: %s",
    (_name, files, pkg, file, args) => {
      expect(installCommand(files, pkg)).toEqual({ file, args });
    },
  );

  // @req FR:playbook-actions-git/github-pr-gates.tests.install.yarn-berry
  it.each([
    ["yarn 4 with a lockfile", ["yarn.lock"], { packageManager: "yarn@4.0.0" }, ["install", "--immutable"]],
    ["yarn 4 without a lockfile", [], { packageManager: "yarn@4.0.0" }, ["install"]],
    ["yarn 1 with a lockfile", ["yarn.lock"], { packageManager: "yarn@1.22.19" }, ["install", "--frozen-lockfile"]],
    ["a yarn lockfile alone", ["yarn.lock"], {}, ["install", "--frozen-lockfile"]],
  ])("uses the flag yarn supports: %s", (_name, files, pkg, args) => {
    expect(installCommand(files, pkg)).toEqual({ file: "yarn", args });
  });

  // @req FR:playbook-actions-git/github-pr-gates.playwright.console
  it.each([
    ["console.error: boom", true],
    ["[pageerror] TypeError: x is undefined", true],
    ["Uncaught TypeError: x", true],
    ["12 passed (4s)", false],
    ["console.log: hello", false],
  ])("reads %j as console error: %s", (output, expected) => {
    expect(hasConsoleError(output)).toBe(expected);
  });

  // @req FR:playbook-actions-git/github-pr-gates.playwright.console.titles
  it.each([
    "  ✓  1 [chromium] › app.spec.ts:3:5 › should not log console.error (1.2s)",
    "  1) [chromium] › app.spec.ts:9:5 › shows no pageerror ─────",
    "  -  2 [firefox] › app.spec.ts:12:5 › Uncaught TypeError stays hidden",
  ])("ignores a line that names a test: %j", (line) => {
    expect(hasConsoleError(line)).toBe(false);
  });

  // @req FR:playbook-actions-git/github-pr-gates.playwright.console.titles
  it("still finds a console error printed next to a line that names a test", () => {
    const output = [
      "  ✓  1 [chromium] › app.spec.ts:3:5 › loads home (1.2s)",
      "console.error: Failed to load resource",
      "  1 passed (2s)",
    ].join("\n");
    expect(hasConsoleError(output)).toBe(true);
  });
});

describe("catalystCheckResult", () => {
  const out = (errors: number, warnings: number) =>
    JSON.stringify({ findings: [], summary: { errors, warnings } });

  // @req FR:playbook-actions-git/github-pr-gates.catalyst-check
  it("fails on an error and passes on a warning", () => {
    expect(catalystCheckResult(out(0, 0), false).ok).toBe(true);
    expect(catalystCheckResult(out(0, 9), false).ok).toBe(true);
    expect(catalystCheckResult(out(2, 0), false)).toEqual({
      ok: false,
      errors: 2,
      warnings: 0,
    });
  });

  // @req FR:playbook-actions-git/github-pr-gates.catalyst-check.strict
  it("fails on a warning when strict", () => {
    expect(catalystCheckResult(out(0, 1), true).ok).toBe(false);
    expect(catalystCheckResult(out(0, 0), true).ok).toBe(true);
  });

  // @req FR:playbook-actions-git/github-pr-gates.catalyst-check
  it("reads JSON after any text printed first, and fails on output it cannot read", () => {
    expect(
      catalystCheckResult(`Feedback injected.\n${out(0, 0)}`, true).ok,
    ).toBe(true);
    expect(catalystCheckResult("boom", false).ok).toBe(false);
    expect(catalystCheckResult("", false).ok).toBe(false);
  });
});

describe("requiredChecksNotPassing", () => {
  // @req FR:playbook-actions-git/github-pr-gates.required-checks
  it("lists every required check that did not pass", () => {
    const checks = ["pass", "pending", "fail", "cancel", "skipping"].map(
      (bucket) => ({ name: bucket, bucket }),
    );
    expect(requiredChecksNotPassing(checks).map((c) => c.name)).toEqual([
      "pending",
      "fail",
      "cancel",
      "skipping",
    ]);
    expect(requiredChecksNotPassing([])).toEqual([]);
  });
});

describe("github-pr-gates action", () => {
  // @req FR:playbook-actions-git/github-pr-gates.input
  it("rejects a bad PR number or a non-boolean Tests", async () => {
    const { GitHubPRGatesAction } =
      await import("@playbooks/actions/git/pr-gates-action.js");
    expect((await new GitHubPRGatesAction().execute({ pr: 0 })).code).toBe(
      "GitHubPRGatesConfigInvalid",
    );
    expect(
      (
        await new GitHubPRGatesAction().execute({
          pr: 5,
          tests: "yes" as unknown as boolean,
        })
      ).code,
    ).toBe("GitHubPRGatesConfigInvalid");
  });

  // @req FR:playbook-actions-git/github-pr-gates.tests.no-shell
  it("reports how a command ended instead of throwing", async () => {
    const { run } = await import("@playbooks/actions/git/pr-gates-action.js");
    expect(run("node", ["-e", "process.exit(3)"]).status).toBe(3);
    expect(run("node", ["-e", 'console.log("hi")']).stdout.trim()).toBe("hi");
    expect(run("definitely-not-a-command-xyz", []).status).not.toBe(0);
  });
});

describe("localCiComment", () => {
  const head = { author: "Me", viewer: "agent", headSha: "4f12ddea9f345618bd0afd102f05d374a8abc4b0", headAt: "2026-11-26T06:51:51Z" };
  const c = (login: string, body: string, at: string, url = "u") => ({ login, body, at, url });
  const after = "2026-11-26T07:00:00Z";
  const before = "2026-11-26T06:00:00Z";

  // @req FR:playbook-actions-git/github-pr-get.local-ci
  it("counts a comment that starts with the pass prefix, ignoring case and leading space", () => {
    expect(localCiComment([c("me", "🤖 [AI] local CI passed on head", after)], head)).toBe("u");
    expect(localCiComment([c("me", "  \n🤖 [AI] Local CI Passed", after)], head)).toBe("u");
    expect(localCiComment([c("me", "🤖 [AI] Local CI run. All passed", after)], head)).toBe("");
    expect(localCiComment([c("me", "Note: 🤖 [AI] local CI passed", after)], head)).toBe("");
  });

  // @req FR:playbook-actions-git/github-pr-get.local-ci.author
  it("counts only the PR author or the signed-in user", () => {
    expect(localCiComment([c("AGENT", "🤖 [AI] local CI passed", after)], head)).toBe("u");
    expect(localCiComment([c("someone", "🤖 [AI] local CI passed", after)], head)).toBe("");
    expect(localCiComment([c("someone", "🤖 [AI] local CI passed", after)], { ...head, viewer: "" })).toBe("");
  });

  // @req FR:playbook-actions-git/github-pr-get.local-ci.fresh
  it("counts a comment posted after the head commit, or one that names the head SHA", () => {
    expect(localCiComment([c("me", "🤖 [AI] local CI passed", before)], head)).toBe("");
    expect(localCiComment([c("me", "🤖 [AI] local CI passed on 4f12dde", before)], head)).toBe("u");
    expect(localCiComment([c("me", "🤖 [AI] local CI passed on `4F12DDEA9F345618BD0AFD102F05D374A8ABC4B0`", before)], head)).toBe("u");
    expect(localCiComment([c("me", "🤖 [AI] local CI passed on 4f12dd", before)], head)).toBe("");
    expect(localCiComment([c("me", "🤖 [AI] local CI passed on 4f12ddeX", before)], head)).toBe("");
  });

  // @req FR:playbook-actions-git/github-pr-get.local-ci.fresh.unread
  it("counts only a comment naming the head SHA when the head commit's time is unknown", () => {
    expect(localCiComment([c("me", "🤖 [AI] local CI passed", after)], { ...head, headAt: "" })).toBe("");
    expect(localCiComment([c("me", "🤖 [AI] local CI passed 4f12ddea", after)], { ...head, headAt: "" })).toBe("u");
  });

  // @req FR:playbook-actions-git/github-pr-get.local-ci.output
  it("returns the latest counted comment", () => {
    expect(localCiComment([c("me", "🤖 [AI] local CI passed", after, "a"), c("me", "🤖 [AI] local CI passed", "2026-11-26T08:00:00Z", "b")], head)).toBe("b");
  });
});

describe('checkSource', () => {
  // @req FR:config-settings/$config-merge
  it('defaults to remote-local and accepts only remote and local besides it', async () => {
    const { checkSource } = await import('@playbooks/actions/git/merge-policy.js');
    expect(checkSource(undefined)).toBe('remote-local');
    expect(checkSource('remote-local')).toBe('remote-local');
    expect(checkSource('remote')).toBe('remote');
    expect(checkSource('local')).toBe('local');
    expect(checkSource('nonsense')).toBe('remote-local');
  });
});
