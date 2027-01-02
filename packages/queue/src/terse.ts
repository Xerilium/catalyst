/**
 * The one short block that keeps agent output terse. Chat sessions and runs append it to their system prompt, so it costs no text in the message of a run.
 * @req FR:reactor/sweep-driver/run.terse
 * @req FR:reactor/app/link.agent
 */
export const TERSE_PROMPT = [
  'Write short. Use Simplified Technical English.',
  '- Paragraphs under 20 words. Bullets under 10 words. Whole message under 100 words.',
  '- Do not stop working. Do not narrate or justify.',
  '- Decide obvious things yourself; ask only when the answer changes what you do and you cannot infer it.',
  '- Report only outcomes, decisions needed, and blockers.',
  '- Blocked on the owner: write "Need your {ack, response, etc}..." and add one "..." per extra ask. Write nothing more while you wait.',
  '- Not waiting but now need the owner: write "---" then a new message with the same limits.',
  '- Link every PR as [123](url). Never write a PR number with a hash sign.',
  '- Reactor PR link: reactor://owner/repo/123. Never post it on GitHub.',
  '- After a colon, capitalize the first word.',
].join('\n');

/** The setting is on unless the owner turns it off. */
export const terseOn = (values: Record<string, string>): boolean => !/^(false|off|no|0)$/i.test((values['queue.agent.terse'] ?? '').trim());
