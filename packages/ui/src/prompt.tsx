/**
 * The host notices on the page: each one in the Notifications tray with its action, and the setup prompt of held cloud work as a dialog.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode, useMemo } from 'react';
import { openCloudSetup } from './CloudSetup';
import type { Driver, DriverPrompt, PromptChoiceId } from './driver';
import { Apps16Regular, BranchRequest16Regular, Button, CloudSync16Regular, Collections16Regular, Desktop16Regular, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Folder16Regular, Menu, MenuButton, MenuItem, MenuList, MenuPopover, MenuTrigger } from './genesis';
import { repoTitle } from './board';
import type { QueueHost } from './host';
import { blockedOf, useNotifyApi, type Blocked } from './notify';
import { S, t } from './strings';
import { recount, type ScopeCounts } from './noticeScope';
import { NoticeDetails } from './noticeDetail';
import { errorText } from './errorText';

/** How long a PR the owner just asked an AI action for may still open its prompt. */
export const WATCH_MS = 120_000;
/** The most steps the prompt lists. */
const MAX_STEPS = 3;

/** The route of a choice of a prompt. @req FR:reactor/sweep-driver/cloud.hold.@http */
const promptPath = (id: string) => `/api/driver/prompts/${encodeURIComponent(id)}`;
const lower = (s: string) => s.toLowerCase();

/** The words of a place choice once it saved. */
function doneText(p: DriverPrompt, choice: PromptChoiceId): string {
  if (choice === 'local-pr') return p.keys.length > 1 ? t('promptDonePrN', { n: p.keys.length }) : S.promptDonePr1;
  if (choice === 'local-repo') return t('promptDoneRepo', { repo: repoTitle(p.repo) });
  if (choice === 'local-collection') return t('promptDoneCollection', { collection: p.collection });
  return S.promptDoneAll;
}

/**
 * The setup prompt: what is missing, `Set up now`, a `Run locally` menu with an icon on each item, and `Not now`.
 * Fluent mounts it in the layer of the board region, so it never covers the pane.
 * @req FR:reactor/board-page/prompt.dialog
 * @req FR:reactor/board-page/prompt.setup
 * @req FR:reactor/board-page/prompt.place
 * @req FR:reactor/app/pane.layer.region
 */
