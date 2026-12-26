# Reactor UX polish notes

Each pass: what was fixed, what was skipped, and items that need a product decision.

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

## Needs a product decision

- Chat: should every non-owner message show its avatar, or one per run of messages by the same sender? Chat shows one per run today.
