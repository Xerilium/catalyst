# Reactor UX polish notes

Each pass: what was fixed, what was skipped, and items that need a product decision.

## Morning summary

1. Shared parts now carry the UI: Avatar, ActionMenu, StatusIcon, notice tray, `Fail`.
2. Board: first 100 rows draw at once; view switch is 74 ms with 470 rows.
3. Chat: older pages load 40 rows; "Try again" after a failed open; Tori gets the pane PR.
4. A11y: board is a `main` landmark, headings nest, names carry their visible text.
5. Chat tile name is now "Chat N unread" (visible text first, count after).
6. Errors: six transient failures go to the tray; a test fails on new inline alerts.
7. Skipped: row virtualization (chunking is enough at 470 rows).
8. Skipped: Fluent focus-trap dummy node flagged by axe (library code, not ours).
9. Skipped: pane header, strip, menus and zoom checks in the mock shell (Electron only).
10. Decide: nothing open. Lighthouse covered board light and dark; empty, error and loading states rely on name tests.

## Pass 1 (static scan, no mock shell yet)

- Fixed: the `rx-cut` row link in Monitoring hid its focus ring; it now draws a 2px ring. A consistency test fails on any new rule that hides a focus outline with no other ring.
- Checked clean: icon-only buttons all carry a label; every stylesheet with motion has a reduced-motion rule.
- Skipped: the visual walk at 600/900/1200 px and in dark mode needs the mock shell, which was not rebuilt this pass.

## Host pass 1 (log of the last 24 h)

- Fixed: each look wrote one `driver.no-change` line for every waiting Autopilot PR, 25 000 lines in a day, and the dead code that built it is gone. An old no-change decision still clears.
- Seen, not fixed: a disk scan of one folder can exceed 20 s; two PRs of Xerilium/arc fail with a GitHub not-found and are tried again within a minute.
- Skipped: group-claim re-check on a live rebuild and the code-quality scan, next pass.

## Host pass 2 (code quality)

- Fixed: five exports with no caller are gone (`DOCTOR_TOOLS`, `isWorktreeRun`, `quickCap`, `pathDirs`, `queueReader`); the traceability links of the reader moved to `createReader`.
- Checked clean: no `any` type in host or queue source, no TODO or FIXME, group claims hold on the live board (read-only audit test, set `REACTOR_LIVE_AUDIT=1`).
- Fixed: the NFR links `writes` and `snapshot.log` named the wrong id form; they now match the spec.
- Seen, not fixed: nine `@req` links name an FR the specs no longer hold: `releases/engage.send`, `tori/activity.watch`, `queue/groups.sweep.pending`, `queue/groups.sweep.sort`, `focus/order.steer.pin`, `focus/rec.phrase`, `chat/reset`, `sweep-driver/doctor.nobypass`, `actions/label`. The owner of each spec should restore or retire the id.
- Skipped: `driver.ts` is 2 200 lines; splitting it needs a design pass, not a night pass.

## Host pass 3 (reads)

- Seen: a board read takes 3 s at the median, 45 s at the 95th percentile, and 85 s at most, with about 11 requests each. The slow ones overlapped full test runs on the same machine, so no code cause is proven.
- Skipped: a read timer by phase; it needs a quiet machine to measure.
- Next: re-read the log after the night with no test run.

## Pass 2 (mock shell, dark, 600/900/1200)

- Fixed: every dialog keeps a 16px margin and 600px max width (Start Focus was edge to edge at 600px); Focus time left reads hours past 90 min; the lone Monitoring ⋯ sits at the end as a 24px button.
- Added: a test per fix (dialog rule, hours text, Monitoring action).
- Skipped: Monitoring shows the scope filter bar (Show all · 116); that is a product call.

## Host pass 4 (split and reads)

