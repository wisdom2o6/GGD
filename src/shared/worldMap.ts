import { cultivationStep, isCultivationPosition } from './cultivation.ts';
import type { CharacterProgress } from './rpg.ts';
import { WORLD_SIZE, PLAYER_RADIUS } from './config.ts';
import { clamp, type Vec2 } from './math.ts';

export interface Rectangle extends Vec2 { width: number; height: number }
export type EnemyState = 'IDLE' | 'CHASE' | 'ATTACK' | 'PREPARE' | 'RECOVERY' | 'RETURN' | 'DEFEATED' | 'RESPAWNING';
export const ENEMY_STATES: readonly EnemyState[] = ['IDLE', 'CHASE', 'ATTACK', 'PREPARE', 'RECOVERY', 'RETURN', 'DEFEATED', 'RESPAWNING'];

export const ENEMY_DEFINITIONS = {
  JADE_BEAST: { name: 'Linh Thú Bích Lâm', maxHp: 48, attack: 12, defense: 2, speed: 105, radius: 20,
    aggro: 240, range: 42, leash: 360, cooldown: 1.4, respawn: 15, experience: 45n },
  RUIN_GUARD: { name: 'Cơ Giới Hộ Vệ', maxHp: 160, attack: 20, defense: 4, speed: 115, radius: 23,
    aggro: 290, range: 45, leash: 420, cooldown: 1.6, respawn: 20, experience: 65n },
  RUIN_ELITE: { name: 'Huyền Linh Vệ', maxHp: 280, attack: 28, defense: 6, speed: 125, radius: 27,
    aggro: 320, range: 68, leash: 460, cooldown: 2.1, respawn: 28, experience: 100n },
  RUIN_BOSS: { name: 'Huyền Cơ Khôi Lỗi', maxHp: 1500, attack: 36, defense: 8, speed: 135, radius: 44,
    aggro: 500, range: 88, leash: 540, cooldown: 2.4, respawn: 90, experience: 350n },
} as const;
export const RUIN_COMBAT = {
  elite: { preparation: 0.65, active: 0.1, recovery: 0.65, radius: 95 },
  boss: { preparation: 0.85, active: 0.12, recovery: 0.9, meleeRadius: 116, shockwaveRadius: 235,
    firstThreshold: 0.7, secondThreshold: 0.3, frenzyCooldown: 1.75 },
} as const;
export type EnemyDefinitionId = keyof typeof ENEMY_DEFINITIONS;

export type RegionCode = 'JADE_FOREST' | 'THIEN_CO_CITY' | 'HUYEN_CO_RUINS';
export interface WorldMap {
  id: string; code: RegionCode; name: string; width: number; height: number;
  spawn: Vec2;
  combat: 'SAFE' | 'PVE';
  terrain: readonly (Rectangle & { kind: 'path' | 'grass' })[];
  obstacles: readonly (Rectangle & { kind: 'rock' | 'grove' | 'water' })[];
  enemies: readonly (Vec2 & { id: string; definition: EnemyDefinitionId })[];
}

