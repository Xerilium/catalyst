/**
 * Single-key triage: the key map and the cheat sheet. The map is pure; the page wires it to rows.
 */
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle } from './genesis';
import { shortcut, type Platform } from './platform';
import { S } from './strings';

/** What a key asks of the board. */
export type KeyAction =
  | { type: 'move'; by: 1 | -1 }
  | { type: 'open' | 'scope' | 'external' | 'toggle' | 'expand' | 'collapse' | 'action' | 'comment' | 'search' | 'help' | 'chord' | 'focus' }
  | { type: 'group'; n: number };

/** A key press, reduced to what the map reads. */
export interface KeyInput { key: string; meta: boolean; ctrl: boolean; alt: boolean; shift: boolean }

/**
 * Maps one key to an action. Single keys only: with a modifier held, nothing happens (`?` may carry Shift).
 * `chord` is the first key of `g` then a digit.
 * @req FR:reactor/board-page/keys.@keys
 * @req FR:reactor/board-page/keys.rows.move
 * @req FR:reactor/board-page/keys.open
 * @req FR:reactor/board-page/keys.open.external
 * @req FR:reactor/board-page/keys.details
 * @req FR:reactor/board-page/keys.details.close
 * @req FR:reactor/board-page/keys.details.toggle
 * @req FR:reactor/board-page/keys.action
 * @req FR:reactor/board-page/keys.comment
 * @req FR:reactor/board-page/keys.search
 * @req FR:reactor/board-page/keys.group
 * @req FR:reactor/board-page/keys.help
 * @req FR:reactor/focus/enter.key
 * @req FR:reactor/focus/keys.accept
 * @req FR:reactor/focus/keys.skip
 */
export function keyAction(k: KeyInput, chord: boolean): KeyAction | null {
  if (k.meta || k.ctrl || k.alt) return null;
  if (chord && /^[1-6]$/.test(k.key)) return { type: 'group', n: Number(k.key) };
  if (k.key === '?') return { type: 'help' };
  if (k.shift) return null;
  switch (k.key) {
    case 'j': case 'ArrowDown': return { type: 'move', by: 1 };
    case 'k': case 'ArrowUp': return { type: 'move', by: -1 };
    case 'Enter': return { type: 'open' };
    case 'o': return { type: 'external' };
    case ' ': return { type: 'toggle' };
    case 'ArrowRight': return { type: 'expand' };
    case 'ArrowLeft': return { type: 'collapse' };
    case 'a': return { type: 'action' };
    case 'c': return { type: 'comment' };
    case '/': return { type: 'search' };
    case 's': return { type: 'scope' };
    case 'g': return { type: 'chord' };
    case 'f': return { type: 'focus' };
    default: return null;
  }
}

/** The keys the cheat sheet lists, each with its words. */
// @req FR:reactor/board-page/keys.advertise
const LIST: [string[], 'keyMove' | 'keyOpen' | 'keyExternal' | 'keyDetails' | 'keyAction' | 'keyComment' | 'keySearch' | 'keyScope' | 'keyGroup' | 'keyEscape' | 'keyPane' | 'keySwitch' | 'keyHelp' | 'keyFocus' | 'keySettings' | 'keyNav'][] = [
  [['j', 'k'], 'keyMove'], [['Enter'], 'keyOpen'], [['Space', '→', '←'], 'keyDetails'], [['a'], 'keyAction'], [['c'], 'keyComment'], [['o'], 'keyExternal'],
  [['/'], 'keySearch'], [['s'], 'keyScope'], [['g', '1-6'], 'keyGroup'], [['Esc'], 'keyEscape'], [['Cmd+\\'], 'keyPane'], [['Cmd+B'], 'keyNav'], [['F6'], 'keySwitch'], [['f'], 'keyFocus'], [['?'], 'keyHelp'], [['Cmd+,'], 'keySettings'],
];

/**
 * The cheat sheet: a dialog 480px wide that lists the keys. The pane hides while it is open.
 * @req FR:reactor/board-page/keys.help
 * @req FR:reactor/board-page/keys.help.size
 * @req FR:reactor/board-page/keys.help.close
 * @req FR:reactor/board-page/keys.help.layer
 * @req FR:reactor/board-page/read.layer
 * @req FR:reactor/board-page/keys.settings.help
 * @req FR:reactor/app/native.keys
 */
export function CheatSheet({ open, platform, settings = true, onClose }: { open: boolean; platform: Platform; /** The host can open Settings. */ settings?: boolean; onClose: () => void }) {
  const keyName = (k: string) => (k.startsWith('Cmd+') ? shortcut(platform, k.slice(4)) : k);
  return (
    <Dialog open={open} onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface className="rx-keys" aria-label={S.keysTitle}>
        <DialogBody>
          <DialogTitle>{S.keysTitle}</DialogTitle>
          <DialogContent>
            <dl>
              {LIST.filter(([, word]) => word !== 'keySettings' || settings).map(([keys, word]) => (
                <div key={word} className="rx-keyrow">
                  <dt>{keys.map((k, i) => <span key={k}>{i > 0 && ' '}<kbd>{keyName(k)}</kbd></span>)}</dt>
                  <dd>{S[word]}</dd>
                </div>
              ))}
            </dl>
          </DialogContent>
          <DialogActions><Button appearance="primary" onClick={onClose}>{S.keysClose}</Button></DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