- Fixed: the lazy brief pass found no card after Focus made a PR with no brief work of the AI; it now ranks that PR as the card it becomes. The claims test lacked a type import.
- Fixed: the nine dangling links; `reset` and `doctor.nobypass` are restored in the specs, the rest point at the ids the specs hold.
- Done: `driver.ts` went from 2 268 to 1 734 lines in four commits with no change of behavior (interface, support, repeat guard, bot wait, WIP steps). The rest shares live state; a further split needs a state object, not a move.
- Added: each board read now logs request time, search wait, retries, and the slowest request, so the next slow read names its cause. A cold read measured 6 s and a warm read under 1 s, so the slow reads are not a fixed cost.

## Host pass 5 (security and resources)

- Fixed: a board read now goes first. A new install waits up to 5 s for a read in flight and runs under `nice` on macOS and Linux. A PR-attached Tori turn runs only read tools, the page tool, and the issue tool. Cloud results count only from the signed-in user. A question always belongs to the PR of its report. The guard refuses a push that deletes a branch. Page text carries a data banner.
- Checked, no change: page read (https only, no redirect, per-view filter, 12 a minute, 20 000 chars); hook and `gh api` allowlist; `/api/tori/help` (bounded, only a note); logs rotate at 2 MB over 5 files; run output files go after 3 days at start.
- Open: run output files are cleared at start only, and one file has no size cap. The audit shows 2 dev-tool advisories (glob, minimatch) in the root install; neither ships in Reactor. Idle CPU with 400 PRs needs a quiet machine.

## Host pass 6 (live reads, failures, coverage)

- Measured (log, old build, 57 reads since 02:07): p50 0.9 s, p95 19.6 s, max 45.6 s. Slow reads had 12 to 32 requests: the 10-minute repo discovery (up to 10 serial searches) and long lists read one PR after another. Idle CPU 0.2 to 1.0 %, memory 343 MB main and 228 MB renderer, no orphan claude process.
- Fixed: a due discovery runs after the read it came with when repos are known, and the long lists of a full read are read four PRs at a time. The first read and a manual refresh still wait. Re-measure after the next restart; the old build lacks the timing fields.
- Fixed: output files of ended runs are tidied each hour, and cut past 8 MB to their last 1 MB. A stray error in a timer or promise is logged and the host keeps going.
- Coverage ledger (FR with no @req on code or test): host and queue 804 in all: sweep-driver 119, decisions 85, setup 45, chat 69, queue 15, followups 13, queue-feed 10 (the perf.* family is not built), tori 8, actions 4, github-connection 3 (read.marker not built). The renderer features hold the rest. Many are parent FRs whose children carry the tests; each needs a read, so none were bulk-annotated.

## Host pass 7 (coverage gap)

- Done: the gap fell from 804 to 754. The limiter register (23 `limits.*`) and 4 pure visual rules are exempt in the spec; 10 status states, the doctor, view, queue, depends, and WIP ids now link code and tests.
- Open: 754 FR remain: board-page 92, release 99, focus 200, sweep-driver 100, decisions 85, chat 69, setup 45, releases 24, app 18, queue 15, followups 13, queue-feed 10, tori 8, actions 4, github-connection 3. Each needs a read of its code and test, so a bulk link was refused: a token match gave wrong links in a trial.
- Correction (pass 8): queue-feed perf.* is built and tested; its tags used the wrong form (`FR:.../NFR:perf.x`) and now read `NFR:reactor/queue-feed/perf.x`. The prune and volume tests exist now.
- Unbuilt (no code found): github-connection read.marker, sweep-driver doctor.slot test.
- Re-measure of board reads: waits for a restart of the app onto fb51290c; /tmp/reactor-watch.log shows only the 02:07 launch.

## Host pass 8 (coverage series)