export const JADE_FOREST: WorldMap = {
  id: 'adb80080-d171-4387-a891-020000000002', code: 'JADE_FOREST', name: 'Bích Lâm', width: 2400, height: 2400,
  spawn: { x: 360, y: 460 }, combat: 'PVE',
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

export const THIEN_CO_CITY: WorldMap = {
  id: 'adb80080-d171-4387-a891-020000000003', code: 'THIEN_CO_CITY', name: 'Thiên Cơ Thành',
  width: 2400, height: 2400, spawn: { x: 1270, y: 1200 }, combat: 'SAFE',
  terrain: [
    { x: 0, y: 1110, width: 2400, height: 180, kind: 'path' },
    { x: 880, y: 860, width: 640, height: 680, kind: 'path' },
    { x: 1060, y: 0, width: 280, height: 2400, kind: 'path' },
  ],
  obstacles: [
    { x: 505, y: 765, width: 275, height: 280, kind: 'rock' },
    { x: 1600, y: 765, width: 280, height: 280, kind: 'rock' },
    { x: 505, y: 1370, width: 275, height: 280, kind: 'rock' },
    { x: 1600, y: 1370, width: 280, height: 280, kind: 'rock' },
    { x: 900, y: 925, width: 85, height: 110, kind: 'water' },
    { x: 1415, y: 925, width: 85, height: 110, kind: 'water' },
  ],
  enemies: [],
};

export const HUYEN_CO_RUINS: WorldMap = {
  id: 'adb80080-d171-4387-a891-020000000004', code: 'HUYEN_CO_RUINS', name: 'Huyền Cơ Di Tích',
  width: 3200, height: 3200, spawn: { x: 530, y: 1580 }, combat: 'PVE',
  terrain: [
    { x: 0, y: 1420, width: 3200, height: 350, kind: 'path' },
    { x: 660, y: 950, width: 820, height: 1290, kind: 'path' },
    { x: 1930, y: 1190, width: 1170, height: 850, kind: 'path' },
  ],
  obstacles: [
    { x: 760, y: 1030, width: 620, height: 105, kind: 'rock' },
    { x: 760, y: 2050, width: 620, height: 105, kind: 'rock' },
    { x: 1460, y: 1170, width: 155, height: 330, kind: 'rock' },
    { x: 1460, y: 1740, width: 155, height: 330, kind: 'rock' },
    { x: 1940, y: 1200, width: 1090, height: 80, kind: 'rock' },
    { x: 1940, y: 1960, width: 1090, height: 80, kind: 'rock' },
  ],
  enemies: [
    { id: 'entrance-watch', definition: 'RUIN_GUARD', x: 850, y: 1530 },
    { id: 'north-watch', definition: 'RUIN_GUARD', x: 1100, y: 1240 },
    { id: 'south-watch', definition: 'RUIN_GUARD', x: 1120, y: 1930 },
    { id: 'inner-watch', definition: 'RUIN_ELITE', x: 1765, y: 1600 },
    { id: 'boss', definition: 'RUIN_BOSS', x: 2530, y: 1600 },
  ],
};

export const REGIONS: Record<RegionCode, WorldMap> = { JADE_FOREST, THIEN_CO_CITY, HUYEN_CO_RUINS };
export const ARENA = { ...WORLD_SIZE, code: 'COMBAT_ARENA', name: 'Đấu trường' } as const;
export const isRegionCode = (code: unknown): code is RegionCode =>
  typeof code === 'string' && Object.hasOwn(REGIONS, code);

export const PORTAL_RADIUS = 84;
export const TRAVEL_QUIET_MS = 5000;
export function canEnterRuins(progress: Pick<CharacterProgress, 'level' | 'realmCode' | 'realmStage'> | undefined, completedQ003: boolean) {
  if (!progress || progress.level < 5 || !completedQ003) return false;
  const position = { realm: progress.realmCode, stage: progress.realmStage };
  return isCultivationPosition(position) && cultivationStep(position) >= 1;
}

export const RUIN_REQUIREMENTS = 'Hoàn thành Q003 · Cấp 5 · Luyện Khí tầng 2';
interface Portal extends Vec2 { from: RegionCode; to: RegionCode; arrival: Vec2 }
export const PORTALS = {
  'forest-city': { from: 'JADE_FOREST', to: 'THIEN_CO_CITY', x: 200, y: 465, arrival: THIEN_CO_CITY.spawn },
  'city-forest': { from: 'THIEN_CO_CITY', to: 'JADE_FOREST', x: 1390, y: 1200, arrival: { x: 310, y: 465 } },
  'forest-ruins': { from: 'JADE_FOREST', to: 'HUYEN_CO_RUINS', x: 2250, y: 475, arrival: HUYEN_CO_RUINS.spawn },
  'ruins-forest': { from: 'HUYEN_CO_RUINS', to: 'JADE_FOREST', x: 400, y: 1580, arrival: { x: 2135, y: 475 } },
} as const satisfies Record<string, Portal>;
export type PortalId = keyof typeof PORTALS;
export const PORTAL_IDS = Object.keys(PORTALS) as PortalId[];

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
