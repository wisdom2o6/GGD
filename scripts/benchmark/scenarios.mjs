import { clamp, normalize } from '../../src/shared/math.ts';
import { WORLD_SIZE } from '../../src/shared/config.ts';

export const SCENARIOS = ['idle', 'movement', 'pve', 'pvp', 'burst', 'churn', 'slow'];
export const STILL = { x: 0, y: 0 };

export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function aimAt({ x, y }) {
  return { x: clamp(x / WORLD_SIZE.width, 0, 1), y: clamp(y / WORLD_SIZE.height, 0, 1) };
}

function closestPlayer(frame, player) {
  let closest;
  let distance = Infinity;
  for (const candidate of frame.players) {
    if (candidate.id === player.id || !candidate.hp) continue;
    const d = (candidate.x - player.x) ** 2 + (candidate.y - player.y) ** 2;
    if (d < distance) {
      distance = d;
      closest = candidate;
    }
  }
  return closest;
}

export function makeDriver(scenario, random) {
  const phase = random() * 2 * Math.PI;
  let nextAction = 200 + random() * 500;
  let nextParry = 0;
  let actionIndex = 0;
  let lastBurst = -1;
  const rotation = ['ATTACK', 'ATTACK', 'JUMP', 'ATTACK', 'DASH', 'ATTACK', 'SKILL_2', 'PARRY'];
  return (client, elapsedMs) => {
    if (scenario === 'idle') return;
    const frame = client.snapshot;
    const player = frame?.players.find(({ id }) => id === client.id);
    if (!player || !player.hp) return;

    if (scenario === 'movement' || scenario === 'slow') {
      const angle = phase + elapsedMs / 900;
      client.input({ x: Math.cos(angle), y: Math.sin(angle) }, aimAt({
        x: player.x + 160 * Math.cos(angle + 0.4), y: player.y + 160 * Math.sin(angle + 0.4),
      }));
      return;
    }

    const target = scenario === 'pvp' ? closestPlayer(frame, player) : frame.dummy;
    if (!target) return;
    const aim = aimAt(target);
    if (scenario === 'burst') {
      const burst = Math.floor(elapsedMs / 3600);
      if (burst !== lastBurst) {
        lastBurst = burst;
        client.input(STILL, aimAt(client.mode === 'PVP' ? { x: 640, y: 460 } : target), 'SKILL_2');
      }
      return;
    }
    const delta = { x: target.x - player.x, y: target.y - player.y };
    const distance = Math.hypot(delta.x, delta.y);
    const move = distance > 83 ? normalize(delta) : STILL;
    let action;
    if (distance < 130 && player.z === 0 && elapsedMs >= nextParry && target.attack?.phase === 'ATTACK_STARTUP') {
      nextParry = elapsedMs + 750;
      action = 'PARRY';
    } else if (elapsedMs >= nextAction && distance < 135) {
      nextAction = elapsedMs + 470 + random() * 85;
      action = rotation[actionIndex++ % rotation.length];
    }
    client.input(move, aim, action);
  };
}
