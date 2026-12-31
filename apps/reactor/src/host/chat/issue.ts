/**
 * The anonymous issue Tori files in the Catalyst repo when she lacks something. Nothing from the repos of the owner leaves the machine.
 * @req FR:reactor/chat/tori.issue
 */
export const CATALYST_REPO = 'Xerilium/catalyst';

/** Removes what could name the work of the owner: URLs, repo names, PR numbers, file paths, code blocks, emails, and long hashes. */
export function anonymize(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, '[code removed]')
    .replace(/`[^`\n]+`/g, '[removed]')
    .replace(/https?:\/\/\S+/g, '[link removed]')
    .replace(/[\w.-]+@[\w.-]+\.\w+/g, '[removed]')
    .replace(/\b[\w.-]+\/[\w.-]+#\d+\b/g, '[PR removed]')
    .replace(/\b[\w.-]+\/[\w.-]+\b(?=[\s,.;:)]|$)/g, '[removed]')
    .replace(/(^|\s)#\d+\b/g, '$1[PR removed]')
    .replace(/(^|[\s(])(?:~|\.{0,2})\/[\w./-]+/g, '$1[path removed]')
    .replace(/\b[0-9a-f]{7,40}\b/gi, '[removed]');
}

export interface IssueDeps {
  /** Creates the issue; the host reaches GitHub, a test mocks it. */
  create: (repo: string, title: string, body: string) => Promise<{ url: string }>;
  /** Whether each issue waits for the owner to approve it. On unless set off. */
  confirm?: () => boolean;
}

/** The title and body as they are filed, so the owner approves that text. */
export const cleanIssue = (title: string, body: string): { title: string; body: string } => ({ title: anonymize(title).replace(/\s+/g, ' ').trim().slice(0, 120), body: anonymize(body).trim().slice(0, 4000) });

/** One anonymous issue: title and body are cleaned, then created in the Catalyst repo. */
export async function fileIssue(d: IssueDeps, title: string, body: string): Promise<{ ok: boolean; message: string }> {
  const { title: t, body: b } = cleanIssue(title, body);
  if (!t || !b) return { ok: false, message: 'Give the issue a title and a body that say what is needed and why.' };
  try {
    const r = await d.create(CATALYST_REPO, t, `${b}\n\n_Filed by Tori of Reactor. No user content is included._`);
    return { ok: true, message: `Filed the issue: ${r.url}` };
  } catch (e) { return { ok: false, message: `The issue was not filed${e instanceof Error && e.message ? `: ${e.message}` : ''}.` }; }
}
