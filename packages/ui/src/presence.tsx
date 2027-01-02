/**
 * The one presence mark of an agent: a dot whose color comes from its state, never from the surface that shows it.
 * Working is the brand color, Waiting for you is the attention color, Available is green, Offline is a grey ring. Red is for a failed run, never for presence.
 * The chip, the Chat tab, the header badge, the switcher, and the reply note all draw this dot.
 * @req FR:reactor/chat/presence.map
 */
import type { ChatPresence } from './chat';

export type PresenceState = ChatPresence | 'waiting';

/** The state to show: an agent that asks the owner something is Waiting for you, whatever its presence. */
export const presenceShown = (state: ChatPresence, waiting?: boolean): PresenceState => (waiting ? 'waiting' : state);

export function PresenceDot({ state, className, testId }: { state: PresenceState; className?: string; testId?: string }) {
  return <span className={className ? `rx-pd ${className}` : 'rx-pd'} data-state={state} data-presence={state} data-testid={testId} aria-hidden />;
}
