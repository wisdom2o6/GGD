import { PLAYER_RADIUS } from './config.ts';
import { clamp, type Vec2 } from './math.ts';

export interface Rectangle extends Vec2 { width: number; height: number }
export type EnemyState = 'IDLE' | 'CHASE' | 'ATTACK' | 'RETURN' | 'DEFEATED' | 'RESPAWNING';
export const ENEMY_STATES: readonly EnemyState[] = ['IDLE', 'CHASE', 'ATTACK', 'RETURN', 'DEFEATED', 'RESPAWNING'];

export const ENEMY_DEFINITIONS = {
  JADE_BEAST: { name: 'Linh Thú Bích Lâm', maxHp: 48, attack: 12, defense: 2, speed: 105, radius: 20,
    aggro: 240, range: 42, leash: 360, cooldown: 1.4, respawn: 15, experience: 45n },
} as const;
export type EnemyDefinitionId = keyof typeof ENEMY_DEFINITIONS;

interface WorldMap {
  id: string; code: 'JADE_FOREST'; name: string; width: number; height: number;
  spawn: Vec2;
  terrain: readonly (Rectangle & { kind: 'path' | 'grass' })[];
  obstacles: readonly (Rectangle & { kind: 'rock' | 'grove' | 'water' })[];
  enemies: readonly (Vec2 & { id: string; definition: EnemyDefinitionId })[];
}

export const JADE_FOREST: WorldMap = {
  id: 'adb80080-d171-4387-a891-020000000002', code: 'JADE_FOREST', name: 'Bích Lâm', width: 2400, height: 2400,
  spawn: { x: 360, y: 460 },
  terrain: [
    { x: 0, y: 345, width: 2400, height: 230, kind: 'path' },
    { x: 1150, y: 0, width: 180, height: 2400, kind: 'path' },
    { x: 580, y: 360, width: 325, height: 480, kind: 'grass' },
    { x: 1440, y: 1080, width: 690, height: 630, kind: 'grass' },
    { x: 550, y: 1390, width: 550, height: 680, kind: 'grass' },
  ],
  obstacles: [
    { x: 100, y: 90, width: 340, height: 220, kind: 'grove' },
    { x: 615, y: 80, width: 265, height: 190, kind: 'rock' },
    { x: 135, y: 640, width: 350, height: 480, kind: 'water' },
    { x: 925, y: 605, width: 165, height: 440, kind: 'grove' },
    { x: 1500, y: 665, width: 530, height: 260, kind: 'water' },
    { x: 1450, y: 280, width: 200, height: 60, kind: 'rock' },
    { x: 240, y: 1620, width: 190, height: 500, kind: 'grove' },
    { x: 1440, y: 1920, width: 260, height: 260, kind: 'rock' },
    { x: 2100, y: 1200, width: 210, height: 525, kind: 'grove' },
  ],
  enemies: [
    { id: 'east-trail', definition: 'JADE_BEAST', x: 755, y: 460 },
    { id: 'south-grove', definition: 'JADE_BEAST', x: 780, y: 1550 },
    { id: 'upper-pass', definition: 'JADE_BEAST', x: 1750, y: 455 },
    { id: 'lower-pass', definition: 'JADE_BEAST', x: 1730, y: 1360 },
  ],
};

export function validWorldPosition(map: WorldMap, position: Vec2, radius = PLAYER_RADIUS) {
  const { x, y } = position;
  return Number.isFinite(x) && Number.isFinite(y) && x >= radius && y >= radius &&
    x <= map.width - radius && y <= map.height - radius &&
    !map.obstacles.some(box => x > box.x - radius && x < box.x + box.width + radius &&
      y > box.y - radius && y < box.y + box.height + radius);
}

export function moveInWorld(map: WorldMap, position: Vec2, delta: Vec2, radius: number): Vec2 {
  let x = clamp(position.x + delta.x, radius, map.width - radius);
  for (const box of map.obstacles) {
    if (position.y <= box.y - radius || position.y >= box.y + box.height + radius) continue;
    const left = box.x - radius;
    const right = box.x + box.width + radius;
    if (position.x <= left && x > left) x = left;
    if (position.x >= right && x < right) x = right;
  }
  let y = clamp(position.y + delta.y, radius, map.height - radius);
  for (const box of map.obstacles) {
    if (x <= box.x - radius || x >= box.x + box.width + radius) continue;
    const top = box.y - radius;
    const bottom = box.y + box.height + radius;
    if (position.y <= top && y > top) y = top;
    if (position.y >= bottom && y < bottom) y = bottom;
  }
  return { x, y };
}

// Slab intersection blocks strikes and projectiles through the same geometry as movement.
export function obstacleTime(map: WorldMap, start: Vec2, end: Vec2, padding = 0) {
  let first = Infinity;
  for (const box of map.obstacles) {
    let entry = 0;
    let exit = 1;
    for (const [a, b, min, max] of [
      [start.x, end.x, box.x - padding, box.x + box.width + padding],
      [start.y, end.y, box.y - padding, box.y + box.height + padding],
    ]) {
      const delta = b - a;
      if (delta === 0) {
        if (a < min || a > max) exit = -1;
      } else {
        const t1 = (min - a) / delta;
        const t2 = (max - a) / delta;
        entry = Math.max(entry, Math.min(t1, t2));
        exit = Math.min(exit, Math.max(t1, t2));
      }
    }
    if (entry <= exit) first = Math.min(first, entry);
  }
  return first;
}
