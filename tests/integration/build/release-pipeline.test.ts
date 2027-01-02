/**
 * Integration tests for the release → npm publish → marketplace chain.
 *
 * A release created with `GITHUB_TOKEN` never emits a `release` event, so the
 * publish workflow can't rely on that trigger alone — the release workflow has
 * to call it. These tests pin that chain and its ordering.
 */

import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as yaml from "js-yaml";

const ROOT = path.join(__dirname, "../../..");
const WORKFLOWS = path.join(__dirname, "../../../.github/workflows");
const RELEASE_SCRIPT = path.join(ROOT, ".github/scripts/github-release.sh");
const BASH = ["/bin/bash", "/usr/bin/bash"].find((p) => fs.existsSync(p)) ?? "bash";
const VALIDATE_PATH = "./.github/workflows/validate-release.yml";
const PUBLISH_PATH = "./.github/workflows/publish.yml";

interface Step {
  name?: string;
  run?: string;
  if?: string;
  uses?: string;
  with?: Record<string, unknown>;
}

interface Job {
  needs?: string | string[];
  uses?: string;
  secrets?: string | Record<string, unknown>;
  with?: Record<string, unknown>;
  steps?: Step[];
}

interface Workflow {
  on?: Record<string, unknown>;
  jobs?: Record<string, Job>;
}

function load(file: string): Workflow {
  return yaml.load(fs.readFileSync(path.join(WORKFLOWS, file), "utf8")) as Workflow;
}

const CREATE_JOB = "create-release";

const needsOf = (job: Job): string[] => (Array.isArray(job.needs) ? job.needs : job.needs ? [job.needs] : []);

function jobsUsing(workflow: Workflow, target: string): [string, Job][] {
  return Object.entries(workflow.jobs ?? {}).filter(([, job]) => job.uses === target);
}

function marketplaceRun(workflow: Workflow): string {
  return Object.values(workflow.jobs ?? {})
    .flatMap((job) => job.steps ?? [])
    .map((step) => step.run ?? "")
    .find((r) => r.includes("--publish"))!;
}

describe("release pipeline", () => {
  const release = load("release.yml");
  const publish = load("publish.yml");

  /** @req FR:ai-plugin/plugin.npm */
  it("exposes the publish workflow as a reusable workflow", () => {
    expect(publish.on).toHaveProperty("workflow_call");
  });

  /** @req FR:ai-plugin/plugin.npm */
  it("publishes the built package from dist", () => {
    const steps = Object.values(publish.jobs ?? {}).flatMap((job) => job.steps ?? []);
    const runs = steps.map((step) => step.run ?? "");
    const build = runs.findIndex((run) => run.includes("pnpm run build"));
    const pack = runs.findIndex((run) => /\bnpm publish\b/.test(run));

    expect(build).toBeGreaterThanOrEqual(0);
    expect(pack).toBeGreaterThan(build);
    expect(runs[pack]).toMatch(/\bdist\b/);
  });

  /**
   * The `release: [released]` trigger never fires for a `GITHUB_TOKEN`-created
   * release, so the release workflow must call the publish workflow directly.
   *
   * @req FR:ai-plugin/plugin.npm
   */
  it("calls the publish workflow from the release workflow", () => {
    const callers = jobsUsing(release, PUBLISH_PATH);
    expect(callers).toHaveLength(1);

    const [, job] = callers[0];
    expect(needsOf(job).length).toBeGreaterThan(0);
    // npm trusted publishing (OIDC): the caller grants id-token, no stored npm secret
    expect((job as { permissions?: Record<string, string> }).permissions?.["id-token"]).toBe("write");
  });

  /** @req FR:ai-plugin/plugin.marketplace */
  it("publishes the marketplace listing only after the npm publish", () => {
    const [publishJobName] = jobsUsing(release, PUBLISH_PATH)[0];
    const marketplace = Object.entries(release.jobs ?? {}).find(([, job]) =>
      (job.steps ?? []).some((step) => (step.run ?? "").includes("--publish")),
    );

    expect(marketplace).toBeDefined();
    expect(needsOf(marketplace![1])).toContain(publishJobName);
  });

  /** @req FR:ai-plugin/plugin.listing */
  it("generates the portable payload with the listing", () => {
    const run = Object.values(release.jobs ?? {})
      .flatMap((job) => job.steps ?? [])
      .map((step) => step.run ?? "")
      .find((r) => r.includes("--publish"));
    expect(run).toBeDefined();
    expect(run).toContain("generate-plugin.ts --publish");
  });

  /** @req FR:ai-plugin/plugin.listing.concurrent */
  it("retries the listing push from a fresh clone", () => {
    const run = Object.values(release.jobs ?? {})
      .flatMap((job) => job.steps ?? [])
      .map((step) => step.run ?? "")
      .find((r) => r.includes("--publish"))!;
    expect(run).toMatch(/for attempt in/);
    expect(run.indexOf("git clone")).toBeGreaterThan(run.indexOf("for attempt in"));
    expect(run).toContain("--plugin catalyst");
  });

  /**
   * A tag cut before the listing mode existed ships a generator that ignores
   * `--publish` and would need a build, or worse, succeed without publishing.
   * The job must stop with a clear error before it clones ai-plugins.
   *
   * @req FR:devops-release/listing.guard
   */
  it("fails the marketplace job when the tagged generator has no --publish mode", () => {
    const run = marketplaceRun(release);
    const guard = run.indexOf("grep -q -- '--publish' scripts/generate-plugin.ts");
    expect(guard).toBeGreaterThan(run.indexOf("AI_PLUGINS_TOKEN\" ]"));
    expect(guard).toBeLessThan(run.indexOf("for attempt in"));
    expect(run.slice(guard, run.indexOf("for attempt in"))).toMatch(/exit 1/);
  });

  /** @req FR:devops-release/listing.guard.message */
  it("names the tag in the guard error", () => {
    const run = marketplaceRun(release);
    const guard = run.slice(run.indexOf("grep -q -- '--publish'"), run.indexOf("for attempt in"));
    expect(guard).toContain("::error::");
    expect(guard).toContain("v${{ needs.plan.outputs.tag }}");
    expect(guard).toContain("predates listing publish");
  });

  /** @req FR:ai-plugin/plugin.listing.commit */
  it("commits as Release Catalyst only when something changed and stages nothing outside catalyst/ and the listing", () => {
    const run = Object.values(release.jobs ?? {})
      .flatMap((job) => job.steps ?? [])
      .map((step) => step.run ?? "")
      .find((r) => r.includes("--publish"))!;
    expect(run).toContain('git commit -m "Release Catalyst v${{ needs.plan.outputs.tag }}"');
    expect(run).toContain("git status --porcelain");
    expect(run).toContain("git add catalyst .claude-plugin/marketplace.json");
    expect(run).not.toContain("git add -A");
    expect(run).not.toContain("Update Catalyst listing");
  });
});

