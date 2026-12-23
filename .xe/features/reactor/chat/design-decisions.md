# Design Decisions: Reactor Chat

## Build the chat on the Claude Agent SDK, not on Claude Desktop or ACP

- **Decision**: The host resumes the saved session of the PR with the Claude Agent SDK (TypeScript) and routes permission prompts through `canUseTool`.
- **Date**: 2026-12-22
- **Why**: The owner does not want to leave Reactor; the SDK streams, interrupts, resumes by session id, and reuses the Claude sign-in.
- **Rejected**: `claude --desktop --resume` (leaves the app); ACP (adds a second protocol for no gain).
- **Evidence**: Owner decision on issue 441.
