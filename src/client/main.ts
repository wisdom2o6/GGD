import { Dummy } from '../shared/Dummy';
import { type ArenaBounds, Player } from '../shared/Player';
import { Projectile } from '../shared/Projectile';
import { Input } from './Input';
import { Renderer } from './Renderer';

const canvas = document.getElementById('gameCanvas') as HTMLCanvasElement;
const arena: ArenaBounds = {
  width: window.innerWidth,
  height: window.innerHeight,
};

function resizeCanvas() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  arena.width = canvas.width;
  arena.height = canvas.height;
}
resizeCanvas();
window.addEventListener('resize', resizeCanvas);

const input = new Input(canvas);
const renderer = new Renderer(canvas);
const player = new Player(arena.width * 0.35, arena.height * 0.5);
const dummy = new Dummy(arena.width * 0.65, arena.height * 0.5);
const projectiles: Projectile[] = [];

const FIXED_DT = 1 / 60;
let accumulator = 0;
let lastTime = performance.now();
let hitStopTimer = 0;

function triggerHitStop(duration: number) {
  hitStopTimer = Math.max(hitStopTimer, duration);
}

function step(dt: number) {
  if (hitStopTimer > 0) {
    hitStopTimer -= dt;
    return;
  }

  const moveInput = input.getMoveVector();
  const action = input.consumeAction();
  if (action) {
    player.queueAction(action);
  }

  player.update(dt, moveInput, input.mousePos, arena, dummy, projectiles, triggerHitStop);
  dummy.update(dt, arena, player, triggerHitStop);

  for (let i = projectiles.length - 1; i >= 0; i--) {
    projectiles[i].update(dt, arena, dummy, triggerHitStop);
    if (!projectiles[i].alive) {
      projectiles.splice(i, 1);
    }
  }
}

function loop(now: number) {
  const frameTime = Math.min((now - lastTime) / 1000, 0.1);
  lastTime = now;
  accumulator += frameTime;

  while (accumulator >= FIXED_DT) {
    step(FIXED_DT);
    accumulator -= FIXED_DT;
  }

  renderer.render(player, dummy, projectiles, arena);
  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);