describe("release gate ordering", () => {
  const release = load("release.yml");
  const validate = Object.entries(release.jobs ?? {}).find(
    ([, job]) => job.uses === "./.github/workflows/validate-release.yml" && !job.with?.smoke,
  );

  /** @req FR:e2e-gate/gate.local-build */
  it("validates the packed tarball before the tag and release are created", () => {
    expect(validate).toBeDefined();
    const [name] = validate!;
    const creator = release.jobs?.[CREATE_JOB];
    expect(creator).toBeDefined();
    expect(needsOf(creator!)).toContain(name);
    expect(needsOf(validate![1])).not.toContain(CREATE_JOB);
  });

  /** @req FR:e2e-gate/gate.local-build */
  it("skips tag, release, and publish on a pack-only run", () => {
    const creator = release.jobs?.[CREATE_JOB] as Job & { if?: string };
    expect(creator).toBeDefined();
    expect(creator.if).toMatch(/pack_only/);
    expect(needsOf(jobsUsing(release, PUBLISH_PATH)[0][1])).toContain(CREATE_JOB);
  });

  /** @req FR:e2e-gate/gate.local-build */
  it("publishes only after the tag and release exist", () => {
    expect(release.jobs?.[CREATE_JOB]).toBeDefined();
    expect(needsOf(jobsUsing(release, PUBLISH_PATH)[0][1])).toContain(CREATE_JOB);
  });
});

