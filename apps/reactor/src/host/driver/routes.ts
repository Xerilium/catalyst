/**
 * The driver routes. The host handler checks the origin before it calls them, and no answer carries a token or a prompt.
 */
import { readJsonObject, sendJson } from '../http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { whenOf, type Driver } from './driver';
import type { Preflight } from './preflight';
import type { SignIn } from './signin';
import { choicePatch, PROMPT_CHOICES } from './prompts';
import { OUTCOME } from './resolved';
import { runFacts, type PromptChoiceId, type Run, type Verification } from './types';

export interface DriverRoutes {
  /** Answers true when the path is one of its own. */
  handle(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean>;
}

const json = sendJson;
const no = (res: ServerResponse) => json(res, 405, { message: 'Method not allowed.' });

/** A small JSON body; an empty or bad one is `{}`. */
const body = (req: IncomingMessage): Promise<Record<string, unknown>> => readJsonObject(req);

/** The settings the routes read and save, for a place choice of a setup prompt. @req FR:reactor/sweep-driver/cloud.hold.choices */
export interface RouteSettings { values(): Record<string, string>; put(patch: Record<string, string>): void }

/** Only the fields of `Run`: nothing else of a run reaches a page. @req FR:reactor/sweep-driver/registry.private.body */
/** A run with no AI is a `check` of kind `status`, so a page groups it apart from the sessions. @req FR:reactor/sweep-driver/governor.sessions.ai */
export const publicRun = (r: Run): Run => ({
  when: whenOf(r.endedAt ?? r.startedAt),
  id: r.id, key: r.key, ...(r.kind === 'update-status' ? { kind: 'status' as unknown as Run['kind'], backend: 'check' } : { kind: r.kind, backend: r.backend }), startedAt: r.startedAt, status: r.status, servers: r.servers, attempt: r.attempt,
  ...(r.pid !== undefined ? { pid: r.pid } : {}), ...(r.cpu !== undefined ? { cpu: r.cpu } : {}), ...(r.memMB !== undefined ? { memMB: r.memMB } : {}),
  ...(r.request ? { request: r.request } : {}), ...(r.endedAt ? { endedAt: r.endedAt } : {}), ...(r.error ? { error: r.error } : {}), ...(r.exitCode !== undefined ? { exitCode: r.exitCode } : {}),
  // @req FR:reactor/sweep-driver/registry.record.pr @req FR:reactor/sweep-driver/registry.record.command
  ...(r.url ? { url: r.url } : {}), ...(r.sessionId ? { sessionId: r.sessionId } : {}), ...runFacts(r),
});

/**
 * @req FR:reactor/sweep-driver/switch.@http
 * @req FR:reactor/sweep-driver/switch.@http.get
 * @req FR:reactor/sweep-driver/switch.@http.pause
 * @req FR:reactor/sweep-driver/breaker.resume
 * @req FR:reactor/sweep-driver/breaker.resume.guard
 * @req FR:reactor/sweep-driver/registry.@http
 * @req FR:reactor/sweep-driver/registry.@http.list
 * @req FR:reactor/sweep-driver/registry.@http.stop
 * @req FR:reactor/sweep-driver/registry.@http.events
 * @req FR:reactor/sweep-driver/preflight.check.@http
 * @req FR:reactor/sweep-driver/monitor.clear.@http
 * @req FR:reactor/sweep-driver/registry.private
 * @req FR:reactor/sweep-driver/registry.private.body
 * @req FR:reactor/sweep-driver/governor.top.@http
 * @req FR:reactor/sweep-driver/verify.@http
 * @req FR:reactor/sweep-driver/governor.hold.live
 * @req FR:reactor/sweep-driver/live.savestop
 * @req FR:reactor/sweep-driver/cloud.hold.@http
 * @req FR:reactor/sweep-driver/cloud.local
 */
export function createDriverRoutes(driver: Driver, preflight?: () => Promise<Preflight>, verify?: () => Promise<Verification>, settings?: RouteSettings, signIn?: Pick<SignIn, 'start' | 'running'>): DriverRoutes {
  return {
    async handle(req, res, path) {
      const method = req.method ?? 'GET';
      // The decision panel: read a set, save its draft, answer it, or dismiss it. @req FR:reactor/decisions/submit.@http
      const dq = /^\/api\/decisions\/([^/]+)(?:\/(draft|answer|dismiss))?$/.exec(path);
      if (dq) {
        const id = decodeURIComponent(dq[1]!);
        const act = dq[2];
        if (!act) { const s = driver.questionView(id); if (method !== 'GET') no(res); else if (!s) json(res, 404, { message: 'This question is gone.' }); else json(res, 200, s); return true; }
        if (method !== 'POST' && !(act === 'draft' && method === 'PUT')) { no(res); return true; }
        const b = await body(req);
        const answers = Array.isArray(b.answers) ? (b.answers as import('@xerilium/catalyst-queue/question').Answer[]) : [];
        if (act === 'draft') { json(res, driver.questionDraft(id, answers) ? 200 : 404, { saved: true }); return true; }
        if (act === 'dismiss') { json(res, driver.questionDismiss(id) ? 200 : 404, {}); return true; }
        const r = await driver.questionAnswer(id, answers, { stale: b.stale === true });
        json(res, r.status, r.message ? { message: r.message } : { posted: r.posted, commentUrl: r.commentUrl });
        return true;
      }
      if (path === '/api/driver') { if (method !== 'GET') no(res); else json(res, 200, driver.view()); return true; }
      if (path === '/api/driver/usage') { if (method !== 'GET') no(res); else json(res, 200, await driver.usage(Number(new URL(req.url ?? path, 'http://host').searchParams.get('top') ?? undefined) || undefined)); return true; }
      if (path === '/api/driver/preflight') {
        if (method !== 'GET' || !preflight) { no(res); return true; }
        // A check also samples, so a wait that no longer applies ends now. @req FR:reactor/sweep-driver/governor.hold.live
        const p = await preflight();
        await driver.sample();
        json(res, 200, p);
        return true;
      }
      if (path === '/api/driver/verify') {
        if (method !== 'POST' || !verify) no(res); else json(res, 200, await verify());
        return true;
      }
      // The sign-in of Claude Code starts here; the host checks again and resumes by itself when it is valid. @req FR:reactor/sweep-driver/signin.start
      if (path === '/api/driver/sign-in') {
        if (method !== 'POST' || !signIn) { no(res); return true; }
        const r = signIn.start();
        json(res, 202, { message: r.started ? 'Signing in to Claude Code. Reactor checks again when you finish.' : 'The sign-in is already open.', ...driver.view() });
        return true;
      }
      if (path === '/api/driver/drain') {
        if (method !== 'POST') { no(res); return true; }
        const b = await body(req) as { on?: unknown };
        // Cancel of the wait also ends the wait of the shell, so the app does not quit later.
        if (b?.on === false) driver.quitAction('cancel');
        driver.drain(b?.on !== false);
        json(res, 200, { message: driver.draining() ? 'Reactor starts no new run, and quits when the running ones finish.' : 'Reactor starts runs again.', ...driver.view() });
        return true;
      }
      if (path === '/api/driver/quit') {
        if (method !== 'POST') { no(res); return true; }
        const b = await body(req) as { action?: unknown };
        if (b?.action !== 'now' && b?.action !== 'cancel' && b?.action !== 'snooze') { json(res, 400, { error: 'Say what to do: now, cancel, or snooze.' }); return true; }
        const ok = driver.quitAction(b.action);
        json(res, ok ? 200 : 409, { message: ok ? (b.action === 'now' ? 'Reactor quits now.' : b.action === 'cancel' ? 'Reactor stays open.' : 'Reactor waits one more minute.') : 'No quit waits.', ...driver.view() });
        return true;
      }
      if (path === '/api/driver/pause' || path === '/api/driver/resume') {
        if (method !== 'POST') { no(res); return true; }
        // A resume with nothing to resume is a conflict, so a second one changes nothing. @req FR:reactor/sweep-driver/breaker.resume.guard
        // A hold for a sign-in is no pause: its Resume starts the sign-in. @req FR:reactor/sweep-driver/signin.start
        if (path.endsWith('/resume') && !driver.paused() && signIn && driver.view().signIn) { const r = signIn.start(); json(res, 202, { message: r.started ? 'Signing in to Claude Code. Reactor checks again when you finish.' : 'The sign-in is already open.', ...driver.view() }); return true; }
        if (path.endsWith('/resume') && !driver.paused()) { json(res, 409, { message: 'Auto-sweep is not paused, so there is nothing to resume.' }); return true; }
        // A resume checks again, so the driver does not start only to stop. @req FR:reactor/sweep-driver/breaker.resume
        if (path.endsWith('/resume') && preflight) {
          const p = await preflight();
          // A resume that the sign-in blocks starts the sign-in. @req FR:reactor/sweep-driver/signin.start
          if (!p.ok && signIn && p.checks.some((c) => c.id === 'auth' && !c.ok)) { const r = signIn.start(); json(res, 202, { message: r.started ? 'Signing in to Claude Code. Reactor checks again when you finish.' : 'The sign-in is already open.', ...driver.view() }); return true; }
          if (!p.ok) { json(res, 409, { message: `Cannot resume yet: ${p.checks.filter((c) => !c.ok && !c.optional).map((c) => c.reason).join(' ')}` }); return true; }
        }
        if (path.endsWith('/pause')) driver.pause(); else driver.resume();
        json(res, 200, driver.view());
        return true;
      }
      // The fallback of the flyout menu: an owner click only. @req FR:reactor/sweep-driver/queue.rebuild
      // @req FR:reactor/sweep-driver/decision.retry
      // @req FR:reactor/sweep-driver/decision.cloud
      if (path === '/api/driver/blocked/retry') {
        if (method !== 'POST') { no(res); return true; }
        const key = String(((await body(req)) as { key?: unknown } | undefined)?.key ?? '');
        if (!driver.retryBlocked(key)) { json(res, 404, { message: 'This row is gone.' }); return true; }
        json(res, 202, driver.view());
        return true;
      }
      if (path === '/api/driver/status/retry') {
        if (method !== 'POST') { no(res); return true; }
        const key = String(((await body(req)) as { key?: unknown } | undefined)?.key ?? '');
        if (!/^[\w.-]+\/[\w.-]+#\d+$/.test(key)) { json(res, 400, { message: 'Name the PR to retry.' }); return true; }
        driver.retryStatus(key);
        json(res, 202, driver.view());
        return true;
      }
      if (path === '/api/driver/rebuild-queue') {
        if (method !== 'POST') { no(res); return true; }
        await driver.rebuildQueue();
        json(res, 200, driver.view());
        return true;
      }
      // Settings > Storage: Clean up now. An owner click only. @req FR:reactor/sweep-driver/run.worktree.clean
      if (path === '/api/driver/clean-worktrees') {
        if (method !== 'POST') { no(res); return true; }
        json(res, 200, await driver.cleanWorktrees());
        return true;
      }
      if (path === '/api/driver/sweep-now') {
        if (method !== 'POST') { no(res); return true; }
        // The PRs in view go to the front. @req FR:reactor/sweep-driver/sweep.now.front
        const keys = (await body(req).catch(() => ({} as Record<string, unknown>))).view;
        if (!await driver.sweepNow(Array.isArray(keys) ? keys.filter((k): k is string => typeof k === 'string') : undefined)) { json(res, 409, { message: 'The queue is paused.' }); return true; }
        json(res, 200, driver.view());
        return true;
      }
      // The requests of one PR with the states each went through. @req FR:reactor/sweep-driver/request.trail
      if (path === '/api/driver/requests') {
        if (method !== 'GET') { no(res); return true; }
        const key = new URL(req.url ?? '', 'http://x').searchParams.get('key') ?? '';
        if (!/^[\w.-]+\/[\w.-]+#\d+$/.test(key)) { json(res, 400, { message: 'Send the key of the PR, such as owner/repo#12.' }); return true; }
        json(res, 200, { key, requests: driver.requests(key) });
        return true;
      }
      // Add the WIP label to a repo, on the owner's click. @req FR:reactor/sweep-driver/wip.nolabel.add
      const label = path.match(/^\/api\/driver\/wip-label\/([\w.-]+\/[\w.-]+)$/);
      if (label) {
        if (method !== 'POST') { no(res); return true; }
        try { await driver.addWipLabel(label[1]!); } catch (e) { json(res, 502, { message: e instanceof Error ? e.message : 'GitHub refused the label.' }); return true; }
        json(res, 200, driver.view());
        return true;
      }
      // Start anyway: the requests that wait for memory start once. @req FR:reactor/sweep-driver/run.now.load
      if (path === '/api/driver/start-anyway') {
        if (method !== 'POST') { no(res); return true; }
        driver.startAnyway();
        json(res, 200, driver.view());
        return true;
      }
      // Stop and save, and Force stop: global actions of the Auto-sweep flyout. @req FR:reactor/sweep-driver/stop.all
      if (path === '/api/driver/stop-save' || path === '/api/driver/force-stop') {
        if (method !== 'POST') { no(res); return true; }
        json(res, 200, await driver.stopAll(path.endsWith('/force-stop') ? 'force' : 'save'));
        return true;
      }
      // Remove the WIP label that Reactor added and could not remove. @req FR:reactor/sweep-driver/wip.stale
      if (path === '/api/driver/wip/remove') {
        if (method !== 'POST') { no(res); return true; }
        const key = String((await body(req) as { key?: unknown } | undefined)?.key ?? '');
        const out = key.includes('#') ? await driver.removeWip(key) : { ok: false, reason: 'Give the PR key.' };
        json(res, out.ok ? 200 : 409, out);
        return true;
      }
      // Stop one server that Reactor started. @req FR:reactor/sweep-driver/servers.stop
      if (path === '/api/driver/server/stop') {
        if (method !== 'POST') { no(res); return true; }
        const pid = Number((await body(req) as { pid?: unknown } | undefined)?.pid);
        const out = Number.isInteger(pid) && pid > 0 ? await driver.stopServer(pid) : { ok: false, reason: 'Give the pid of a server.' };
        json(res, out.ok ? 200 : 409, out);
        return true;
      }
      // Finish current work, then stop. @req FR:reactor/sweep-driver/stop.finish
      if (path === '/api/driver/stop-finish') { if (method !== 'POST') no(res); else { driver.stopFinish(); json(res, 200, driver.view()); } return true; }
      // The queue now, and a line in the log. @req FR:reactor/sweep-driver/snapshot.log
      if (path === '/api/driver/snapshot') { if (method !== 'POST') no(res); else json(res, 200, driver.snapshot()); return true; }
      // Talk to the agent: the session of a run opens in Claude Desktop. @req FR:reactor/sweep-driver/talk.desktop
      if (path === '/api/driver/desktop') {
        if (method !== 'POST') { no(res); return true; }
        const b = await body(req);
        const r = typeof b.runId === 'string' ? await driver.desktop(b.runId) : { ok: false as const, status: 400, message: 'Send the id of the run.' };
        json(res, r.ok ? 200 : r.status, r.ok ? r : { message: r.message });
        return true;
      }
      // Lets the AI try again the work a notice is about. @req FR:reactor/board-page/notify.details.flyout
      const nr = /^\/api\/driver\/notices\/([^/]+)\/retry$/.exec(path);
      if (nr) {
        if (method !== 'POST') { no(res); return true; }
        let id = '';
        try { id = decodeURIComponent(nr[1]!); } catch { json(res, 404, { message: 'Not found.' }); return true; }
        if (!driver.retryNotice(id)) { json(res, 404, { message: 'This notice is gone.' }); return true; }
        json(res, 200, driver.view());
        return true;
      }
      // The details of one notice, by its id. @req FR:reactor/sweep-driver/status.details
      const nd = /^\/api\/driver\/notices\/([^/]+)$/.exec(path);
      if (nd) {
        if (method !== 'GET') { no(res); return true; }
        let id = '';
        try { id = decodeURIComponent(nd[1]!); } catch { json(res, 404, { message: 'Not found.' }); return true; }
        const x = driver.noticeDetail(id);
        if (!x) json(res, 404, { message: 'This notice is gone.' }); else json(res, 200, x);
        return true;
      }
      if (path === '/api/runs') { if (method !== 'GET') no(res); else json(res, 200, driver.runs().map(publicRun)); return true; }
      if (path === '/api/runs/clear-failed') {
        if (method !== 'POST') no(res); else json(res, 200, { cleared: driver.clearFailed() });
        return true;
      }
      if (path === '/api/runs/events') {
        if (method !== 'GET') { no(res); return true; }
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write(': ready\n\n');
        const off = driver.subscribe(() => res.write('event: change\ndata: {}\n\n'));
        req.on('close', off);
        return true;
      }
      // A choice of a setup prompt: set up now, or a place on this Mac. An empty body sets up now. @req FR:reactor/sweep-driver/cloud.hold.@http
      const prompt = /^\/api\/driver\/prompts\/([^/]+)$/.exec(path);
      if (prompt) {
        if (method !== 'POST') { no(res); return true; }
        let id = '';
        try { id = decodeURIComponent(prompt[1]!); } catch { json(res, 404, { message: 'Not found.' }); return true; }
        const p = driver.prompt(id);
        if (!p) { json(res, 404, { message: 'That prompt is gone.' }); return true; }
        const b = await body(req);
        const choice = (typeof b.choice === 'string' ? b.choice : 'setup') as PromptChoiceId;
        if (!PROMPT_CHOICES.includes(choice) || (choice === 'local-collection' && !p.collection)) { json(res, 400, { message: `Choose one of: ${p.choices.map((c) => c.id).join(', ')}.` }); return true; }
        if (choice === 'setup') { driver.setupStarted(p.id); json(res, 200, { open: 'cloud-setup', repo: p.repo, view: driver.view() }); return true; }
        if (!settings) { json(res, 409, { message: 'This version of Reactor cannot save settings.' }); return true; }
        const patch = choicePatch(settings.values(), p, choice, typeof b.key === 'string' ? b.key : undefined);
        // The owner moved the work to this Mac, so the notice of the prompt says so. @req FR:reactor/sweep-driver/block.resolve.outcome
        try { if (patch) { settings.put(patch); driver.resolveNotice(p.id, OUTCOME.local); } } catch (e) { json(res, 400, { message: e instanceof Error ? e.message : 'The save failed.' }); return true; }
        driver.poke();
        json(res, 200, { view: driver.view() });
        return true;
      }
      // The owner runs a cloud action on this Mac in place of the cloud; Reactor never does it by itself. @req FR:reactor/sweep-driver/cloud.local
      const local = /^\/api\/runs\/([^/]+)\/local$/.exec(path);
      if (local) {
        if (method !== 'POST') { no(res); return true; }
        let id = '';
        try { id = decodeURIComponent(local[1]!); } catch { json(res, 404, { message: 'Not found.' }); return true; }
        const r = driver.runLocal(id);
        if (!r) json(res, 404, { message: 'That run has no offer to run on this computer.' }); else json(res, 200, 'comment' in r ? { comment: r.comment } : { request: r });
        return true;
      }
      const cancel = /^\/api\/runs\/([^/]+)\/cancel$/.exec(path);
      if (cancel) {
        if (method !== 'POST') { no(res); return true; }
        let id = '';
        try { id = decodeURIComponent(cancel[1]!); } catch { json(res, 404, { message: 'Not found.' }); return true; }
        // `?save=1` asks the run to save its work and stop. @req FR:reactor/sweep-driver/live.savestop
        const save = new URLSearchParams((req.url ?? '').split('?')[1] ?? '').get('save') === '1';
        const run = save ? driver.cancel(id, { save: true }) : driver.cancel(id);
        if (run) json(res, 200, publicRun(run)); else json(res, 404, { message: 'That run does not exist.' });
        return true;
      }
      return false;
    },
  };
}
