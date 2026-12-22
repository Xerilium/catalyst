# PR state format

Each pull request has at most one **state comment**. It holds the PR's working state: decisions, open threads, the last report, follow-ups, and the session that last wrote it. People read it on the PR. Tools and agents read and write it through this contract, with or without a checkout of the repository.

Format version: **1**

## Use the CLI

The CLI is the easiest way to read and write state from any language. It needs only `gh`, signed in, and `npx`.

```sh
# Read
npx @xerilium/catalyst pr-state 123 --repository owner/repo

# Merge a patch and write
npx @xerilium/catalyst pr-state 123 --repository owner/repo \
  --patch '{"threads":[{"id":"r-1","text":"Rename the flag?","url":"https://github.com/owner/repo/pull/123#discussion_r1"}]}'

# Mark the state closed
npx @xerilium/catalyst pr-state 123 --repository owner/repo --patch '{"status":"closed"}'
```

Output is JSON. A read returns `{ state, id?, url? }`. A write returns `{ state, id, url, changed, redacted }`.

Without `--repository`, the CLI uses `GH_REPO` or the repository of the current folder.

In a playbook, use the `github-pr-state-get` and `github-pr-state-set` actions with the same inputs (`pr`, `patch`, `repository`).

## Find the comment

1. List the PR's conversation comments: `GET /repos/{owner}/{repo}/issues/{pr}/comments`.
2. Keep comments whose body starts with `<!-- catalyst:pr-state v=` followed by a number and ` -->`.
3. Keep only trusted authors: `author_association` is `OWNER`, `MEMBER`, or `COLLABORATOR`, or `user.type` is `Bot`. Ignore every other marker comment. Anyone can paste a marker.
4. Take the oldest by `created_at`.

No match means the PR has no state. Treat it as an empty open state at revision 0.

## Body layout

```text
<!-- catalyst:pr-state v=1 -->
⚛️ [Catalyst] PR state · open · rev 4 · updated 2026-12-17T10:00:00.000Z

### Decisions
...readable view...

<!-- catalyst:pr-state:data
{"v":1,"rev":4,"status":"open","decisions":[...],"threads":[...],"followUps":[...]}
-->
```

- **Marker**: the first line. The number is the format version.
- **View**: markdown for people. Readers MUST NOT parse it. Writers replace it on every write, so hand edits to it are lost.
- **Data**: the JSON between `<!-- catalyst:pr-state:data` and the closing `-->`. This is the state. Writers escape `<` and `>` as `<` and `>`, so text can never close the comment early. Any JSON parser decodes them.

A reader MUST stop when the marker version is newer than the versions it supports.

## State

| Field       | Type          | Notes                                                   |
| ----------- | ------------- | ------------------------------------------------------- |
| `v`         | int           | Format version: `1`                                     |
| `rev`       | int           | Revision; the writer adds 1 on each edit                |
| `status`    | string        | `open` or `closed`                                      |
| `updated`   | string?       | ISO 8601 time of the last edit                          |
| `truncated` | int?          | Items the last write cut to fit the size limit          |
| `rollout`   | string?       | Repository path of the rollout file, in a Catalyst repo |
| `decisions` | StateItem[]   | Choices made on the PR, with the reason in `text`       |
| `threads`   | StateItem[]   | Review threads and questions; `open` or `resolved`      |
| `followUps` | StateItem[]   | Work left for later; `open` or `done`                   |
| `report`    | Report?       | The last report: `summary`, `detail?`, `at`             |
| `session`   | Session?      | The last writer: `id`, `kind` (`local`/`cloud`), `url?`, `at` |

`StateItem`: `id` (1-100 characters, unique in its section and stable across writes), `text`, `status?` (`open`, `resolved`, `done`; default `open`), `url?`.

`session.id` is an opaque ID. Never put a local path, user name, or email in it.

Readers MUST ignore fields and sections they do not know. Writers MUST keep them.

## Rollouts

In a repository without Catalyst, the state comment is the only record of the PR's working state.

In a Catalyst repository, the rollout file in `.xe/rollouts/` holds the run state while work is active. Set `rollout` to its path. Do not copy the rollout's content into the state.

## Write

A write merges a **patch** into the current state:

- `decisions`, `threads`, `followUps`: each item replaces the item with the same `id`, or goes at the end.
- `report`, `session`: replaced whole.
- Any other field: replaced. `v`, `rev`, `updated`, and `truncated` belong to the writer and are ignored in a patch.
- Sections the patch does not name stay as they are.

The writer then:

1. Skips the write when the merged state equals the current state (ignoring `rev`, `updated`, and `truncated`).
2. Sets `status` to `closed` when the PR is merged or closed, or when the patch sets it. It never deletes a state comment.
3. Adds 1 to `rev` and sets `updated`.
4. Redacts secrets (below) and cuts to fit (below).
5. When there is no state comment, creates one, then lists again. If an older trusted state comment now exists, it merges into that one and replaces its own body with a link to it.
6. Otherwise, reads the comment again just before the edit. If `updated_at` changed, it starts again from the top.
7. Edits the comment, reads it back, and checks its `rev` and `updated` are there. If not, it starts again.
8. Gives up after 3 attempts.

GitHub comment edits have no ETag, so steps 6 and 7 are how writers avoid losing each other's changes.

## Secrets

Writers replace these with `[REDACTED]` in every string before they write:

- GitHub tokens: `ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`, and `github_pat_`
- AWS access key IDs: `AKIA…` and `ASIA…`
- `Bearer …` tokens
- JWTs: `eyJ….….…`
- Private key blocks: `-----BEGIN … PRIVATE KEY-----` to `-----END … PRIVATE KEY-----`
- The value of a `password`, `passwd`, `secret`, `token`, or `key` assignment, such as `api_key: x` or `password=x`

Redaction is a safety net. Do not put secrets or personal data in state.

## Size

A body is at most 60,000 characters, below GitHub's 65,536 limit. When it is larger, the writer cuts in this order until it fits:

1. The last report's `detail`
2. Resolved threads, oldest first
3. Done follow-ups, oldest first
4. Decisions, oldest first

The marker, the session, open threads, and open follow-ups are never cut. If the body still does not fit, the write fails.