describe("release dry run", () => {
  const release = load("release.yml");
  const text = fs.readFileSync(path.join(WORKFLOWS, "release.yml"), "utf8");

  /** @req FR:devops-release/release.preview */
  it("runs create-release in a dry run with dry-run pushes and no real release", () => {
    expect(text).toMatch(/dry_run:/);
    expect(text).toMatch(/workflow_call:/);
    const creator = release.jobs?.[CREATE_JOB] as Job & { if?: string };
    expect(creator.if).not.toMatch(/dry_run/);
    const runs = (creator.steps ?? []).map((s) => s.run ?? "").join("\n");
    expect(runs).toMatch(/git push \$\{PUSH_FLAGS\} origin HEAD:main/);
    expect(runs).toMatch(/git push \$\{PUSH_FLAGS\} origin v/);
    expect(JSON.stringify((creator as Job & { env?: unknown }).env)).toMatch(/dry_run.*--dry-run/);
  });

  /** @req FR:devops-release/release.preview.sync */
  it("rebases a dry run onto main before any push, and leaves a real release on its validated commit", () => {
    const creator = release.jobs?.[CREATE_JOB] as Job;
    const steps = creator.steps ?? [];
    const sync = steps.findIndex((s) => /git rebase origin\/main/.test(s.run ?? ""));
    const firstPush = steps.findIndex((s) => /git push/.test(s.run ?? ""));
    expect(sync).toBeGreaterThan(-1);
    expect(sync).toBeLessThan(firstPush);
    expect((steps[sync] as Step & { if?: string }).if).toMatch(/inputs\.dry_run/);
  });

  /** @req FR:devops-release/release.preview */
  it("skips publish, smoke, and marketplace in a dry run", () => {
    for (const [name, job] of Object.entries(release.jobs ?? {})) {
      if (["publish", "smoke", "marketplace"].includes(name)) {
        expect((job as Job & { if?: string }).if).toMatch(/dry_run/);
      }
    }
  });

  /** @req FR:devops-release/release.preview-gate */
  it("dry-runs on pushes to main that touch the release path", () => {
    const gate = load("dry-run-release.yml") as Workflow & { on?: Record<string, { branches?: string[]; paths?: string[] }> };
    const push = gate.on?.push;
    expect(push?.branches).toContain("main");
    expect(push?.paths).toEqual(
      expect.arrayContaining([".github/workflows/release.yml", ".github/scripts/**", "scripts/e2e/**", "package.json"]),
    );
    const call = Object.values(gate.jobs ?? {})[0];
    expect(call.uses).toBe("./.github/workflows/release.yml");
    expect((call as Job & { with?: Record<string, unknown> }).with?.dry_run).toBe(true);
  });
});

describe("release rerun safety", () => {
  const text = fs.readFileSync(path.join(WORKFLOWS, "release.yml"), "utf8");

  /** @req FR:ai-plugin/plugin.npm */
  it("reuses an existing tag instead of failing on a rerun", () => {
    expect(text).toMatch(/git ls-remote --exit-code --tags origin/);
    expect(text).toMatch(/exists != 'true'/);
  });

  /** @req FR:ai-plugin/plugin.npm */
  it("accepts a short version such as 0.3", () => {
    expect(text).toMatch(/\^\[0-9\]\+\\\.\[0-9\]\+\$/);
  });
});

describe("publish verification", () => {
  const text = fs.readFileSync(path.join(WORKFLOWS, "publish.yml"), "utf8");

  /** @req FR:ai-plugin/plugin.npm.verified */
  it("fails the run when the package is absent from npm after publishing", () => {
    expect(text).toMatch(/npm view "@xerilium\/catalyst@\$VERSION"/);
    expect(text).toMatch(/exit 1/);
  });

  /** @req FR:ai-plugin/plugin.npm */
  it("publishes exactly one package", () => {
    // Either the validated tarball or dist/, both the one @xerilium/catalyst package
    expect(text).not.toMatch(/catalyst-plugin/);
    const publishes = text.match(/npm publish [^\n]*/g) ?? [];
    expect(publishes.length).toBeGreaterThan(0);
    for (const p of publishes) {
      expect(p).toMatch(/^npm publish ("\$TARBALL" )?--access public$/);
    }
  });
});