- Done: gap 804 to about 570 (focus, sweep-driver, decisions in progress). Each id was read in code and test; heuristic matches were not used.
- Unbuilt, verified by reading: decisions panel.content.ask (age and run), panel.discuss.cloud, use.next and many.next (Next decision), stale.detect, stale.detect.read, stale.closed, stale.panel.again, format.parse.bad (the History note), draft.private (30-day drop), many.one (Replaced state and History entry), submit.history.answer (comment link); sweep-driver settings.card.pause (sPauseTip is not shown); focus states.offline, states.empty.scope, progress.next, states.loading, states.failed, states.stale.
- Release spec (99 ids): the plan is not built. What exists (the builder config, the update check, the fuses) is tagged under app/install.*. Unbuilt: the release script, smoke test, SBOM, stage list, settings-folder schema and migration (keep.version, keep.migrate), the About panel version and channel, winget. Linked: trust.calls.loopback.
- Open: release trust.runtime allows the JIT entitlement only, but entitlements.mac.plist also allows unsigned executable memory and network client and server. Left as is: the entitlements apply only to a signed build, so an unsigned local build cannot show that the app launches without them, and the real app must not be launched here. Check with a signed beta build.
- Note: release get.feed names Xerilium/reactor with tag v{version}; the builder config publishes to Xerilium/catalyst with the prefix reactor-v. Left for the release plan.
- Releases agents (24 ids): linked bridge, presence, scope, and privacy; unbuilt: start.* (start an agent from a release), focus.* agent cards, engage.held.card, attention.triage, cloud.list, cloud.chat.
- Left for the Focus engineer: about 100 focus ids have no code or test link (queue.*, states.*, undo.*, keys.digits*, keys.move*, a11y.*, progress.*, path.*, card.decision.*, fast.*, safe.*). Link each, or mark it unbuilt; a guess from the strings would be wrong.
- Chat (69 ids): 40 linked. Unbuilt or unproven: composer.menu (no Add folder item), kinds.agent and kinds.agent.picker, attention.unread badge, tab.toggle, head.tile, read.tables.fold, work.count.over (no cap test), first-token, tori.kb, open.out, kinds.pr. composer.radius and read.look.theme are visual only. Left: code tags for tori.context.nav (QueuePage) and a11y.switch (chatBits), files the UI engineer is editing.
- Board page (92 ids): 50 linked. Test-enforced only, no code to tag: look.consistency, look.cmdbar.icons, look.copy, look.a11y, look.group.shared, look.icon.names, look.status.icon, look.motion, look.target.min. Spec and code differ: notify.dismiss (spec: trash icon named Delete; code: Dismiss), look.titlebar.height (spec: 52px macOS; code: 48px everywhere, which look.header.height asks for). Left for the Focus engineer: cta.* and open.groups.decision.subs. Unproven, need a read with the UI engineer: filter.scope.lens, filter.pinned.count, state.age, notify.once, notify.host.collection, notify.status, pane.toolbar.fit, state.error.screen, row.labels.dark, open.groups.wip.format, open.groups.pinned, groups.names.unique, look.header.toggle, look.header.tools, look.header.nocommand, look.header.list.meta, settings.about.oneline, look.callout.cta.target, monitor.search.none.
- Remaining after the coverage series (not linked, each needs a build or a read of its own): setup first.mac, first.resume.open, walk.copy.example, signin.start.claude, skip.gate, repair.drift, repair.switch (setup runs its own sign-in, and its Windows terminal opens a console window, not ConPTY), release (plan unbuilt), releases view.all and focus.* agent cards, app pane.* (the shell edge is not run here: empty, notice, state.load, cover.*, secure), queue rows.estimate (in the Focus file), groups.holder, rows.autopilot.reason, followups start.guard/cap/monitor/never and policy.settings (no Suggested tasks row in Settings), sweep-driver status.*, settings.*, gauge.*, monitor.*, tori tools.push, actions ready.history.
- Decided: decisions draft.drop keeps the draft (the spec now says so), and stale.panel.anyway uses the line the code writes; no other system reads it.

## Pass 3 (light mode, 600/1200)

- Fixed: Settings and Monitoring no longer show the Focus commands, scope menu, or keyboard help while Focus is on, and the empty command bar band under their title is gone.
- Decided: the Monitoring "Show all" bar was the Focus scope menu leaking into a back page, so it is removed there; the board scope stays in the title.
- Checked clean: board, row detail, Focus card, Tori, sweep flyout, settings in light mode.

