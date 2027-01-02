/**
 * The fakes of the end-to-end run: GitHub (API and PR pages), a `claude` that starts no agent, and the fixture transcript. Every server listens on 127.0.0.1 only.
 * Nothing here reaches the network or the real data of the owner.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ME = 'e2e-me';
const OTHER = 'e2e-other';
const NOW = Date.now();
const iso = (minAgo) => new Date(NOW - minAgo * 60_000).toISOString();

/** The PRs of the fixture. Own: 11 and 13. Others: 12 and 14. */
const PRS = [
  { number: 11, title: 'Add the export button', author: ME, draft: false },
  { number: 12, title: 'Fix the login redirect', author: OTHER, draft: false, requested: [ME] },
  { number: 13, title: 'Draft the settings page', author: ME, draft: true },
  { number: 14, title: 'Update the dependency table', author: OTHER, draft: false },
];

/** A heavy board: E2E_PRS sets the count; the extra PRs spread over twenty repos. */
for (let i = 0; i < Math.max(0, Number(process.env.E2E_PRS || 0) - PRS.length); i++) PRS.push({ number: 100 + i, title: `Generated PR ${i}`, author: i % 2 ? OTHER : ME, draft: i % 7 === 0, repo: `acme/app${i % 20}`, requested: i % 2 ? [ME] : [] });

const node = (p, repo = p.repo || 'acme/app') => ({
  id: `PR_${p.number}`, url: `https://github.com/${repo}/pull/${p.number}`, number: p.number, title: p.title, isDraft: p.draft, createdAt: iso(600), updatedAt: iso(p.number),
  body: 'A fixture PR.', headRefOid: `sha${p.number}`, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: null, milestone: null, isCrossRepository: false,
  timelineItems: { nodes: [] }, repository: { nameWithOwner: repo }, author: { __typename: 'User', login: p.author }, labels: { nodes: [] },
  assignees: { nodes: [] }, reviewRequests: { nodes: (p.requested ?? []).map((l) => ({ requestedReviewer: { login: l } })) },
  reviews: { pageInfo: { hasNextPage: false, hasPreviousPage: false }, nodes: [] }, comments: { pageInfo: { hasNextPage: false, hasPreviousPage: false }, nodes: [] },
  reviewThreads: { pageInfo: { hasNextPage: false, hasPreviousPage: false }, nodes: [] }, files: { pageInfo: { hasNextPage: false, hasPreviousPage: false }, nodes: [{ path: 'src/a.ts', additions: 3, deletions: 1 }] },
  commits: { nodes: [{ commit: { committedDate: iso(30), oid: `sha${p.number}`, statusCheckRollup: { state: 'SUCCESS', contexts: { pageInfo: { hasNextPage: false }, nodes: [] } } } }] },
});