describe("validated artifact", () => {
  const release = load("release.yml");
  const publish = load("publish.yml");
  const validate = load("validate-release.yml");
  const releaseText = fs.readFileSync(path.join(WORKFLOWS, "release.yml"), "utf8");
  const publishText = fs.readFileSync(path.join(WORKFLOWS, "publish.yml"), "utf8");
  const validateText = fs.readFileSync(path.join(WORKFLOWS, "validate-release.yml"), "utf8");
  const BUILD_JOB = "build";

  /** @req FR:devops-release/artifact.build */
  it("builds the tarball once, with the release version stamped, and uploads it", () => {
    const build = release.jobs?.[BUILD_JOB];
    expect(build).toBeDefined();
    expect(needsOf(build!)).toContain("plan");
    const steps = build!.steps ?? [];
    const stamp = steps.findIndex((s) => /npm version/.test(s.run ?? ""));
    const pack = steps.findIndex((s) => /pnpm run build/.test(s.run ?? ""));
    const upload = steps.findIndex((s) => (s.uses ?? "").startsWith("actions/upload-artifact"));
    expect(stamp).toBeGreaterThanOrEqual(0);
    expect(pack).toBeGreaterThan(stamp);
    expect(upload).toBeGreaterThan(pack);
  });

  /** @req FR:devops-release/artifact.validate */
  it("validates the uploaded tarball instead of building its own", () => {
    const [name, job] = Object.entries(release.jobs ?? {}).find(
      ([, j]) => j.uses === "./.github/workflows/validate-release.yml" && !j.with?.smoke,
    )!;
    expect(name).toBeDefined();
    expect(needsOf(job)).toContain(BUILD_JOB);
    expect(job.with?.artifact).toBeTruthy();
    expect(validate.on).toHaveProperty("workflow_call");
    expect(validateText).toMatch(/download-artifact/);
    expect(validateText).toMatch(/--tarball/);
  });

  /** @req FR:devops-release/artifact.gate */
  it("creates the tag and release only after validation", () => {
    const creator = release.jobs?.[CREATE_JOB];
    const [validateName] = Object.entries(release.jobs ?? {}).find(
      ([, j]) => j.uses === "./.github/workflows/validate-release.yml" && !j.with?.smoke,
    )!;
    expect(needsOf(creator!)).toContain(validateName);
  });

  /** @req FR:devops-release/artifact.publish */
  it("publishes the validated tarball without rebuilding it", () => {
    const [, caller] = jobsUsing(release, PUBLISH_PATH)[0];
    expect(caller.with?.artifact).toBeTruthy();
    expect(needsOf(caller)).toContain(BUILD_JOB);
    expect(publish.on).toHaveProperty("workflow_call");
    expect(publishText).toMatch(/download-artifact/);
    expect(publishText).toMatch(/npm publish "?\$\{?TARBALL|npm publish \.\/|npm publish .*\.tgz/);
  });

  /** @req FR:devops-release/artifact.fallback */
  it("still rebuilds from the tag when run by hand with no artifact", () => {
    expect(publishText).toMatch(/inputs\.artifact/);
    expect(publishText).toMatch(/pnpm run build/);
  });

  /** @req FR:devops-release/release.order */
  it("chains every stage after the one before it", () => {
    const jobs = release.jobs ?? {};
    expect(needsOf(jobs[BUILD_JOB])).toContain("plan");
    const [validateName, validateJob] = Object.entries(jobs).find(
      ([, j]) => j.uses === "./.github/workflows/validate-release.yml" && !j.with?.smoke,
    )!;
    expect(needsOf(validateJob)).toContain(BUILD_JOB);
    expect(needsOf(jobs[CREATE_JOB])).toContain(validateName);
    const [publishName, publishJob] = jobsUsing(release, PUBLISH_PATH)[0];
    expect(needsOf(publishJob)).toContain(CREATE_JOB);
    const smoke = Object.values(jobs).find((j) => j.with?.smoke);
    expect(needsOf(smoke!)).toContain(publishName);
  });

  /** @req FR:devops-release/release.version */
  it("normalizes short versions and computes the next dev version", () => {
    expect(releaseText).toMatch(/\^\[0-9\]\+\\\.\[0-9\]\+\$/);
    expect(releaseText).toMatch(/NEXT_PATCH/);
    expect(releaseText).toMatch(/TAG_VERSION/);
  });

  /** @req FR:devops-release/release.pack-only */
  it("stops after validation on a pack-only run", () => {
    const creator = release.jobs?.[CREATE_JOB] as Job & { if?: string };
    expect(creator.if).toMatch(/pack_only/);
  });

  /** @req FR:devops-release/release.secrets */
  it("has no job that fails on missing e2e secrets", () => {
    expect(release.jobs).not.toHaveProperty("preflight");
    expect(releaseText).not.toMatch(/are required for the release e2e/);
    expect(validateText).not.toMatch(/are required for the full e2e/);
  });

  /**
   * @req FR:devops-release/release.secrets.skip
   * @req FR:devops-release/release.pack-gate
   */
  it("always runs the pack gate and negative control, and passes all auth to the skills step", () => {
    const validate = jobsUsing(release, VALIDATE_PATH)[0][1] as Job & { with?: Record<string, unknown>; secrets?: unknown };
    expect(validate.secrets).toBe("inherit");
    expect(String(validate.with?.full)).toMatch(/pack_only/);
    for (const name of ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "E2E_GH_TOKEN"]) {
      expect(validateText).toContain(name);
    }
    const jobSteps = ((load("validate-release.yml").jobs?.validate?.steps ?? []) as (Step & { if?: string })[]);
    const neg = jobSteps.find((s) => /Negative control/.test(String(s.name)));
    expect(neg).toBeDefined();
    expect(neg!.if).toBeUndefined();
  });

  /** @req FR:e2e-gate/gate.needs-based */
  /** @req FR:e2e-gate/gate.no-claude-auth */
  /** @req FR:e2e-gate/gate.local-mode */
  /** @req FR:e2e-gate/gate.skip-github */
  it("plans skills per available auth", () => {
    const plan = (env: Record<string, string>) =>
      execFileSync("pnpm", ["exec", "tsx", "scripts/e2e/run.ts", "--plan", "--out", fs.mkdtempSync(path.join(os.tmpdir(), "e2e-plan-"))], {
        cwd: ROOT,
        encoding: "utf8",
        env: { ...process.env, ANTHROPIC_API_KEY: "", CLAUDE_CODE_OAUTH_TOKEN: "", GH_TOKEN: "", ...env },
      });
    const none = plan({});
    expect(none).toMatch(/plan: run \[\]/);
    expect(none).toMatch(/::warning::.*no Claude auth/);
    expect(none).toMatch(/::warning::skills e2e: NO skills ran/);
    const local = plan({ CLAUDE_CODE_OAUTH_TOKEN: "x" });
    expect(local).toMatch(/plan: run \[init, blueprint, explore, create, change, fix, rollout, run, sitrep\] \(local mode\)/);
    expect(local).toMatch(/::warning::.*pr-review skipped \(no GitHub token/);
    const full = plan({ ANTHROPIC_API_KEY: "x", GH_TOKEN: "y" });
    expect(full).toMatch(/pr-review, pr-update, pr-loop\]/);
    expect(full).not.toMatch(/::warning::/);
  });

  /** @req FR:e2e-gate/gate.needs-based */
  it("plans without the gh CLI installed", () => {
    // CI runners may have no gh on PATH: spawnSync then returns a null stdout.
    // Link every other executable into a private bin dir. Filtering whole PATH
    // directories breaks when gh shares one (e.g. /usr/bin) with sed and uname.
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), "no-gh-bin-"));
    for (const dir of (process.env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
      let names: string[] = [];
      try { names = fs.readdirSync(dir); } catch { continue; }
      for (const name of names) {
        if (name === "gh" || name === "gh.exe") continue;
        try { fs.symlinkSync(path.join(dir, name), path.join(bin, name)); } catch { /* first PATH entry wins */ }
      }
    }
    const noGh = bin;
    const out = execFileSync(process.execPath, [path.join(ROOT, "node_modules/tsx/dist/cli.mjs"), "scripts/e2e/run.ts", "--plan", "--out", fs.mkdtempSync(path.join(os.tmpdir(), "e2e-plan-"))], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, PATH: noGh, ANTHROPIC_API_KEY: "x", CLAUDE_CODE_OAUTH_TOKEN: "", GH_TOKEN: "y" },
    });
    expect(out).toMatch(/pr-review, pr-update, pr-loop\]/);
  });

  /** @req FR:e2e-gate/gate.summary */
  it("writes a ran/skipped/why summary", () => {
    const run = fs.readFileSync(path.join(ROOT, "scripts/e2e/run.ts"), "utf8");
    expect(run).toMatch(/\| skill \| ran\/skipped \| why \|/);
    expect(run).toMatch(/GITHUB_STEP_SUMMARY/);
  });

  /** @req FR:devops-release/tag.create */
  it("commits the release version, tags it, and creates the GitHub release", () => {
    const runs = (release.jobs?.[CREATE_JOB]?.steps ?? []).map((s) => s.run ?? "").join("\n");
    expect(runs).toMatch(/git commit -m "Release v/);
    expect(runs).toMatch(/git tag -f v/);
    expect(runs).toMatch(/github-release\.sh publish/);
  });

  /** @req FR:devops-release/tag.create */
  it("pushes release commits from the detached checkout", () => {
    // checkout of a SHA or tag leaves no local main, so a bare `git push origin main` fails
    expect(releaseText).not.toMatch(/git push origin main\b/);
    expect(releaseText).toMatch(/git push origin HEAD:main/);
  });

  /** @req FR:devops-release/tag.rerun */
  it("reuses an existing tag and GitHub release", () => {
    expect(releaseText).toMatch(/git ls-remote --exit-code --tags origin/);
    // stub curl answers by "METHOD URL" and logs each call, so each publish path runs for real
    const stub = fs.mkdtempSync(path.join(os.tmpdir(), "relpub-"));
    const log = path.join(stub, "calls.log");
    const publish = (tagLookup: string, list: string) => {
      fs.writeFileSync(log, "");
      const curl = [
        "#!/bin/sh",
        "cat > /dev/null",
        'm=""; p=""; for a; do [ "$p" = "-X" ] && m="$a"; p="$a"; u="$a"; done',
        'echo "$m $u" >> "$LOG"',
        'case "$m $u" in',
        `  "GET "*/releases/tags/*) printf '%s' '${tagLookup}' ;;`,
        `  "GET "*/releases?*) printf '%s' '${list}' ;;`,
        `  "POST "*) printf '%s' '{"id":8,"draft":true}201' ;;`,
        `  "PATCH "*) printf '%s' '{}200' ;;`,
        "esac",
      ].join("\n");
      fs.writeFileSync(path.join(stub, "curl"), curl + "\n", { mode: 0o755 });
      execFileSync(BASH, [RELEASE_SCRIPT, "publish", "v9.9", "Release v9.9", "Notes"], {
        env: {
          PATH: `${stub}:${path.dirname(process.execPath)}:/usr/bin:/bin`,
          GH_TOKEN: "t",
          GITHUB_REPOSITORY: "o/r",
          LOG: log,
        },
        stdio: "pipe",
      });
      return fs.readFileSync(log, "utf8").trim().split("\n").map((l) => l.replace(/ \S*\/repos\/o\/r/, " "));
    };
    // a draft from an earlier run is not visible to the tag lookup: reuse and publish it, never a second draft
    expect(publish('{}404', '[{"id":7,"draft":true,"tag_name":"v9.9"}]200')).toEqual([
      "GET /releases/tags/v9.9",
      "GET /releases?per_page=100",
      "PATCH /releases/7",
    ]);
    // no release at all: create a draft, then publish it
    expect(publish('{}404', '[]200')).toEqual([
      "GET /releases/tags/v9.9",
      "GET /releases?per_page=100",
      "POST /releases",
      "PATCH /releases/8",
    ]);
    // already published: reuse it and change nothing
    expect(publish('{"id":5,"draft":false}200', "[]200")).toEqual(["GET /releases/tags/v9.9"]);
  });

  /** @req FR:devops-release/tag.release-api */
  it("looks up the latest release tag and its commit, with errors on stderr", () => {
    const stub = fs.mkdtempSync(path.join(os.tmpdir(), "rellook-"));
    const lookup = (args: string[], body: string) => {
      fs.writeFileSync(path.join(stub, "curl"), `#!/bin/sh\ncat > /dev/null\nprintf '%s' '${body}'\n`, { mode: 0o755 });
      try {
        const out = execFileSync(BASH, [RELEASE_SCRIPT, ...args], {
          env: { PATH: `${stub}:/usr/bin:/bin:${path.dirname(process.execPath)}`, GH_TOKEN: "t", GITHUB_REPOSITORY: "o/r" },
          stdio: "pipe",
        });
        return { status: 0, out: String(out), err: "" };
      } catch (e) {
        const x = e as { status: number | null; stdout?: Buffer; stderr?: Buffer };
        return { status: x.status, out: String(x.stdout ?? ""), err: String(x.stderr ?? "") };
      }
    };
    expect(lookup(["latest-tag"], '{"tag_name":"v1.2"}200')).toEqual({ status: 0, out: "v1.2", err: "" });
    expect(lookup(["tag-sha", "v1.2"], '{"object":{"sha":"abc123"}}200')).toEqual({ status: 0, out: "abc123", err: "" });
    // a failed lookup prints nothing to stdout, so TAG=$(...) gets no junk, and the error reaches the log
    expect(lookup(["tag-sha", "nope"], "{}404")).toEqual({ status: 1, out: "", err: expect.stringMatching(/::error::tag nope not found/) });
  });

  /** @req FR:devops-release/tag.release-api */
  it("creates the release through the REST API without the gh CLI", () => {
    const script = fs.readFileSync(RELEASE_SCRIPT, "utf8");
    expect(script).toMatch(/curl/);
    expect(script).toMatch(/GH_TOKEN/);
    expect(script).toMatch(/api POST "\/releases"/);
    expect(script).toMatch(/api PATCH /);
    // create as a draft, then publish
    expect(script).toMatch(/"draft":\s*true/);
    expect(script).toMatch(/"draft":\s*false/);
    for (const file of ["release.yml", "publish.yml"]) {
      const runs = JSON.stringify(Object.values(load(file).jobs ?? {}).flatMap((j) => (j.steps ?? []).map((s) => s.run ?? "")));
      expect({ file, usesGh: /(^|[\s"$(;|&])gh\s/.test(runs.replace(/\\n/g, " ")) }).toEqual({ file, usesGh: false });
    }
    expect(script).not.toMatch(/(^|[\s$(])gh\s/m);
  });

  /** @req FR:devops-release/tag.release-api */
  it("only reads the release API when run in check mode", () => {
    const script = fs.readFileSync(RELEASE_SCRIPT, "utf8");
    const check = script.slice(script.indexOf("check)"), script.indexOf("publish)"));
    expect(check).not.toMatch(/api (POST|PATCH|PUT|DELETE)/);
  });

  /** @req FR:devops-release/release.preview.tooling */
  it("makes a dry run check the release tooling without creating a release", () => {
    const steps = release.jobs?.[CREATE_JOB]?.steps ?? [];
    const check = steps.find((s) => /github-release\.sh check/.test(s.run ?? ""));
    expect(String(check?.if)).toMatch(/inputs\.dry_run/);
    expect(String(check?.if)).not.toMatch(/!inputs\.dry_run/);
    const create = steps.find((s) => /github-release\.sh publish/.test(s.run ?? ""));
    expect(String(create?.if)).toMatch(/!inputs\.dry_run/);
  });

  /** @req FR:devops-release/release.preview.tooling */
  it("fails the check when a needed tool is missing or the API is unreachable", () => {
    const stub = fs.mkdtempSync(path.join(os.tmpdir(), "relchk-"));
    const run = (extraPath: string, curlBody: string) => {
      // like real `curl -K -`, read stdin first: exiting early breaks the pipe and fails the script at random
      fs.writeFileSync(path.join(stub, "curl"), curlBody.replace("#!/bin/sh\n", "#!/bin/sh\n/bin/cat >/dev/null\n"), { mode: 0o755 });
      // absolute bash path: a stripped PATH must not stop the script from starting
      try {
        const out = execFileSync(BASH, [RELEASE_SCRIPT, "check", "v9.9", "Release", "Notes"], {
          env: { PATH: extraPath, GH_TOKEN: "t", GITHUB_REPOSITORY: "o/r" },
          stdio: "pipe",
        });
        return { status: 0, out: String(out) };
      } catch (e) {
        // errors go to stderr, so a caller's $(...) capture does not swallow them
        const err = e as { status: number | null; stdout?: Buffer; stderr?: Buffer };
        return { status: err.status, out: String(err.stderr ?? "") };
      }
    };
    const nodeDir = path.dirname(process.execPath);
    const base = `${stub}:${nodeDir}:/usr/bin:/bin`;
    // 404 means no release yet: reachable, so the check passes
    expect(run(base, '#!/bin/sh\nprintf "{}404"\n')).toMatchObject({ status: 0, out: expect.stringMatching(/no release yet/) });
    // an unreachable or unauthorized API fails the check
    expect(run(base, '#!/bin/sh\nprintf "{}401"\n')).toMatchObject({ status: 1, out: expect.stringMatching(/HTTP 401/) });
    // a missing tool (node, git, npm are off PATH) fails the check: the script itself runs and names it
    const missing = run(stub, "#!/bin/sh\n");
    expect(missing.status).toBe(1);
    expect(missing.out).toMatch(/'node' is required/);
  });

  /** @req FR:devops-release/tag.stale-local */
  /** @req FR:devops-release/release.preview.clean */
  it("survives a stale local tag and drops the dry run tag", () => {
    const steps = release.jobs?.[CREATE_JOB]?.steps ?? [];
    const create = steps.find((s) => s.name === "Create tag");
    expect(create?.run).toMatch(/git tag -f v/);
    const cleanup = steps.find((s) => s.name === "Remove dry run tag");
    expect(cleanup?.run).toMatch(/git tag -d v/);
    expect(String(cleanup?.if)).toMatch(/always\(\)[\s\S]*inputs\.dry_run/);
    // the exists guard stays remote-only: a local-only tag must not send the build to a tag that is not published
    expect(releaseText).toMatch(/git ls-remote --exit-code --tags origin/);
  });

  /** @req FR:devops-release/tag.bump */
  it("bumps to the next dev version unless main is already past the release", () => {
    expect(releaseText).toMatch(/Main is already past/);
    expect(releaseText).toMatch(/Bump version to/);
  });

  /** @req FR:devops-release/npm.oidc */
  it("publishes with trusted publishing and no stored npm token", () => {
    expect(publishText).toMatch(/id-token: write/);
    expect(publishText).not.toMatch(/NPM_TOKEN|NODE_AUTH_TOKEN:/);
  });

  /** @req FR:devops-release/npm.idempotent */
  it("skips publishing when the version is already on npm", () => {
    expect(publishText).toMatch(/already on npm; skipping publish/);
  });

  /** @req FR:devops-release/npm.verify */
  it("retries the npm verify and fails when the version never appears", () => {
    expect(publishText).toMatch(/seq 1 20/);
    expect(publishText).toMatch(/is not on npm after publishing/);
  });

  /** @req FR:devops-release/npm.smoke */
  it("installs the published version from npm and runs catalyst check", () => {
    expect(validateText).toMatch(/npx --no-install catalyst check/);
    const smoke = Object.values(release.jobs ?? {}).find((j) => j.with?.smoke);
    expect(smoke).toBeDefined();
  });

  /** @req FR:devops-release/release.order.post */
  it("updates the listing only after the npm publish", () => {
    const [publishName] = jobsUsing(release, PUBLISH_PATH)[0];
    const marketplace = Object.values(release.jobs ?? {}).find((j) =>
      (j.steps ?? []).some((s) => (s.run ?? "").includes("--publish")),
    );
    expect(needsOf(marketplace!)).toContain(publishName);
  });

  /** @req FR:devops-release/listing.skip */
  it("warns and skips the listing update when its token is missing", () => {
    expect(releaseText).toMatch(/AI_PLUGINS_TOKEN is not set; skipping/);
  });

  /** @req FR:devops-release/release.input */
  it("takes an optional version, a dry-run flag, and a pack-only flag", () => {
    const inputs = (release.on as { workflow_dispatch: { inputs: Record<string, unknown> } }).workflow_dispatch.inputs;
    expect(inputs).toHaveProperty("version");
    expect(inputs).toHaveProperty("dry_run");
    expect(inputs).toHaveProperty("pack_only");
  });

  /** @req FR:devops-release/release.@workflow */
  it("is dispatched manually", () => {
    expect(release.on).toHaveProperty("workflow_dispatch");
  });

  /** @req AC:devops-release/no-token */
  it("has no npm token anywhere in the pipeline", () => {
    for (const text of [releaseText, publishText, validateText]) {
      expect(text).not.toMatch(/secrets\.NPM_TOKEN/);
    }
  });
});

describe("release node setup", () => {
  const release = load("release.yml");

  /** @req FR:devops-release/release.version */
  /** @req FR:devops-release/release.preview-gate */
  it("sets up node before any step that runs node", () => {
    for (const [name, job] of Object.entries(release.jobs ?? {})) {
      const steps = job.steps ?? [];
      const firstNode = steps.findIndex((s) => /(^|[\s$(])node\s/.test(s.run ?? ""));
      if (firstNode === -1) continue;
      const setup = steps.findIndex((s) => s.uses?.startsWith("actions/setup-node"));
      expect({ job: name, setupBeforeNode: setup !== -1 && setup < firstNode }).toEqual({
        job: name,
        setupBeforeNode: true,
      });
    }
  });
});

describe("npm provenance runner", () => {
  const publish = load("publish.yml");
  const release = load("release.yml");
  const SELF_HOSTED = /self-hosted/;
  const runsOnOf = (job: Job): string =>
    JSON.stringify((job as { "runs-on"?: unknown })["runs-on"] ?? "");

  /**
   * npm trusted publishing attaches provenance, which sigstore rejects from a
   * self-hosted runner. A dry run skips publish, so this check is how the
   * mistake is caught before a real release. It reads workflow files only and
   * never writes to the registry.
   *
   * @req FR:devops-release/npm.hosted-runner
   * @req FR:devops-release/npm.hosted-runner.preview
   */
  it("runs every OIDC publish job on a GitHub-hosted runner", () => {
    const oidcJobs = Object.entries(publish.jobs ?? {}).filter(
      ([, job]) =>
        (job as { permissions?: Record<string, string> }).permissions?.["id-token"] === "write" ||
        (job.steps ?? []).some((step) => /\bnpm publish\b/.test(step.run ?? "")),
    );

    expect(oidcJobs.length).toBeGreaterThan(0);
    for (const [, job] of oidcJobs) {
      expect(runsOnOf(job)).not.toMatch(SELF_HOSTED);
      expect(runsOnOf(job)).toMatch(/ubuntu-/);
    }
  });

  /** @req FR:devops-release/npm.hosted-runner */
  it("does not run the publish caller job on a self-hosted runner", () => {
    for (const [, job] of jobsUsing(release, PUBLISH_PATH)) {
      expect(runsOnOf(job)).not.toMatch(SELF_HOSTED);
    }
  });
});
