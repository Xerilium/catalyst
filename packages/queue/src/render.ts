/**
 * Markdown for the queue: the one ordered answer agents paste word for word.
 */
import type { QueueList } from './schema';
import { ACTION_WORD, words } from './strings';

const cell = (s: string) => s.replace(/\|/g, '\\|');

/**
 * @req FR:reactor/queue/list.md.table
 * @req FR:reactor/queue/list.md.footer.live
 * @req FR:reactor/queue/list.md.footer.stalled
 * @req FR:reactor/queue/list.md.footer.hidden
 * @req FR:reactor/queue/list.md.footer.unread
 * @req FR:reactor/queue/list.md
 */
export function renderMd(list: QueueList): string {
  const out: string[] = [];
  if (list.rows.length) {
    out.push('| # | PR | Do | Why | Min |', '| --- | --- | --- | --- | --- |');
    list.rows.forEach((r, i) => {
      const link = `[${r.number}](${r.url})`;
      out.push(`| ${i + 1} | ${link} ${cell(words(r.title, 5))} | ${ACTION_WORD[r.action]} | ${cell(r.reason)} | ${r.minutes} |`);
    });
  } else out.push('Nothing waits on you.');
  out.push('');
  out.push(`Pending live review: ${list.pendingLive.length ? list.pendingLive.map((u) => `[${u.split('/').pop()}](${u})`).join(', ') : 'none'}`);
  if (list.stalled) out.push(`${list.stalled} PR${list.stalled === 1 ? '' : 's'} stalled with no agent.`);
  if (list.hidden) out.push(`${list.hidden} PR${list.hidden === 1 ? '' : 's'} not shown.`);
  if (list.unread) out.push(`${list.unread} PR${list.unread === 1 ? '' : 's'} could not be read.`);
  return `${out.join('\n')}\n`;
}