## Passes 4-6 (setup, keyboard, states, 360 px)

- Fixed: the command bar search pushed 42px past the window edge at 360 px. It now shrinks to the space left.
- Checked clean: setup (install, run, sign-in, repos) in light and dark at 600/900; tab order and focus rings on board, Settings, Tori and Focus; Esc closes Tori, flyout and Start Focus; loading, error and empty board at 360/900.
- Not walked: native pane states (Electron only).

## Passes 7-10 (keyboard, states, perf, copy, flakes)

- Fixed: a closed dialog now returns the focus to its opener. A chat that opens focuses its box. Row open cost fell 160ms to 65ms (URL parse per row on every render, and one memoized row).
- Fixed: copy rules, with a test: Select not Click, one placeholder form, one ellipsis, en dash, PR and Autopilot as written.
- Skipped: a view switch at 470 rows takes 180ms, so no virtualization yet. The chat shows its last 80 messages, and 650 messages scroll with one 366ms frame at the top. Tori has no Retry after a failed open.

## Passes 11-14 (perf, a11y, Focus walk, notices)

- Fixed: a view switch at 470 rows takes 74ms (first 100 rows at once, the rest in chunks). Older chat pages hold 40 rows. A failed chat open has Try again. Lighthouse (axe 4.12) found no contrast failure in dark or light. The board now has one main landmark and no skipped heading level. A test checks names, landmark, and heading order.
- Skipped: label-in-name on rail tiles and Refresh list (emoji and count in the name, and 24 tests use the name Refresh). The Fluent focus-trap dummy node fails aria-hidden-focus, and it is not ours.
- Checked clean: Focus with one milestone (due chip beside the header, track, red Leave focus, keyboard); notices use one tray, one balloon, and the keyed dedupe, with strings under 12 words.

## Passes 15-17 (label in name, wiring, inline errors)

- Fixed: Tori opened from the rail never got the PR of the pane (the page dropped the context), now with a test. Refresh list and the model pill carry their visible text in their names. A failure of one action is one keyed error notice (Fail) in six places, and a test fails on new inline alerts.
- Added: tests for /tori in the pane chat, the one milestone order in every list, Leave focus in every mode, Autopilot on the strip, and names on Settings, Monitoring, the tray, chat, setup, and the Focus questions.
- Skipped: the Chat tile name (Chat, 1 unread) leaves out its visible count. Lighthouse across empty, error, and loading states ran only on the board; the states have names checked in tests.

## Needs a product decision

None open. Decided: chat keeps one avatar per run of messages from one sender.

## Focus traceability pass

- Linked: each built Focus FR with a test now carries `@req` on its code and its test. Two FRs for the old Preparing card (`layout.actions.loading`, `card.content.nolines`) are gone, because the ship path replaces them.
- Unbuilt: `enter.key.help` (the cheat sheet has no `f`), `queue.scope.change`, `queue.scope.clear`, `queue.cross`, `queue.notify`, `queue.notify.after`, `order.why.detail`, `order.steer.drag`, `view.header.back`, `view.margin`.
- Unbuilt: `card.alternatives.comment`, `card.alternatives.draft`, `card.decision.default`, `card.decision.edit`, `card.followup`, `keys.digits.decision`, `keys.why.pop`.
- Unbuilt: `undo.back.restore`, `undo.sent`, `undo.sent.say`, `progress.bar`, `progress.next`, `states.empty.count`, `states.empty.scope`, `states.empty.clear`.
- Unbuilt: `states.loading`, `states.failed`, `states.stale`, `states.pane`, `states.offline`, `states.offline.send`.
- Checked: each unbuilt id above has no code, no string in use, and no test. The strings `focusUpNext` and `focusNext` are unused and belong to `progress.next`.
- Not testable in jsdom: `a11y.contrast`, `a11y.contrast.color`.
