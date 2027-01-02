/**
 * The model and effort choices of Settings, shared by the sweep card and the chat composer so both show the same list and words.
 * @req FR:reactor/chat/composer.model
 */
import { S } from './strings';

/** The model choices after Default, as the value saved and the key of the words shown. */
export const MODELS = [['sonnet', 'sModelSonnet'], ['opus', 'sModelOpus'], ['haiku', 'sModelHaiku'], ['fable', 'sModelFable']] as const;
/** The effort choices after Default. */
export const EFFORTS = [['low', 'sEffortLow'], ['medium', 'sEffortMedium'], ['high', 'sEffortHigh'], ['xhigh', 'sEffortXhigh'], ['max', 'sEffortMax']] as const;
/** The name of a choice with its capacity note cut off: `Opus`. */
export const plain = (w: string): string => w.split(' · ')[0]!;

/** The words of a model or effort value as Settings shows them, or the value itself when Settings has no words for it. */
export const wordsOf = (list: readonly (readonly [string, keyof typeof S])[], value: string): string => {
  const hit = list.find(([v]) => v === value);
  return hit ? plain(S[hit[1]]) : value;
};
