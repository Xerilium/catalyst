#!/usr/bin/env bash
# GitHub release steps over the REST API with curl, so the release path needs no
# GitHub CLI on the self-hosted runner. Auth is GH_TOKEN (or GITHUB_TOKEN).
#
#   check   TAG       Read-only: needed tools exist and the release API answers.
#                     Rehearsals run this in place of publish.
#   publish TAG TITLE NOTES
#                     Idempotent: reuse an existing release (publishing it if it
#                     is still a draft), else create a draft and publish it.
#   latest-tag        Print the tag of the latest published release.
#   tag-sha TAG       Print the object SHA the tag ref points at.
#
# @req FR:devops-release/tag.release-api
# @req FR:devops-release/release.rehearsal.tooling
# @req FR:devops-release/tag.rerun
set -euo pipefail

TOKEN="${GH_TOKEN:-${GITHUB_TOKEN:-}}"
API="${GITHUB_API_URL:-https://api.github.com}"
REPO="${GITHUB_REPOSITORY:-}"
STATUS=""
BODY=""

require_tools() {
  local missing=0 tool
  for tool in curl node git npm; do
    if ! command -v "$tool" > /dev/null 2>&1; then
      echo >&2 "::error::'$tool' is required by the release path but is not installed on this runner"
      missing=1
    fi
  done
  [ "$missing" = 0 ] || exit 1
  if [ -z "$TOKEN" ] || [ -z "$REPO" ]; then
    echo >&2 "::error::GH_TOKEN and GITHUB_REPOSITORY must be set"
    exit 1
  fi
}

# api METHOD PATH [JSON]: sets STATUS (HTTP code) and BODY
api() {
  local method="$1" path="$2" data="${3:-}" out
  local args=(-sS -K - -X "$method" -H "Accept: application/vnd.github+json" -H "X-GitHub-Api-Version: 2022-11-28" -w '%{http_code}')
  [ -z "$data" ] || args+=(-H "Content-Type: application/json" -d "$data")
  # the token goes in on stdin (-K -), so it never shows in the runner's process list
  out=$(printf 'header = "Authorization: Bearer %s"\n' "$TOKEN" | curl "${args[@]}" "$API/repos/$REPO$path") || { echo >&2 "::error::could not reach $API"; exit 1; }
  STATUS="${out: -3}"
  BODY="${out%???}"
}

json_get() { printf '%s' "$BODY" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));const v=process.argv[1].split(".").reduce((o,k)=>o?.[k],d);process.stdout.write(String(v??""))' "$1"; }
# find_draft TAG: the tag lookup skips drafts, so search the release list; sets BODY to the draft, or empty
find_draft() {
  api GET "/releases?per_page=100"
  [ "$STATUS" = 200 ] || { echo >&2 "::error::list of releases failed (HTTP $STATUS): $BODY"; exit 1; }
  BODY=$(printf '%s' "$BODY" | node -e 'const r=JSON.parse(require("fs").readFileSync(0,"utf8")).find(x=>x.draft&&x.tag_name===process.argv[1]);if(r)process.stdout.write(JSON.stringify(r))' "$1")
}
json_str() { node -p 'JSON.stringify(process.argv[1])' "$1"; }

cmd="${1:-}"
case "$cmd" in
  check)
    tag="${2:?tag required}"
    require_tools
    api GET "/releases/tags/$tag"
    case "$STATUS" in
      200) echo "Release API reachable; $tag already has a release" ;;
      404) echo "Release API reachable; $tag has no release yet" ;;
      *) echo >&2 "::error::release API answered HTTP $STATUS for $tag (token or permissions?)"; exit 1 ;;
    esac
    ;;
  publish)
    tag="${2:?tag required}"; title="${3:?title required}"; notes="${4:?notes required}"
    require_tools
    api GET "/releases/tags/$tag"
    [ "$STATUS" != 404 ] || find_draft "$tag"
    if [ "$STATUS" = 200 ] && [ -z "$BODY" ]; then
      payload='{"tag_name": '"$(json_str "$tag")"', "name": '"$(json_str "$title")"', "body": '"$(json_str "$notes")"', "draft": true}'
      api POST "/releases" "$payload"
      [ "$STATUS" = 201 ] || { echo >&2 "::error::create release failed (HTTP $STATUS): $BODY"; exit 1; }
    elif [ "$STATUS" != 200 ]; then
      echo >&2 "::error::lookup of release $tag failed (HTTP $STATUS): $BODY"; exit 1
    else
      echo "Release $tag already exists; reusing it"
    fi
    if [ "$(json_get draft)" = "true" ]; then
      api PATCH "/releases/$(json_get id)" '{"draft": false}'
      [ "$STATUS" = 200 ] || { echo >&2 "::error::publish release failed (HTTP $STATUS): $BODY"; exit 1; }
      echo "Published release $tag"
    fi
    ;;
  latest-tag)
    api GET "/releases/latest"
    [ "$STATUS" = 200 ] || { echo >&2 "::error::no latest release (HTTP $STATUS)"; exit 1; }
    json_get tag_name
    ;;
  tag-sha)
    tag="${2:?tag required}"
    api GET "/git/ref/tags/$tag"
    [ "$STATUS" = 200 ] || { echo >&2 "::error::tag $tag not found (HTTP $STATUS)"; exit 1; }
    json_get object.sha
    ;;
  *)
    echo "usage: github-release.sh check TAG | publish TAG TITLE NOTES | latest-tag | tag-sha TAG" >&2
    exit 2
    ;;
esac
