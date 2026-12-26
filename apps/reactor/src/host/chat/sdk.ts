/**
 * The Claude Agent SDK edge: the only code that starts an agent for a chat. A test replaces it.
 * The SDK runs the Claude Code of the owner, so it uses the sign-in of the machine and asks for no key.
 * @req FR:reactor/chat/parity.auth
 */
import type { AgentSdk, SdkMessage, SdkOptions, SdkQuery } from './types';

import { z } from 'zod';

type Sdk = typeof import('@anthropic-ai/claude-agent-sdk');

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
            ...(o.permissionMode === 'bypassPermissions' ? { allowDangerouslySkipPermissions: true } : {}),
            includePartialMessages: true,
            abortController: o.abort,
            env: o.env as Record<string, string | undefined>,
            // The user, project, and local settings give the CLAUDE.md, the skills, and the commands the Code tab has.
            settingSources: ['user', 'project', 'local'],
            systemPrompt: { type: 'preset', preset: 'claude_code', append: o.appendSystemPrompt },
            // The tool that starts a session in another repo; it asks the owner like any other tool. @req FR:reactor/chat/kinds.spawn
            mcpServers: {
              reactor: m.createSdkMcpServer({
                name: 'reactor', version: '1.0.0',
                tools: [m.tool('spawn_session', 'Start a new Claude session in another repo that Reactor knows. It runs in the folder of that repo and shows in Reactor.', { repo: z.string().describe('owner/repo'), prompt: z.string().describe('What the new session should do') },
                  async (a) => ({ content: [{ type: 'text' as const, text: (await o.spawn(a.repo, a.prompt)).message }] })),
                  // The anonymous issue of Tori; the owner approves each one. @req FR:reactor/chat/tori.issue
                  // Read only: one page of a site the owner listed. @req FR:reactor/chat/tori.web
                  ...(o.readPage ? [m.tool('read_web_page', 'Open one page of a site the owner listed in Settings and return its text. Read only: it cannot click, type, or sign in.', { url: z.string().describe('The https address of the page') },
                    async (a) => ({ content: [{ type: 'text' as const, text: (await o.readPage!(a.url)).message }] }))] : []),
                  ...(o.fileIssue ? [m.tool('file_catalyst_issue', 'File an issue in the Catalyst repo for something you need and lack. Describe the need and why, with no PR, repo, file, person, or content of the owner.', { title: z.string(), body: z.string(), confirmed: z.boolean().optional().describe('True only after the owner said yes in the chat') },
                    async (a) => ({ content: [{ type: 'text' as const, text: (await o.fileIssue!(a.title, a.body)).message }] }))] : [])],
              }),
            },
            // The decision of the rules, made at once: no prompt ever. @req NFR:reactor/chat/no-prompt
            canUseTool: async (tool, input, ctx) => o.canUseTool(tool, input, { signal: ctx.signal }),
            // The hook runs before the prompt, so no answer allows a refused step. @req FR:reactor/chat/guard.hook
            hooks: {
              PreToolUse: [{ hooks: [async (input) => {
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
        // A message into the running turn. @req FR:reactor/chat/send.inject
        async streamInput(it) { return (await start()).streamInput(it as never); },
        async supportedCommands() { return (await start()).supportedCommands(); },
      };
    },
    async transcript(sessionId, cwd) {
      const m = await sdk();
      return (await m.getSessionMessages(sessionId, { dir: cwd })) as unknown as SdkMessage[];
    },
  };
}
