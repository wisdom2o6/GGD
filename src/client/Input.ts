import { type Vec2 } from '../shared/math';
import type { OnlineAction, QueuedAction } from '../shared/Player';

const MOVEMENT_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight']);
const UI_CONTROLS = 'button, a, input, textarea, select, summary, [contenteditable], dialog';

export class Input {
  private listeners = new AbortController();
  private keys = new Set<string>();
  mousePos: Vec2 = { x: 0, y: 0 };
  private queuedAction: QueuedAction | null = null;
  private enabled?: boolean;

  constructor(canvas: HTMLCanvasElement, onOnlineAction?: (action: OnlineAction, aim?: Vec2) => void,
    onOnlineMovement?: (move: Vec2) => void, onGameplayFocusLost?: () => void) {
    const options = { signal: this.listeners.signal };
    const movementBefore = (code: string) => onOnlineMovement && MOVEMENT_KEYS.has(code) ? this.getMoveVector() : undefined;
    const notifyMovement = (before?: Vec2) => {
      if (!before) return;
      const move = this.getMoveVector();
      if (move.x !== before.x || move.y !== before.y) onOnlineMovement?.(move);
    };
    window.addEventListener('keydown', (e) => {
      if (this.enabled === false || (this.enabled === true &&
          (e.defaultPrevented || e.isComposing || (e.repeat && !this.keys.has(e.code)) ||
            (e.target instanceof Element && e.target.closest(UI_CONTROLS))))) return;
      const before = movementBefore(e.code);
      const spaceWasDown = this.keys.has('Space');
      const shiftWasDown = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
      const parryWasDown = this.keys.has('KeyE');
      const volleyWasDown = this.keys.has('Digit2');
      this.keys.add(e.code);
      notifyMovement(before);
      const action = e.code === 'Space' ? 'JUMP' : e.code === 'ShiftLeft' || e.code === 'ShiftRight' ? 'DASH' : null;
      if (action) {
        if (!onOnlineAction) this.queuedAction = action;
        else {
          const wasDown = action === 'JUMP' ? spaceWasDown : shiftWasDown;
          if (!e.repeat && !wasDown) onOnlineAction(action);
        }
      }
      if (e.code === 'KeyE') {
        if (!onOnlineAction) this.queuedAction = 'PARRY';
        else if (!e.repeat && !parryWasDown) onOnlineAction('PARRY', this.mousePos);
      }
      if (e.code === 'KeyQ') this.queuedAction = 'LAUNCHER';
      if (e.code === 'Digit1') this.queuedAction = 'SKILL_1';
      if (e.code === 'Digit2') {
        if (!onOnlineAction) this.queuedAction = 'SKILL_2';
        else if (!e.repeat && !volleyWasDown) onOnlineAction('SKILL_2', this.mousePos);
      }
    }, options);

    window.addEventListener('keyup', (e) => {
      const before = movementBefore(e.code);
      this.keys.delete(e.code);
      notifyMovement(before);
    }, options);

    const clear = () => {
      const before = onOnlineMovement && this.getMoveVector();
      this.keys.clear();
      this.queuedAction = null;
      if (onGameplayFocusLost) onGameplayFocusLost();
      else notifyMovement(before);
    };
    window.addEventListener('blur', clear, options);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) clear();
    }, options);
    if (onGameplayFocusLost) document.addEventListener('focusin', event => {
      if (event.target instanceof Element && event.target.closest(UI_CONTROLS)) clear();
    }, options);

    const updatePointer = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      this.mousePos = {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      };
    };
    canvas.addEventListener('mousemove', updatePointer, options);

    canvas.addEventListener('mousedown', (e) => {
      if (this.enabled === false) return;
      if (e.button === 0 || e.button === 2) {
        const action = e.button === 0 ? 'ATTACK' : 'PARRY';
        if (onOnlineAction) {
          updatePointer(e);
          onOnlineAction(action, this.mousePos);
        } else {
          this.queuedAction = action;
        }
      }
    }, options);

    canvas.addEventListener('contextmenu', (e) => e.preventDefault(), options);
  }

  dispose() {
    this.listeners.abort();
    this.keys.clear();
    this.queuedAction = null;
  }

  setEnabled(enabled: boolean) {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    this.keys.clear();
    this.queuedAction = null;
  }

  getMoveVector(): Vec2 {
    let x = 0;
    let y = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) y -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) y += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;
    return { x, y };
  }

  consumeAction(): QueuedAction | null {
    const action = this.queuedAction;
    this.queuedAction = null;
    return action;
  }
}
