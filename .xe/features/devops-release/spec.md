---
id: devops-release
title: DevOps Release
description: One-dispatch release of Catalyst to GitHub and npm, gated on the exact tarball users will install.
dependencies:
  - ai-plugin
  - devops-build
  - e2e-gate
---

<!-- markdownlint-disable single-title -->

# Feature: DevOps Release

## Purpose

Let a maintainer release Catalyst with one workflow dispatch, so that what ships is exactly what was validated, a failure leaves nothing public, and any step can be rerun safely.

## Scenarios

### FR:release: Release Run

Maintainer needs to cut a release with one dispatch so that the tag, GitHub release, npm package, and marketplace listing agree on one version.

- **FR:release.@workflow**: Interface: `.github/workflows/release.yml` (Create Release), dispatched manually
- **FR:release.input** (P2):
  - Version (string, optional) — release version; defaults to the `package.json` version without `-dev`
  - Dry run (boolean) — run every stage before publish with pushes in `--dry-run` mode: no tag, release, version commit, or publish
  - Pack only (boolean) — run the pack gate only, with no tag, release, publish, or bump
- **FR:release.version** (P1): Plan MUST normalize a short version such as `0.3` to `0.3.0`
  - **FR:release.version.tag** (P1): Plan MUST name the tag without a trailing `.0` patch
  - **FR:release.version.next** (P1): Plan MUST compute the next `-dev` version
- **FR:release.order** (P1): Release MUST run plan, build, validate, create-release, and publish in that order
  - **FR:release.order.gate** (P1): Release MUST start each of those stages only after the previous stage succeeds
  - **FR:release.order.post** (P1): Release MUST run smoke and marketplace only after publish succeeds
- **FR:release.pack-only** (P2): A pack-only run MUST stop after validation, leaving no tag, release, publish, or version bump
- **FR:release.preview** (P2): A dry run MUST run every stage before publish, including create-release from the detached checkout
  - **FR:release.preview.push** (P2): A dry run MUST run pushes in `--dry-run` mode
    - **FR:release.preview.sync** (P2): A dry run MUST rebase onto current `main` before any dry-run push
  - **FR:release.preview.clean** (P2): A dry run MUST leave no tag, release, version commit, or publish
  - **FR:release.preview.tooling** (P2): A dry run MUST fail when a release tool is missing or the release API is unreachable
- **FR:release.preview-gate** (P2): Every push to main that changes `release.yml`, `.github/scripts/**`, `scripts/e2e/**`, or `package.json` MUST run a dry run
- **FR:release.secrets** (P2): Release MUST NOT fail when an e2e secret is missing
  - **FR:release.secrets.skip** (P2): Release MUST skip, with a warning, each e2e skill whose required token is not set
    > - @req FR:e2e-gate/gate.needs-based
- **FR:release.pack-gate** (P2): Release MUST run the pack gate (tarball install, `catalyst check`, `catalyst init`, negative control) before the tag

### FR:artifact: Validated Artifact

Maintainer needs the validated tarball to be the published tarball so that nothing untested reaches npm.

- **FR:artifact.build** (P1): Release MUST build the tarball once, with the release version stamped in
  > - @req FR:devops-build/build.pack
  - **FR:artifact.build.share** (P1): Release MUST share the tarball with later jobs as a workflow artifact
- **FR:artifact.validate** (P1): Validation MUST install that tarball into a clean directory and run `catalyst check` and `catalyst init` from it
  > - @req FR:e2e-gate/gate.local-build
- **FR:artifact.gate** (P1): A failed validation MUST leave no tag, GitHub release, or version bump
- **FR:artifact.publish** (P1): Publish MUST upload that same tarball without rebuilding it
- **FR:artifact.fallback** (P3): Publish MAY rebuild from a tag when run by hand with no artifact

### FR:tag: Tag and Release

Maintainer needs the git side of a release to be repeatable so that a rerun after a partial failure finishes the job.

- **FR:tag.create** (P1): Release MUST commit the release version, tag it, and create the GitHub release once validation passes
  - **FR:tag.release-api** (P1): Release MUST create and publish the GitHub release through the REST API with `curl` and the workflow token
- **FR:tag.rerun** (P1): Release MUST reuse an existing tag and GitHub release instead of failing on them
  - **FR:tag.stale-local** (P1): Release MUST NOT fail on a local tag of the release version left in the runner workspace by an earlier run
- **FR:tag.milestone** (P2): Release MUST close the milestone named for the release tag once the GitHub release exists
  - **FR:tag.milestone.clear** (P2): Release MUST close the milestone only when it has no open issues or pull requests
    - **FR:tag.milestone.clear.warn** (P2): Release MUST warn in the step summary and leave the milestone open when items remain
  - **FR:tag.milestone.tolerant** (P2): Release MUST NOT fail on a missing milestone or a milestone API error
  - **FR:tag.milestone.rerun** (P2): Release MUST NOT fail when the milestone is already closed
  - **FR:tag.milestone.rehearsal** (P2): A rehearsal MUST NOT close the milestone
- **FR:tag.bump** (P1): Release MUST bump `package.json` to the next `-dev` version, skipping the bump when main is already past the release

### FR:npm: npm Publish

Maintainer needs publishing to need no stored token so that nothing secret can leak from the repository.

- **FR:npm.oidc** (P1): Publish MUST authenticate with npm trusted publishing, with no stored npm token
  - **FR:npm.hosted-runner** (P1): Publish MUST run on a GitHub-hosted runner
    > Rationale: npm provenance rejects self-hosted runners.
    - **FR:npm.hosted-runner.preview** (P2): Release tests MUST fail when the publish job is not on a GitHub-hosted runner, with no registry write
- **FR:npm.idempotent** (P1): Publish MUST skip publishing when the version is already on npm
- **FR:npm.verify** (P1): Publish MUST fail when the package is absent from npm at the released version, retrying while the registry catches up
- **FR:npm.smoke** (P1): Release MUST install the published version from npm in a clean directory and run `catalyst check`

### FR:listing: Marketplace Listing

Maintainer needs the released plugin's marketplace entry and portable payload to follow the release so that plugin users see the new version.

- **FR:listing.skip** (P3): Release MUST warn and skip the plugin's listing update when its token is missing
  > - @req FR:ai-plugin/plugin.marketplace
  > - @req FR:ai-plugin/plugin.listing
- **FR:listing.guard** (P1): Release MUST fail the marketplace job when the tagged checkout's generator has no `--publish` mode
  - **FR:listing.guard.message** (P1): The failure MUST name the tag and say that its generator predates listing publish

### Non-functional Requirements

None

## Data Model

None

## Architecture Constraints

- **AC:no-token** (P2): The release pipeline MUST NOT depend on a stored npm token

## External Dependencies

- [npm trusted publishing](https://docs.npmjs.com/trusted-publishers) — OIDC publishing from GitHub Actions
- [GitHub reusable workflows](https://docs.github.com/en/actions/using-workflows/reusing-workflows) — `workflow_call` jobs share artifacts within one run
