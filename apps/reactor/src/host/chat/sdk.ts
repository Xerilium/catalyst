/**
 * The Claude Agent SDK edge: the only code that starts an agent for a chat. A test replaces it.
 * The SDK runs the Claude Code of the owner, so it uses the sign-in of the machine and asks for no key.
 * @req FR:reactor/chat/parity.auth
 */
import { CHAT_HOOK_WAIT_MS } from '../limits';
import type { AgentSdk, RelayOptions, SdkMessage, SdkOptions, SdkQuery } from './types';

import { z } from 'zod';
import { realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { BIG_TRANSCRIPT_BYTES, readTranscript, transcriptFile } from './transcript';

type Sdk = typeof import('@anthropic-ai/claude-agent-sdk');

/** The action tools of Tori. Each answers one plain sentence; the host decides and records. @req FR:reactor/chat/tori.act */
export const ACT_TOOLS: { name: string; about: string; shape: (z: typeof import('zod').z) => Record<string, unknown> }[] = [
  { name: 'request_sweep', about: 'Ask Reactor to sweep one PR. Same as the Sweep button.', shape: (z) => ({ pr: z.string().describe('owner/repo#12') }) },
  { name: 'request_review', about: 'Ask Reactor to review one PR. Same as the Review button.', shape: (z) => ({ pr: z.string() }) },
  { name: 'assign_to_ai', about: 'Give one PR to the AI with a task.', shape: (z) => ({ pr: z.string(), task: z.string() }) },
  { name: 'pin_or_snooze', about: 'Pin one PR to the top, snooze it until Monday, or mark it done. Same as the Pin, Snooze, and Done buttons.', shape: (z) => ({ pr: z.string(), mode: z.enum(['pin', 'snooze', 'done']) }) },
  { name: 'refresh', about: 'Read one PR again, or the whole board when pr is left out.', shape: (z) => ({ pr: z.string().optional() }) },
  { name: 'message_agent', about: 'Send a message into the Reactor chat of a PR. It shows there as from Tori and queues while the agent works.', shape: (z) => ({ pr: z.string(), text: z.string() }) },
  { name: 'answer_decision', about: 'Answer a decision with the answer the owner gave you. The owner sees the answer on a card, and it goes only when they click.', shape: (z) => ({ id: z.string(), answers: z.record(z.string(), z.string()) }) },
  { name: 'resolve_review_threads', about: 'Resolve review threads of a PR by id.', shape: (z) => ({ pr: z.string(), ids: z.array(z.string()) }) },
  { name: 'start_anyway', about: 'Start the requests that wait for memory.', shape: () => ({}) },
  { name: 'propose_action', about: 'Propose approve or request-changes (PRs of others only), autopilot, loop, or loop-autopilot (PRs of the owner only), comment, close, setting, ready, a flag (live, blocker, priority, stretch), assign-me, hand-off (payload.assignee), assign-back, or re-request-review (a loop uses many tokens, so only the owner starts it). It never runs: The owner confirms on a card. Send the exact text in payload.text (a setting: payload.key and payload.value).', shape: (z) => ({ kind: z.string(), pr: z.string().optional(), payload: z.record(z.string(), z.unknown()).optional() }) },
];

export function realSdk(load: () => Promise<Sdk> = () => import('@anthropic-ai/claude-agent-sdk')): AgentSdk {
  let mod: Promise<Sdk> | undefined;
  const sdk = () => (mod ??= load());
  return {
    query(prompt, o: SdkOptions): SdkQuery {
      let real: ReturnType<Sdk['query']> | undefined;
      const start = async () => {
        if (real) return real;
        const m = await sdk();
        real = m.query({
          prompt: prompt as never,
          options: {
            cwd: o.cwd,
            ...(o.title && !o.resume ? { title: o.title } : {}),
            ...(o.resume ? { resume: o.resume } : {}),
            ...(o.model ? { model: o.model } : {}),
            ...(o.effort ? { effort: o.effort as never } : {}),
            permissionMode: o.permissionMode,
            ...(o.maxTurns ? { maxTurns: o.maxTurns } : {}),
            ...(o.maxBudgetUsd ? { maxBudgetUsd: o.maxBudgetUsd } : {}),
            ...(o.permissionMode === 'bypassPermissions' ? { allowDangerouslySkipPermissions: true } : {}),
            includePartialMessages: true,
            abortController: o.abort,
            env: o.env as Record<string, string | undefined>,
            // The user, project, and local settings give the CLAUDE.md, the skills, and the commands the Code tab has.
            // A PR of another person gets the user settings only, and no MCP server from a file. @req FR:reactor/chat/guard.untrusted
            ...(o.untrusted ? { settingSources: ['user' as const], strictMcpConfig: true } : { settingSources: ['user' as const, 'project' as const, 'local' as const] }),
            // An output style of the owner adds a reminder that an agent can repeat as its reply. @req FR:reactor/chat/parity.settings.style
            settings: { outputStyle: 'default', disableAllHooks: false },
            systemPrompt: { type: 'preset', preset: 'claude_code', append: o.appendSystemPrompt },
            // The tool that starts a session in another repo; it asks the owner like any other tool. @req FR:reactor/chat/kinds.spawn
            mcpServers: {
              reactor: m.createSdkMcpServer({
                name: 'reactor', version: '1.0.0',
                tools: [m.tool('spawn_session', 'Start a new Claude session in another repo that Reactor knows. It runs in the folder of that repo and shows in Reactor.', { repo: z.string().describe('owner/repo'), prompt: z.string().describe('What the new session should do') },
                  async (a) => ({ content: [{ type: 'text' as const, text: (await o.spawn(a.repo, a.prompt)).message }] })),
                  // The anonymous issue of Tori; the owner approves each one. @req FR:reactor/chat/tori.issue
                  // Read only: one page of a site the owner listed. @req FR:reactor/chat/tori.web
                  ...(o.readPage ? [m.tool('read_web_page', 'Open one page of a site the owner listed in Settings and return its text. Read only: It cannot click, type, or sign in.', { url: z.string().describe('The https address of the page') },
                    async (a) => ({ content: [{ type: 'text' as const, text: (await o.readPage!(a.url)).message }] }))] : []),
                  // The only way from a chat to another session. @req FR:reactor/chat/relay
                  ...(o.send ? [m.tool('send_message', 'Send a message to another Claude session of the owner, by its name or id. Its reply arrives in this chat as a new message, even after your turn ends.', { to: z.string(), message: z.string() },
                    async (a) => ({ content: [{ type: 'text' as const, text: (await o.send!(a.to, a.message)).message }] }))] : []),
                  // The action tools of Tori, through the host. @req FR:reactor/chat/tori.act
                  ...(o.act ? ACT_TOOLS.map((t) => m.tool(t.name, t.about, t.shape(z) as never, (async (a: Record<string, unknown>) => ({ content: [{ type: 'text' as const, text: (await o.act!(t.name, a)).message }] })) as never) as never) : []),
                  ...(o.fileIssue ? [m.tool('file_catalyst_issue', 'File an issue in the Catalyst repo for something you need and lack. Describe the need and why, with no PR, repo, file, person, or content of the owner.', { title: z.string(), body: z.string() },
                    async (a) => ({ content: [{ type: 'text' as const, text: (await o.fileIssue!(a.title, a.body)).message }] }))] : [])],
              }),
            },
            // The decision of the rules, made at once: no prompt ever. @req NFR:reactor/chat/no-prompt
            canUseTool: async (tool, input, ctx) => o.canUseTool(tool, input, { signal: ctx.signal }),
            // The hook runs before the prompt, so no answer allows a refused step. @req FR:reactor/chat/guard.hook
            hooks: {
              PreToolUse: [{ timeout: CHAT_HOOK_WAIT_MS / 1000, hooks: [async (input) => {
                const i = input as { tool_name?: string; tool_input?: unknown };
                // A question of the agent waits for the owner here, so a mode that skips canUseTool still shows it. @req FR:reactor/chat/ask.hook
                if (i.tool_name === 'AskUserQuestion') {
                  const input = (i.tool_input && typeof i.tool_input === 'object' ? i.tool_input : {}) as Record<string, unknown>;
                  const r = await o.canUseTool('AskUserQuestion', input, { signal: o.abort.signal });
                  return r.behavior === 'allow'
                    ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', ...(r.updatedInput ? { updatedInput: r.updatedInput } : {}) } }
                    : { decision: 'block', reason: r.message, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: r.message } };
                }
                const why = await o.preToolUse(String(i.tool_name ?? ''), (i.tool_input && typeof i.tool_input === 'object' ? i.tool_input : {}) as Record<string, unknown>);
                return why ? { decision: 'block', reason: why, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } } : {};
              }] }],
            },
          },
        });
        return real;
      };
      return {
        async *[Symbol.asyncIterator]() { const q = await start(); for await (const m of q) yield m as unknown as SdkMessage; },
        async interrupt() { return real?.interrupt(); },
        async setPermissionMode(mode) { return (await start()).setPermissionMode(mode); },
        // A message into the running turn. @req FR:reactor/chat/send.inject
        async streamInput(it) { return (await start()).streamInput(it as never); },
        async supportedCommands() { return (await start()).supportedCommands(); },
      };
    },
    relay(prompt, o: RelayOptions): SdkQuery {
      let real: ReturnType<Sdk['query']> | undefined;
      const start = async () => real ??= (await sdk()).query({
        prompt: prompt as never,
        options: {
          cwd: o.cwd, title: 'Reactor relay', model: 'haiku', abortController: o.abort, env: o.env as Record<string, string | undefined> | undefined,
          // No file of a folder or of the owner loads, and the send is its one tool.
          settingSources: [], strictMcpConfig: true, tools: ['SendMessage'], permissionMode: o.mode, allowDangerouslySkipPermissions: true,
          systemPrompt: 'You are a relay. When told to call SendMessage, call it at once with no question. To anything else, answer "ok" and do nothing.',
          // Claude Code holds a reply from a session in another mode; the relay takes each one, and can do nothing with it but pass it on.
          settings: { crossSessionInbound: 'accept' },
          hooks: {
            UserPromptSubmit: [{ hooks: [async (i: unknown) => { o.heard(String((i as { prompt?: string }).prompt ?? '')); return {}; }] }],
            PreToolUse: [{ hooks: [async (i: unknown) => {
              const input = o.gate(String((i as { tool_name?: string }).tool_name ?? ''));
              return input
                ? { hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'allow' as const, updatedInput: input } }
                : { hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'deny' as const, permissionDecisionReason: 'Nothing waits to be sent.' } };
            }] }],
            PostToolUse: [{ hooks: [async (i: unknown) => { o.answered(JSON.stringify((i as { tool_response?: unknown }).tool_response ?? '')); return {}; }] }],
          },
        },
      });
      return {
        async *[Symbol.asyncIterator]() { for await (const m of await start()) yield m as unknown as SdkMessage; },
        async interrupt() { return real?.interrupt(); },
        async setPermissionMode(mode) { return (await start()).setPermissionMode(mode); },
      };
    },
    async stamp(sessionId, cwd) {
      const root = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects');
      const file = transcriptFile(sessionId, await realpath(cwd).catch(() => cwd), root);
      return file ? stat(file).then((x) => `${x.size}:${x.mtimeMs}`).catch(() => undefined) : undefined;
    },
    /** A big file reads only its end, and a file the SDK cannot read reads here; no read throws. @req FR:reactor/chat/tail.robust */
    async transcript(sessionId, cwd) {
      const root = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects');
      // Claude Code names the project folder by the real path of the working folder.
      const real = await realpath(cwd).catch(() => cwd);
      const file = transcriptFile(sessionId, real, root);
      const size = file ? await stat(file).then((x) => x.size).catch(() => -1) : -1;
      if (file && size > BIG_TRANSCRIPT_BYTES) return (await readTranscript(file)).messages;
      try {
        const m = await sdk();
        const got = (await m.getSessionMessages(sessionId, { dir: cwd })) as unknown as SdkMessage[];
        // A file the SDK reads as empty may still hold lines this reader keeps.
        return got.length || !file || size < 0 ? got : (await readTranscript(file)).messages;
      } catch {
        return file && size >= 0 ? (await readTranscript(file)).messages : [];
      }
    },
  };
}
