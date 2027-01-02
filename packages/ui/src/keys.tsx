/**
 * The keys of the board: the key map and the cheat sheet. The map is pure; the page wires it to rows.
 */
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle } from './genesis';
import { shortcut, type Platform } from './platform';
import { S } from './strings';

/** What a key asks of the board. */
export type KeyAction =
  | { type: 'move'; by: 1 | -1 }
  | { type: 'open' | 'toggle' | 'expand' | 'collapse' | 'help' };

/** A key press, reduced to what the map reads. */
export interface KeyInput { key: string; meta: boolean; ctrl: boolean; alt: boolean; shift: boolean }

/**
 * Maps one key to an action. From the page, only `Cmd+/` (`Ctrl+/`) acts: a single key never acts, moves, or opens anything.
 * The arrows, Enter, and Space are the keys of a focused row, and the page runs them only when a row has the focus.
 * @req FR:reactor/board-page/keys.mod
 * @req FR:reactor/board-page/keys.sheet
 * @req FR:reactor/board-page/keys.rows.arrows
 * @req FR:reactor/board-page/keys.open
 * @req FR:reactor/board-page/keys.details
 * @req FR:reactor/board-page/keys.details.close
 * @req FR:reactor/board-page/keys.details.toggle
 */
export function keyAction(k: KeyInput): KeyAction | null {
  if (k.alt) return null;
  if (k.meta || k.ctrl) return k.key === '/' ? { type: 'help' } : null;
  if (k.shift) return null;
  switch (k.key) {
    case 'ArrowDown': return { type: 'move', by: 1 };
    case 'ArrowUp': return { type: 'move', by: -1 };
    case 'Enter': return { type: 'open' };
    case ' ': return { type: 'toggle' };
    case 'ArrowRight': return { type: 'expand' };
    case 'ArrowLeft': return { type: 'collapse' };
    default: return null;
  }
}

/** The keys the cheat sheet lists, each with its words. */
// @req FR:reactor/board-page/keys.advertise
const LIST: [string[], 'keyMove' | 'keyOpen' | 'keyDetails' | 'keySearch' | 'keyEscape' | 'keyPane' | 'keySwitch' | 'keyHelp' | 'keySettings' | 'keyNav' | 'keyUndoHeld'][] = [
  [['↑', '↓'], 'keyMove'], [['Enter'], 'keyOpen'], [['Space', '→', '←'], 'keyDetails'], [['Cmd+F'], 'keySearch'],
  [['Esc'], 'keyEscape'], [['Cmd+\\'], 'keyPane'], [['Cmd+B'], 'keyNav'], [['F6'], 'keySwitch'], [['Cmd+/'], 'keyHelp'], [['Cmd+,'], 'keySettings'], [['Cmd+Z'], 'keyUndoHeld'],
];

/**
 * The cheat sheet: a dialog 480px wide that lists the keys. The pane hides while it is open.
 * @req FR:reactor/board-page/keys.sheet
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
