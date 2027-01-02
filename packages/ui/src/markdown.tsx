/**
 * Formatted text from markdown: lists with sub-bullets, fenced code, code spans, bold, italics, and links.
 * It builds elements, never HTML, so nothing raw reaches the page; only http and https links are links.
 * @req FR:reactor/board-page/details.markdown
 * @req FR:reactor/board-page/details.markdown.safe
 */
import { memo, useState, type ReactNode } from 'react';
import { Button, Checkmark16Regular, Copy16Regular, Link } from './genesis';
import { S, t } from './strings';
import { linkOpen, type Open } from './links';

const SAFE = /^https?:\/\/[^\s<>"']+$/i;
const TOKEN = /(!?\[[^\]]*\]\([^)\s]+\))|(~~[^~]+~~)|(`[^`]+`)|(\*\*[^*]+\*\*)|(__[^_]+__)|(\*[^*\s][^*]*\*)|(https?:\/\/[^\s<>"')\]]+)/g;

/** The inline marks of one line, as elements. */
export function Inline({ text, open }: { text: string; open: Open }) {
  const out: ReactNode[] = [];
  let at = 0;
  let k = 0;
  for (const m of text.matchAll(TOKEN)) {
    const i = m.index ?? 0;
    if (i > at) out.push(text.slice(at, i));
    const s = m[0];
    if (m[1]) {
      // An image is a link to it: nothing loads from the web inside the app. @req FR:reactor/chat/read.markdown.edges
      const [, bang = '', label = '', url = ''] = /^(!?)\[([^\]]*)\]\(([^)\s]+)\)$/.exec(s) ?? [];
      out.push(SAFE.test(url) ? <Link key={k++} href={url} {...linkOpen(url, open)}>{label || (bang ? url : label)}</Link> : s);
    } else if (m[2]) out.push(<del key={k++}><Inline text={s.slice(2, -2)} open={open} /></del>);
    else if (m[3]) out.push(<code key={k++}>{s.slice(1, -1)}</code>);
    else if (m[4] || m[5]) out.push(<strong key={k++}><Inline text={s.slice(2, -2)} open={open} /></strong>);
    else if (m[6]) out.push(<em key={k++}><Inline text={s.slice(1, -1)} open={open} /></em>);
    else out.push(<Link key={k++} href={s} {...linkOpen(s, open)}>{s}</Link>);
    at = i + s.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}

interface Item { text: string; ordered: boolean; kids: Item[] }
const BULLET = /^(\s*)([-*+]|\d+[.)]|[A-Da-d]\))\s+(.*)$/;

/** Lists by indent: an item with a deeper indent is a sub-item of the one above. */
function lists(lines: string[]): Item[] {
  const root: Item[] = [];
  const stack: { indent: number; list: Item[] }[] = [{ indent: -1, list: root }];
  for (const line of lines) {
    const m = BULLET.exec(line);
    if (!m) { const last = stack.at(-1)!.list.at(-1); if (last && line.trim()) last.text += ` ${line.trim()}`; continue; }
    const indent = m[1]!.length;
    while (stack.length > 1 && indent <= stack.at(-1)!.indent) stack.pop();
    const item: Item = { text: m[3]!, ordered: /\d/.test(m[2]!), kids: [] };
    const parent = stack.at(-1)!;
    parent.list.push(item);
    stack.push({ indent, list: item.kids });
  }
  return root;
}

function List({ items, open }: { items: Item[]; open: Open }) {
  if (items.length === 0) return null;
  const Tag = items[0]!.ordered ? 'ol' : 'ul';
  return <Tag>{items.map((it, i) => { const task = /^\[( |x|X)\]\s+(.*)$/.exec(it.text); return <li key={i} {...(task ? { className: 'rx-task' } : {})}>{task && <input type="checkbox" checked={task[1] !== ' '} disabled readOnly aria-label={task[2]} />}<Inline text={task ? task[2]! : it.text} open={open} /><List items={it.kids} open={open} /></li>; })}</Tag>;
}

const HEAD = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const ROW = /^\s*\|.*\|\s*$/;
const RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const cells = (l: string): string[] => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

/** A code block with its language, a Copy button that says Copied, and a fold for a long block. @req FR:reactor/chat/read.code */
function Code({ body, lang }: { body: string; lang: string }) {
  const [copied, setCopied] = useState(false);
  const [all, setAll] = useState(false);
  const lines = body.split('\n');
  const long = lines.length > 20;
  const shown = long && !all ? lines.slice(0, 12).join('\n') : body;
  return (
    <div className="rx-mdcode" data-folded={long && !all ? '' : undefined}>
      <div className="rx-mdcodehead">
        <span className="rx-mdcodelang">{lang}</span>
        <Button size="small" appearance="subtle" className="rx-codecopy" icon={copied ? <Checkmark16Regular /> : <Copy16Regular />} aria-label={copied ? S.chatCopied : S.chatCopy} title={copied ? S.chatCopied : S.chatCopy}
          onClick={() => { void navigator.clipboard?.writeText(body); setCopied(true); setTimeout(() => setCopied(false), 1500); }} />
      </div>
      <pre tabIndex={-1}><code>{shown}</code></pre>
      {long && <Button size="small" appearance="transparent" className="rx-mdcodemore" onClick={() => setAll((x) => !x)}>{all ? S.chatShowLess : t('chatShowAll', { n: lines.length })}</Button>}
    </div>
  );
}

/**
 * A block of markdown: paragraphs, lists, and fenced code. With `rich`, also headings, tables, and a Copy button on code.
 * @req FR:reactor/chat/read.markdown
 */
/** True when every cell of a column is a number, so the column aligns right. */
const num = (body: string[][], col: number): boolean => body.length > 0 && body.every((r) => /^[-+~]?[$€£]?\d[\d,.]*\s?(%|[kKmMbB]|ms|s)?$/.test((r[col] ?? '').trim()));

/**
 * A streamed reply re-renders its chat on every chunk, so a message whose text did not change is not parsed again; the link handler is the same for the life of the page.
 * @req FR:reactor/chat/read.perf
 */
export const Markdown = memo(MarkdownView, (a, b) => a.text === b.text && a.className === b.className && a.rich === b.rich);

function MarkdownView({ text, open, className, rich }: { text: string; open: Open; className?: string; rich?: boolean }) {
  const blocks: ReactNode[] = [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let k = 0;
  for (let i = 0; i < lines.length;) {
    const line = lines[i]!;
    if (/^\s*```/.test(line)) {
      const lang = /^\s*```\s*([\w+#.-]*)/.exec(line)?.[1] ?? '';
      const body: string[] = [];
      for (i += 1; i < lines.length && !/^\s*```/.test(lines[i]!); i += 1) body.push(lines[i]!);
      i += 1;
      blocks.push(rich ? <Code key={k++} body={body.join('\n')} lang={lang} /> : <pre key={k++}><code>{body.join('\n')}</code></pre>);
    } else if (rich && HEAD.test(line)) {
      const [, hashes = '#', title = ''] = HEAD.exec(line) ?? [];
      const H = `h${Math.min(6, hashes.length)}` as 'h1';
      blocks.push(<H key={k++}><Inline text={title} open={open} /></H>);
      i += 1;
    } else if (rich && ROW.test(line) && i + 1 < lines.length && RULE.test(lines[i + 1]!)) {
      const head = cells(line);
      const body: string[][] = [];
      for (i += 2; i < lines.length && ROW.test(lines[i]!); i += 1) body.push(cells(lines[i]!));
      blocks.push(
        <div key={k++} className="rx-mdtable" role="region" tabIndex={0} aria-label={S.chatTable}><table>
          <thead><tr>{head.map((c, j) => <th key={j} scope="col" {...(num(body, j) ? { className: 'rx-num' } : {})}><Inline text={c} open={open} /></th>)}</tr></thead>
          <tbody>{body.map((r, j) => <tr key={j}>{head.map((_, x) => <td key={x} {...(num(body, x) ? { className: 'rx-num' } : {})}><Inline text={r[x] ?? ''} open={open} /></td>)}</tr>)}</tbody>
        </table></div>,
      );
    } else if (rich && /^\s*>/.test(line)) {
      const q: string[] = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]!); i += 1) q.push(lines[i]!.replace(/^\s*>\s?/, ''));
      blocks.push(<blockquote key={k++}><MarkdownView text={q.join('\n')} open={open} rich /></blockquote>);
    } else if (rich && /^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      blocks.push(<hr key={k++} />);
      i += 1;
    } else if (BULLET.test(line)) {
      // A blank line between items keeps one list, when the next line is an item too.
      const run: string[] = [];
      for (; i < lines.length && !/^\s*```/.test(lines[i]!); i += 1) {
        if (lines[i]!.trim() === '') { if (BULLET.test(lines[i + 1] ?? '')) continue; break; }
        run.push(lines[i]!);
      }
      blocks.push(<List key={k++} items={lists(run)} open={open} />);
    } else if (line.trim() === '') i += 1;
    else {
      const run: string[] = [line.trim()];
      i += 1;
      for (; i < lines.length && lines[i]!.trim() !== "" && !BULLET.test(lines[i]!) && !/^\s*```/.test(lines[i]!) && !(rich && (HEAD.test(lines[i]!) || ROW.test(lines[i]!))); i += 1) run.push(lines[i]!.trim());
      blocks.push(<p key={k++}><Inline text={run.join(' ')} open={open} /></p>);
    }
  }
  return <div className={className ? `rx-md ${className}` : 'rx-md'}>{blocks}</div>;
}
