# Reactor UX polish notes

Each pass: what was fixed, what was skipped, and items that need a product decision.

## Pass 1 (static scan, no mock shell yet)

- Fixed: the `rx-cut` row link in Monitoring hid its focus ring; it now draws a 2px ring. A consistency test fails on any new rule that hides a focus outline with no other ring.
- Checked clean: icon-only buttons all carry a label; every stylesheet with motion has a reduced-motion rule.
- Skipped: the visual walk at 600/900/1200 px and in dark mode needs the mock shell, which was not rebuilt this pass.

## Needs a product decision

- Chat: should every non-owner message show its avatar, or one per run of messages by the same sender? Chat shows one per run today.
