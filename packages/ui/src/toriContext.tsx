/**
 * The context of a chat of Tori: the chip of the PR she helps with, and the prompts that send in one click.
 * @req FR:reactor/chat/tori.context
 * @req FR:reactor/chat/tori.context.remove
 * @req FR:reactor/chat/tori.context.prompts
 */
import { Button, Dismiss16Regular } from './genesis';
import { repoName } from './board';
import { S, t } from './strings';

export function ToriContextBar({ context, onRemove, onPrompt }: { context: { repo: string; number: number }; onRemove: () => void; onPrompt: (text: string) => void }) {
  const pr = `${repoName(context.repo)} #${context.number}`;
  return (
    <div className="rx-toricx">
      <ul className="rx-chips" data-testid="tori-prompts" aria-label={S.chatToriPrompts}>
        {(['chatCxWhy', 'chatCxFix', 'chatCxDid'] as const).map((k) => t(k, { pr })).map((p) => <li key={p}><button type="button" className="rx-chip" onClick={() => onPrompt(p)}>{p}</button></li>)}
      </ul>
      <span className="rx-cxchip" data-testid="tori-context">
        <span>{t('chatToriHelping', { alias: repoName(context.repo), n: context.number })}</span>
        <Button size="small" appearance="subtle" className="rx-tbb" icon={<Dismiss16Regular />} aria-label={S.chatToriStop} title={S.chatToriStop} onClick={onRemove} />
      </span>
    </div>
  );
}
