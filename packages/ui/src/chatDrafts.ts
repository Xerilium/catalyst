/**
 * The draft of every chat composer, kept by chat id, so it comes back after the pane closes, the PR changes, or the app restarts.
 * @req FR:reactor/chat/composer.draft
 */
const key = (chatId: string) => `rx-chat-draft:${chatId}`;

export function loadChatDraft(chatId: string): string {
  try { return localStorage.getItem(key(chatId)) ?? ''; } catch { return ''; }
}
/** Keeps the text; an empty text clears the draft. */
export function saveChatDraft(chatId: string, text: string): void {
  try { if (text) localStorage.setItem(key(chatId), text); else localStorage.removeItem(key(chatId)); } catch { /* no storage */ }
}
/** Drops the draft of a chat, such as one whose PR or worktree is gone. */
export const clearChatDraft = (chatId: string): void => saveChatDraft(chatId, '');
