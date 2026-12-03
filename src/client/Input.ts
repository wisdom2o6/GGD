import { type Vec2 } from '../shared/math';
import { type QueuedAction } from '../shared/Player';

export class Input {
  private keys = new Set<string>();
  mousePos: Vec2 = { x: 0, y: 0 };
  private queuedAction: QueuedAction | null = null;

  constructor(canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      if (e.code === 'Space') this.queuedAction = 'JUMP';
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') this.queuedAction = 'DASH';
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

    canvas.addEventListener('mousemove', (e) => {
      const rect = canvas.getBoundingClientRect();
      this.mousePos = {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      };
    });

    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0) this.queuedAction = 'ATTACK';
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
