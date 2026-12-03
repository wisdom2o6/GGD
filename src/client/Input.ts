import { type Vec2 } from '../shared/math';
import type { OnlineAction, QueuedAction } from '../shared/Player';

export class Input {
  private keys = new Set<string>();
  mousePos: Vec2 = { x: 0, y: 0 };
  private queuedAction: QueuedAction | null = null;

  constructor(canvas: HTMLCanvasElement, onOnlineAction?: (action: OnlineAction, aim?: Vec2) => void) {
    window.addEventListener('keydown', (e) => {
      const spaceWasDown = this.keys.has('Space');
      const shiftWasDown = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
      this.keys.add(e.code);
      const action = e.code === 'Space' ? 'JUMP' : e.code === 'ShiftLeft' || e.code === 'ShiftRight' ? 'DASH' : null;
      if (action) {
        if (!onOnlineAction) this.queuedAction = action;
        else {
          const wasDown = action === 'JUMP' ? spaceWasDown : shiftWasDown;
          if (!e.repeat && !wasDown) onOnlineAction(action);
        }
      }
      if (e.code === 'KeyE') this.queuedAction = 'PARRY';
      if (e.code === 'KeyQ') this.queuedAction = 'LAUNCHER';
      if (e.code === 'Digit1') this.queuedAction = 'SKILL_1';
      if (e.code === 'Digit2') this.queuedAction = 'SKILL_2';
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    const clear = () => {
      this.keys.clear();
      this.queuedAction = null;
    };
    window.addEventListener('blur', clear);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) clear();
    });

    const updatePointer = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      this.mousePos = {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      };
    };
    canvas.addEventListener('mousemove', updatePointer);

    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0) {
        if (onOnlineAction) {
          updatePointer(e);
          onOnlineAction('ATTACK', this.mousePos);
        } else {
          this.queuedAction = 'ATTACK';
        }
      }
      if (e.button === 2) this.queuedAction = 'PARRY';
    });

    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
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