/** The GraphQL answer for any query of the reader: every PR node holds every field the reader asks for. */
function graphql(query, vars = {}) {
  const all = PRS.map((p) => node(p));
  let nodes = all;
  const data = {};
  for (const m of query.matchAll(/(\w+): repository\(owner: "([^"]+)", name: "([^"]+)"\) \{ (pullRequests?)/g)) {
    const [, alias, owner, name, kind] = m;
    const repoNodes = all.filter((n) => n.repository.nameWithOwner.toLowerCase() === `${owner}/${name}`.toLowerCase());
    if (kind === 'pullRequests') data[alias] = { pullRequests: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: repoNodes } };
    else {
      const n = Number(new RegExp(`${alias}: repository[^]*?pullRequest\\(number: (\\d+)\\)`).exec(query)?.[1] ?? 0);
      const p = repoNodes.find((x) => x.number === n);
      data[alias] = { pullRequest: p ?? null };
    }
  }
  if (/search\(/.test(query)) {
    const size = Number(/first: (\d+)/.exec(query)?.[1] ?? 100);
    const from = Number(vars.after ?? 0) || 0;
    data.search = { issueCount: nodes.length, pageInfo: { hasNextPage: from + size < nodes.length, endCursor: String(from + size) }, nodes: nodes.slice(from, from + size) };
  }
  if (/nodes\(ids:/.test(query)) data.nodes = all;
  nodes = all;
  return { data };
}

/** The page of a PR in the pane: it has a body that is not blank, and a title that names the PR. */
const prPage = (n) => `<!doctype html><html><head><title>PR ${n} fixture</title></head><body style="margin:0;background:#2b6cb0;color:#fff;font:28px sans-serif"><h1 id="fixture-pr">Fixture PR ${n}</h1><div style="height:2000px"></div></body></html>`;

async function startGithub(log = []) {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      log.push(`${req.method} ${req.url.split('?')[0]}`);
      const send = (code, obj, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json', 'x-ratelimit-remaining': '4999', 'x-ratelimit-limit': '5000', ...headers }); res.end(JSON.stringify(obj)); };
      if (req.url === '/user') return send(200, { login: ME });
      if (req.url.startsWith('/graphql')) { let q = ''; let vars = {}; try { const j = JSON.parse(body); q = String(j.query ?? ''); vars = j.variables ?? {}; } catch { /* none */ } return send(200, graphql(q, vars)); }
      if (req.url.startsWith('/search/issues')) return send(200, { total_count: PRS.length, items: PRS.slice((Number(new URL(req.url, 'http://x').searchParams.get('page') || 1) - 1) * 100, Number(new URL(req.url, 'http://x').searchParams.get('page') || 1) * 100).map((p) => ({ number: p.number, title: p.title, html_url: `https://github.com/${p.repo || 'acme/app'}/pull/${p.number}`, repository_url: `https://api.github.com/repos/${p.repo || 'acme/app'}`, user: { login: p.author }, pull_request: {}, updated_at: iso(p.number), created_at: iso(600), draft: p.draft, node_id: `PR_${p.number}`, labels: [] })) });
      if (req.method === 'GET') return send(200, req.url.includes('/pulls') || req.url.includes('/search') ? [] : {});
      return send(200, {});
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { origin: `http://127.0.0.1:${server.address().port}`, port: server.address().port, log, close: () => new Promise((ok) => server.close(ok)), prPage };
}

/** A `claude` that starts no agent: it answers `--version`, auth checks, and any prompt with one result line. A wrapper bin for the identity case sits in `bin`. */
function writeClaude(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'claude');
  fs.writeFileSync(file, `#!/bin/bash
case "$*" in
  *--version*) echo "2.1.0 (Claude Code)"; exit 0;;
  *"auth status"*) echo '{"loggedIn":true}'; exit 0;;
esac
line=''
IFS= read -r -t 2 line
answer='Fixture run done.'
case "$line$*" in *'single word OK'*) answer='OK';; esac
echo '{"type":"system","subtype":"init","session_id":"e2e-session-0001"}'
echo "{\\"type\\":\\"result\\",\\"subtype\\":\\"success\\",\\"is_error\\":false,\\"result\\":\\"$answer\\",\\"session_id\\":\\"e2e-session-0001\\"}"
`, { mode: 0o755 });
  return file;
}

/** A transcript file of one session: a user line and an assistant line. */
function writeTranscript(home, cwd, id) {
  const dir = path.join(home, '.claude', 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const line = (type, text, n) => JSON.stringify({ type, uuid: `t${n}`, parentUuid: n > 1 ? `t${n - 1}` : null, isSidechain: false, userType: 'external', cwd, version: '2.1.0', sessionId: id, timestamp: iso(20 - n), message: { role: type, content: [{ type: 'text', text }] } });
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), [line('user', 'What does this PR change?', 1), line('assistant', 'It adds the export button to the toolbar.', 2)].join('\n') + '\n');
}

module.exports = { ME, OTHER, PRS, startGithub, writeClaude, writeTranscript, prPage };