/** The notices that stand for a state of the host, for a host that does not say. @req FR:reactor/board-page/notify.persistent */
const STATE_IDS = /^(signin|breaker|check|verify:ai|limit|rate|paused|stall)/;
export function PromptDialog({ prompt: p, onChoose, onClose }: { prompt: DriverPrompt; onChoose: (choice: PromptChoiceId) => Promise<void>; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const has = (id: PromptChoiceId) => p.choices.some((c) => c.id === id);
  const choose = (choice: PromptChoiceId) => { setBusy(true); void onChoose(choice).finally(() => setBusy(false)); };
  const title = t('promptTitle', { repo: repoTitle(p.repo) });
  const wait = p.keys.length === 1 ? S.promptWait1 : t('promptWaitN', { n: p.keys.length });
  // The steps show as a short list only while they fit.
  const steps = p.missing.length > 0 && p.missing.length <= MAX_STEPS ? p.missing : [];
  return (
    <Dialog open modalType="alert" onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface aria-label={title} className="rx-prompt">
        <DialogBody>
          <DialogTitle>{title}</DialogTitle>
          <DialogContent>
            <p>{wait}</p>
            {steps.length > 0 && <ul aria-label={S.promptSteps}>{steps.map((m) => <li key={m}>{m}</li>)}</ul>}
          </DialogContent>
          <DialogActions>
            {has('setup') && <Button appearance="primary" icon={<CloudSync16Regular />} disabled={busy} onClick={() => choose('setup')}>{S.promptSetup}</Button>}
            <Menu positioning={{ position: 'below', align: 'start' }}>
              <MenuTrigger disableButtonEnhancement><MenuButton icon={<Desktop16Regular />} disabled={busy}>{S.promptLocal}</MenuButton></MenuTrigger>
              <MenuPopover>
                <MenuList>
                  {has('local-pr') && <MenuItem icon={<BranchRequest16Regular />} onClick={() => choose('local-pr')}>{p.keys.length > 1 ? t('promptLocalPrN', { n: p.keys.length }) : S.promptLocalPr1}</MenuItem>}
                  {has('local-repo') && <MenuItem icon={<Folder16Regular />} onClick={() => choose('local-repo')}>{S.promptLocalRepo}</MenuItem>}
                  {has('local-collection') && p.collection && <MenuItem icon={<Collections16Regular />} onClick={() => choose('local-collection')}>{S.promptLocalCollection}</MenuItem>}
                  {has('local-all') && <MenuItem icon={<Apps16Regular />} onClick={() => choose('local-all')}>{S.promptLocalAll}</MenuItem>}
                </MenuList>
              </MenuPopover>
            </Menu>
            <Button appearance="secondary" onClick={onClose}>{S.promptLater}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

export interface HostNotices {
  /** The block for the bell, with the action of its notice. */
  blocked: Blocked | undefined;
  /** Notes a PR the owner just asked an AI action for, so its prompt opens once it shows. */
  watch: (key: string) => void;
  /** The prompt dialog, while one is open. */
  dialog: ReactNode;
}

/**
 * Puts the notices of the host in the tray, runs their actions, and opens the setup prompt from its notice
 * or once for a PR the owner just asked an AI action for on the board.
 * @req FR:reactor/board-page/notify.host
 * @req FR:reactor/board-page/notify.action
 * @req FR:reactor/board-page/notify.blocked
 * @req FR:reactor/board-page/prompt.open
 * @req FR:reactor/sweep-driver/verify.page
 * @req FR:reactor/sweep-driver/cloud.setup.prompt
 */
/** A step of the page that a notice action opens. @req FR:reactor/followups/list.notice.focus @req FR:reactor/followups/list.notice.list @req FR:reactor/sweep-driver/status.banner.target @req FR:reactor/sweep-driver/decision.notice */
export type PageStep = 'storage' | 'focus-suggested' | 'suggested-list' | 'focus-decisions';

export function useHostNotices(host: QueueHost, driver: Driver | undefined, now: () => number = Date.now, onStep?: (step: PageStep) => void, counts: ScopeCounts = {}): HostNotices {
  const api = useNotifyApi();
  const view = driver?.view;
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ ids: string[]; title?: string } | null>(null);
  const watched = useRef(new Map<string, number>());
  const fail = useCallback((e: unknown) => api?.push({ text: t('notifyFailed', { error: errorText(e) }), kind: 'error' }), [api]);

  // A counted notice says the count of the view its link opens. @req FR:reactor/board-page/notify.scope.count
  const notices = useMemo(() => view?.notices?.flatMap((n) => recount(n, counts) ?? []), [view?.notices, counts.decisions, counts.suggested]); // eslint-disable-line react-hooks/exhaustive-deps
  const resolved = view?.resolved;
  useEffect(() => {
    if (!api || !driver || !view) return;
    // The fix goes with the reason, so the notice says what to do. A resolved notice says what fixed it. @req FR:reactor/board-page/notify.resolved
    api.sync([...(notices ?? []), ...(resolved ?? [])].map((n) => ({ id: n.id, text: n.fix && !n.resolved ? `${n.text} ${n.fix}` : n.text, kind: n.kind, at: n.at, ...(n.group ? { group: n.group } : {}), ...(n.groupTitle ? { groupTitle: n.groupTitle } : {}), ...(n.action && !n.resolved ? { action: n.action.label } : {}), ...(n.action2 && !n.resolved ? { action2: n.action2.label } : {}), ...(n.resolved ? { resolved: n.resolved.outcome } : {}), ...(n.persistent ?? STATE_IDS.test(n.id) ? { persistent: true } : {}) })));
  }, [api, driver, view, notices, resolved]);

  // The action of a host notice: its prompt, its page step, or its route.
  const run = useCallback((hostId: string, second?: boolean) => {
    const v = driver?.view;
    if (!driver || !v) return;
    if (v.prompts?.some((p) => p.id === hostId)) { setOpenId(hostId); return; }
    const found = v.notices?.find((n) => n.id === hostId);
    const a = second ? found?.action2 : found?.action;
    if (!a) return;
    if (a.open === 'storage' || a.open === 'focus-suggested' || a.open === 'suggested-list' || a.open === 'focus-decisions') { onStep?.(a.open); return; }
    if (a.open === 'auto-setup') { void driver.autoRun.setup(); return; }
    // Details opens a flyout, never the log file. @req FR:reactor/board-page/notify.details
    if (a.open === 'details') { setDetail({ ids: [hostId] }); return; }
    if (!a.path || !host.post) return;
    // The stale WIP notice names its PR in its id. @req FR:reactor/sweep-driver/wip.stale
    const body = hostId.startsWith('wip:') ? { key: hostId.slice(4) } : undefined;
    void (body ? host.post(a.path, body) : host.post(a.path)).then((r) => {
      if (r.open === 'cloud-setup' && typeof r.repo === 'string') openCloudSetup([r.repo]);
    }, fail).finally(() => driver.refresh());
  }, [driver, host, fail, onStep]);
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => { api?.onAction((id, second) => runRef.current(id, second)); return () => api?.onAction(undefined); }, [api]);
  useEffect(() => { api?.onDetails((ids, title) => setDetail({ ids, ...(title ? { title } : {}) })); return () => api?.onDetails(undefined); }, [api]);

  // A prompt for a PR the owner just asked for opens once. @req FR:reactor/board-page/prompt.open
  const prompts = view?.prompts;
  useEffect(() => {
    const w = watched.current;
    for (const [k, at] of w) if (now() - at > WATCH_MS) w.delete(k);
    if (!prompts?.length || !w.size || openId) return;
    const p = prompts.find((x) => x.keys.some((k) => w.has(lower(k))));
    if (!p) return;
    for (const k of p.keys) w.delete(lower(k));
    setOpenId(p.id);
  }, [prompts, openId, now]);
  const watch = useCallback((key: string) => { watched.current.set(lower(key), now()); }, [now]);

  const prompt = openId ? prompts?.find((p) => p.id === openId) : undefined;
  // A prompt the host dropped closes. @req FR:reactor/sweep-driver/cloud.hold.clear
  useEffect(() => { if (openId && view && !prompt) setOpenId(null); }, [openId, view, prompt]);

  const choose = async (choice: PromptChoiceId) => {
    if (!prompt || !host.post) return;
    try {
      const r = await host.post(promptPath(prompt.id), { choice });
      setOpenId(null);
      if (choice === 'setup') openCloudSetup([typeof r.repo === 'string' ? r.repo : prompt.repo]);
      else api?.push({ text: doneText(prompt, choice) });
    } catch (e) { fail(e); } finally { driver?.refresh(); }
  };

  return {
    blocked: blockedOf(driver, run),
    watch,
    dialog: <>
      {prompt && <PromptDialog prompt={prompt} onChoose={choose} onClose={() => setOpenId(null)} />}
      {detail && <NoticeDetails host={host} ids={detail.ids} {...(detail.title ? { title: detail.title } : {})} onClose={() => setDetail(null)} onAction={run} now={now} {...(host.post ? { post: (p: string) => host.post!(p) } : {})} />}
    </>,
  };
}
