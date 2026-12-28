/**
 * The command that ran a run, made easy to read: a short summary, sections that open, and Copy of the whole command.
 * Every place that shows a run command uses it.
 * @req FR:reactor/chat/read.command
 */
import { useState } from 'react';
import { Button, Checkmark16Regular, Copy16Regular } from './genesis';
import { Disclosure } from './disclosure';
import { S, t } from './strings';
import './command.css';

interface Flag { name: string; value?: string }
export interface Command { program: string; flags: Flag[] }

/** The flags of a local run. A recorded line has no quotes, so only these names end a value: the instructions may name any other flag. */
const KNOWN = /\s(--(?:input-format|output-format|verbose|append-system-prompt|model|effort|allowedTools|disallowedTools|settings|permission-mode|max-turns|resume))(?=\s|$)/;
const PARTS = ['--append-system-prompt', '--model', '--effort', '--allowedTools', '--disallowedTools'];

/** The program and its flags, from the arguments when the host has them, else from the recorded line. */
export function parseCommand(text: string, args?: readonly string[]): Command {
  if (args?.length) {
    const flags: Flag[] = [];
    for (let i = 1; i < args.length; i += 1) {
      const a = args[i]!;
      const next = args[i + 1];
      if (a.startsWith('-') && next !== undefined && (a === '--append-system-prompt' || !next.startsWith('-'))) { flags.push({ name: a, value: next }); i += 1; }
      else flags.push({ name: a });
    }
    return { program: args[0]!, flags };
  }
  const [program = '', ...rest] = text.split(new RegExp(KNOWN.source, 'g'));
  const flags: Flag[] = [];
  for (let i = 0; i < rest.length; i += 2) { const value = rest[i + 1]!.trim(); flags.push({ name: rest[i]!, ...(value ? { value } : {}) }); }
  return { program, flags };
}

/** One argument as a POSIX shell reads it back. */
const quote = (a: string): string => (/^[\w@%+=:,./~-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);

/** The text that Copy takes: the arguments quoted, else the recorded line as it is. */
export const commandText = (text: string, args?: readonly string[]): string => (args?.length ? args.map(quote).join(' ') : text);

/** One tool rule per entry: the list joins with commas, and a rule may have a comma between its brackets. */
export function rulesOf(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const c of list) {
    if (c === '(') depth += 1;
    if (c === ')') depth -= 1;
    if (c === ',' && depth <= 0) { out.push(cur); cur = ''; } else cur += c;
  }
  return [...out, cur].map((r) => r.trim()).filter(Boolean);
}

function Section({ title, text, mono }: { title: string; text: string; mono?: boolean }) {
  return (
    <Disclosure label={title} className="rx-cmdsec">
      <div className="rx-cmdbody" data-mono={mono || undefined}>{text}</div>
    </Disclosure>
  );
}

export function CommandView({ text, args }: { text: string; args?: readonly string[] | undefined }) {
  const [copied, setCopied] = useState(false);
  const { program, flags } = parseCommand(text, args);
  const value = (name: string) => flags.find((f) => f.name === name)?.value;
  const parted = flags.some((f) => PARTS.includes(f.name));
  const instructions = value('--append-system-prompt');
  const allow = rulesOf(value('--allowedTools') ?? '');
  const deny = rulesOf(value('--disallowedTools') ?? '');
  const other = flags.filter((f) => !PARTS.includes(f.name));
  const model = value('--model');
  const effort = value('--effort');
  const summary = [program.split(' ')[0], model, effort && t('cmdEffort', { effort }), allow.length > 0 && t(allow.length === 1 ? 'cmdAllowedOne' : 'cmdAllowedN', { n: allow.length }), deny.length > 0 && t('cmdBlockedN', { n: deny.length })].filter(Boolean).join(' · ');
  const copy = () => { void navigator.clipboard?.writeText(commandText(text, args)).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => undefined); };
  return (
    <div className="rx-cmdv">
      <div className="rx-cmdhead">
        {parted ? <span className="rx-cmdsum">{summary}</span> : <code className="rx-cmdline">{commandText(text, args)}</code>}
        <Button size="small" appearance="subtle" className="rx-tbb" icon={copied ? <Checkmark16Regular /> : <Copy16Regular />} aria-label={S.cmdCopy} title={S.cmdCopy} onClick={copy} />
      </div>
      {parted && (
        <>
          {instructions && <Section title={S.cmdInstructions} text={instructions} />}
          {allow.length > 0 && <Section title={S.cmdAllowed} text={allow.join('\n')} mono />}
          {deny.length > 0 && <Section title={S.cmdBlocked} text={deny.join('\n')} mono />}
          {other.length > 0 && <Section title={S.cmdOther} text={other.map((f) => (f.value === undefined ? f.name : `${f.name} ${quote(f.value)}`)).join('\n')} mono />}
        </>
      )}
    </div>
  );
}
