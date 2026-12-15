import type { Vec2 } from './math.ts';
import {
  AIR_COMBO, BASIC_COMBO, DUMMY_GROUND_SLAM_SECONDS, PROJECTILE_CONFIG, isAttackPhase, isParryPhase,
  type AttackPhase, type ParryPhase,
} from './combat.ts';
import { validLevel } from './rpg.ts';
import { ENEMY_DEFINITIONS, ENEMY_STATES, HUYEN_CO_RUINS, REGIONS, isRegionCode, type EnemyDefinitionId, type RegionCode, type EnemyState } from './worldMap.ts';
import { MAX_PLAYERS, MAX_ACTIVE_PROJECTILES, type CombatMode } from './config.ts';
import type { OnlineAction } from './Player.ts';
import { MAX_CLASS_FLASHES, isClassCode, type ClassCombatView } from './classCombat.ts';

export const PROTOCOL_VERSION = 1;
export const MAX_CLIENT_MESSAGE_BYTES = 1024;
export const MAX_COMBAT_EVENTS = 128;
export const PVP_SUBPROTOCOL = 'ggd-pvp-v1';

export interface PlayerSnapshot {
  id: string;
  x: number;
  y: number;
  facingAngle: number;
  state: 'IDLE' | 'MOVE';
  z?: number;
  dashing?: boolean;
  hp?: number;
  maxHp?: number;
  rpg?: { level: number; mp: number; maxMp: number };
  reaction?: 'STAGGER' | 'DEFEATED';
  attack?: { phase: AttackPhase; air: boolean; stage?: number };
  parry?: ParryPhase;
  casting?: true;
  lastProcessedSeq: number;
}

export interface EnemySnapshot extends Vec2 {
  id: string; generation: string; definition: EnemyDefinitionId;
  hp: number; maxHp: number; state: EnemyState;
  slowMs?: number;
  phase?: 1 | 2 | 3;
  warning?: { kind: 'melee' | 'shockwave'; radius: number; remainingMs: number };
}

export interface ActionRequest {
  id: number;
  type: OnlineAction;
}

export interface DummySnapshot extends Vec2 {
  id: string;
  z: number;
  hp: number;
  maxHp: number;
  state: 'IDLE' | 'AIRBORNE' | 'STAGGER' | 'DEFEATED';
  facingAngle?: number;
  attack?: { phase: AttackPhase; targetId?: string };
  groundSlam?: number;
}

interface CombatContact extends Vec2 {
  id: number;
  tick: number;
  attackerId: string;
  targetId: string;
}

export interface CombatHit extends CombatContact {
  type: 'MELEE_HIT';
  damage: number;
}

export interface ParrySuccess extends CombatContact {
  type: 'PARRY_SUCCESS';
  damage?: never;
}

export interface ProjectileHit extends CombatContact {
  type: 'PROJECTILE_HIT';
  projectileId: number;
  damage: number;
  z: number;
}

export interface ProjectileSnapshot extends Vec2 {
  id: number;
  ownerId: string;
  z: number;
  angle: number;
  life: number;
}

export type CombatEvent = CombatHit | ParrySuccess | ProjectileHit;

type Versioned = { version: typeof PROTOCOL_VERSION };

export type ClientMessage = Versioned & (
  | { type: 'join' }
  | { type: 'input'; seq: number; move: Vec2; aim: Vec2; action?: ActionRequest }
  | { type: 'ping'; nonce: number }
);

export type InputMessage = Extract<ClientMessage, { type: 'input' }>;

export type ServerMessage = Versioned & (
  | {
    type: 'welcome'; playerId: string; world: { width: number; height: number };
    tickRate: number; snapshotRate: number; movementAbilities?: true; meleeCombat?: true; meleeParry?: true; projectileCombat?: true;
    combatMode?: CombatMode;
    admission?: 'fresh' | 'resumed';
    map?: RegionCode;
  }
  | {
    type: 'snapshot'; tick: number; serverTime: number; players: PlayerSnapshot[]; dummy?: DummySnapshot;
    combatMode?: CombatMode;
    enemies?: EnemySnapshot[];
    map?: RegionCode;
    combatEvents?: CombatHit[]; counterattackEvents?: CombatHit[]; parryEvents?: ParrySuccess[];
    projectiles?: ProjectileSnapshot[]; projectileEvents?: ProjectileHit[];
    classCombat?: ClassCombatView;
  }
  | { type: 'pong'; nonce: number; serverTime: number }
  | { type: 'error'; code: string }
);

export type SnapshotMessage = Extract<ServerMessage, { type: 'snapshot' }>;

export function readObject(text: string): Record<string, unknown> | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return;
  }
  if (isObject(value)) return value;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function isCounter(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isVector(value: unknown, min: number, max: number): value is Vec2 {
  return isObject(value) && Object.keys(value).length === 2 &&
    isInRange(value.x, min, max) && isInRange(value.y, min, max);
}

function isActionRequest(value: unknown): value is ActionRequest {
  return isObject(value) && Object.keys(value).length === 2 &&
    isCounter(value.id) &&
    (value.type === 'JUMP' || value.type === 'DASH' || value.type === 'ATTACK' || value.type === 'PARRY' || value.type === 'SKILL_2');
}

export function parseClientMessage(text: string):
  { message: ClientMessage } | { error: string } {
  return parseClientObject(readObject(text));
}

export function parseClientObject(data: Record<string, unknown> | undefined):
  { message: ClientMessage } | { error: string } {
  if (!data) return { error: 'INVALID_MESSAGE' };
  if (data.version !== PROTOCOL_VERSION) return { error: 'UNSUPPORTED_VERSION' };

  const version = PROTOCOL_VERSION;
  const fieldCount = Object.keys(data).length;
  switch (data.type) {
    case 'join':
      if (fieldCount === 2) return { message: { version, type: 'join' } };
      break;
    case 'input': {
      const { seq, move, aim, action } = data;
      if (!isCounter(seq) || !isVector(move, -1, 1) || !isVector(aim, 0, 1)) break;
      if (fieldCount === 5 && action === undefined) return { message: { version, type: 'input', seq, move, aim } };
      if (fieldCount === 6 && isActionRequest(action)) {
        return { message: { version, type: 'input', seq, move, aim, action } };
      }
      break;
    }
    case 'ping':
      if (fieldCount === 3 && isCounter(data.nonce)) {
        return { message: { version, type: 'ping', nonce: data.nonce } };
      }
      break;
    default:
      return { error: 'UNSUPPORTED_MESSAGE' };
  }
  return { error: 'INVALID_MESSAGE' };
}

function isPlayerSnapshot(value: unknown): value is PlayerSnapshot {
  return isObject(value) && typeof value.id === 'string' &&
    isInRange(value.x, 0, Number.MAX_SAFE_INTEGER) && isInRange(value.y, 0, Number.MAX_SAFE_INTEGER) &&
    isInRange(value.facingAngle, -Math.PI, Math.PI) &&
    (value.state === 'IDLE' || value.state === 'MOVE') &&
    (value.z === undefined || isInRange(value.z, 0, Number.MAX_SAFE_INTEGER)) &&
    (value.dashing === undefined || typeof value.dashing === 'boolean') &&
    ((value.hp === undefined && value.maxHp === undefined) || isHealth(value.hp, value.maxHp)) &&
    (value.rpg === undefined || (isObject(value.rpg) && validLevel(value.rpg.level) &&
      isCounter(value.rpg.maxMp) && isInRange(value.rpg.mp, 0, value.rpg.maxMp))) &&
    (value.reaction === undefined ||
      (value.reaction === 'STAGGER' && typeof value.hp === 'number' && value.hp > 0) ||
      (value.reaction === 'DEFEATED' && value.hp === 0 && value.attack === undefined && value.dashing !== true)) &&
    (value.attack === undefined || isPlayerAttack(value.attack)) &&
    (value.parry === undefined || (isParryPhase(value.parry) &&
      value.hp !== 0 && value.reaction === undefined && value.dashing !== true && value.attack === undefined)) &&
    (value.casting === undefined || (value.casting === true && value.hp !== 0 && value.reaction === undefined &&
      value.dashing !== true && value.attack === undefined && value.parry === undefined)) &&
    (value.lastProcessedSeq === -1 || isCounter(value.lastProcessedSeq));
}

function isEnemy(value: unknown): value is EnemySnapshot {
  return isObject(value) && typeof value.id === 'string' && value.id.length <= 64 &&
    typeof value.generation === 'string' && /^[a-f0-9-]{36}$/.test(value.generation) &&
    typeof value.definition === 'string' && Object.hasOwn(ENEMY_DEFINITIONS, value.definition) &&
    isInRange(value.x, 0, HUYEN_CO_RUINS.width) && isInRange(value.y, 0, HUYEN_CO_RUINS.height) &&
    isHealth(value.hp, value.maxHp) && ENEMY_STATES.includes(value.state as EnemyState) &&
    (value.slowMs === undefined || (isCounter(value.slowMs) && value.slowMs <= 2000)) &&
    (value.phase === undefined || (value.definition === 'RUIN_BOSS' && [1, 2, 3].includes(value.phase as number))) &&
    (value.warning === undefined || (value.state === 'PREPARE' && isObject(value.warning) &&
      (value.warning.kind === 'melee' || value.warning.kind === 'shockwave') &&
      isInRange(value.warning.radius, 1, 250) && isInRange(value.warning.remainingMs, 1, 1000))) &&
    ((value.state === 'DEFEATED' || value.state === 'RESPAWNING') === (value.hp === 0));
}

function isPlayerAttack(value: unknown): boolean {
  return isObject(value) && isAttackPhase(value.phase) && typeof value.air === 'boolean' &&
    (value.stage === undefined ||
      (isCounter(value.stage) && value.stage >= 1 && value.stage <= (value.air ? AIR_COMBO : BASIC_COMBO).length));
}

function isHealth(hp: unknown, maxHp: unknown): boolean {
  return isCounter(maxHp) && maxHp > 0 && isCounter(hp) && hp <= maxHp;
}

function isDummySnapshot(value: unknown): value is DummySnapshot {
  return isObject(value) && typeof value.id === 'string' &&
    isInRange(value.x, 0, Number.MAX_SAFE_INTEGER) && isInRange(value.y, 0, Number.MAX_SAFE_INTEGER) &&
    isInRange(value.z, 0, Number.MAX_SAFE_INTEGER) && isHealth(value.hp, value.maxHp) &&
    (value.facingAngle === undefined || isInRange(value.facingAngle, -Math.PI, Math.PI)) &&
    (value.groundSlam === undefined ||
      (value.state !== 'DEFEATED' && isInRange(value.groundSlam, 0, DUMMY_GROUND_SLAM_SECONDS) && value.groundSlam > 0)) &&
    (value.attack === undefined || (value.state === 'IDLE' && isObject(value.attack) &&
      isInRange(value.facingAngle, -Math.PI, Math.PI) && isAttackPhase(value.attack.phase) &&
      (value.attack.targetId === undefined || typeof value.attack.targetId === 'string'))) &&
    (value.state === 'DEFEATED' ? value.hp === 0 : value.hp !== 0 &&
      (value.state === 'IDLE' || value.state === 'AIRBORNE' || value.state === 'STAGGER'));
}

function isCombatContact(value: Record<string, unknown>): boolean {
  return isCounter(value.id) && isCounter(value.tick) &&
    typeof value.attackerId === 'string' && typeof value.targetId === 'string' && value.attackerId !== value.targetId &&
    isInRange(value.x, 0, Number.MAX_SAFE_INTEGER) && isInRange(value.y, 0, Number.MAX_SAFE_INTEGER);
}

function isCombatHit(value: unknown): value is CombatHit {
  return isObject(value) && value.type === 'MELEE_HIT' && isCombatContact(value) && isCounter(value.damage) && value.damage > 0;
}

function isParrySuccess(value: unknown): value is ParrySuccess {
  return isObject(value) && value.type === 'PARRY_SUCCESS' && isCombatContact(value) && value.damage === undefined;
}

function isProjectile(value: unknown): value is ProjectileSnapshot {
  return isObject(value) && isCounter(value.id) && typeof value.ownerId === 'string' &&
    isInRange(value.x, 0, Number.MAX_SAFE_INTEGER) && isInRange(value.y, 0, Number.MAX_SAFE_INTEGER) &&
    isInRange(value.z, 0, Number.MAX_SAFE_INTEGER) && isInRange(value.angle, -Math.PI, Math.PI) &&
    isInRange(value.life, 0, PROJECTILE_CONFIG.lifetime) && value.life > 0;
}

function isProjectileHit(value: unknown): value is ProjectileHit {
  return isObject(value) && value.type === 'PROJECTILE_HIT' && isCombatContact(value) &&
    isCounter(value.projectileId) && isCounter(value.damage) && value.damage > 0 &&
    isInRange(value.z, 0, Number.MAX_SAFE_INTEGER);
}

function isCombatMode(value: unknown): value is CombatMode | undefined {
  return value === undefined || value === 'PVE' || value === 'PVP';
}

export function parseServerMessage(text: string): ServerMessage | undefined {
  const data = readObject(text);
  return data && parseServerObject(data);
}

export function parseServerObject(data: Record<string, unknown>): ServerMessage | undefined {
  if (data.version !== PROTOCOL_VERSION) return;

  const version = PROTOCOL_VERSION;
  const { combatMode } = data;
  if (!isCombatMode(combatMode)) return;
  switch (data.type) {
    case 'welcome': {
      const { playerId, world, tickRate, snapshotRate, movementAbilities, meleeCombat, meleeParry, projectileCombat, admission, map } = data;
      if (typeof playerId === 'string' && isObject(world) && isInRange(world.width, 1, Number.MAX_SAFE_INTEGER) &&
        isInRange(world.height, 1, Number.MAX_SAFE_INTEGER) && isCounter(tickRate) &&
        isCounter(snapshotRate) && snapshotRate > 0 && tickRate >= snapshotRate &&
        (movementAbilities === undefined || movementAbilities === true) && (meleeCombat === undefined || meleeCombat === true) &&
        (meleeParry === undefined || meleeParry === true) && (projectileCombat === undefined || projectileCombat === true) &&
        (map === undefined || (isRegionCode(map) && world.width === REGIONS[map].width && world.height === REGIONS[map].height)) &&
        (admission === undefined || admission === 'fresh' || admission === 'resumed')) {
        return {
          version, type: 'welcome', playerId, world: { width: world.width, height: world.height },
          tickRate, snapshotRate, movementAbilities, meleeCombat, meleeParry, projectileCombat,
          ...(combatMode === undefined ? {} : { combatMode }),
          ...(admission === undefined ? {} : { admission }),
          ...(map === undefined ? {} : { map }),
        };
      }
      break;
    }
    case 'snapshot':
      return validateSnapshot(data);
    case 'pong':
      if (isCounter(data.nonce) && isCounter(data.serverTime)) {
        return { version, type: 'pong', nonce: data.nonce, serverTime: data.serverTime };
      }
      break;
    case 'error':
      if (typeof data.code === 'string') return { version, type: 'error', code: data.code };
      break;
  }
}

function validClassCombat(value: unknown, players: PlayerSnapshot[], projectiles?: ProjectileSnapshot[]): value is ClassCombatView {
  if (!isObject(value)) return false;
  const { players: schools, bolts, fields, flashes } = value;
  if (!Array.isArray(schools) || schools.length > players.length || !Array.isArray(fields) || fields.length > schools.length ||
      !Array.isArray(bolts) || bolts.length > (projectiles?.length ?? 0) ||
      !Array.isArray(flashes) || flashes.length > MAX_CLASS_FLASHES) return false;
  const owners = new Set(players.map(player => player.id));
  const classes = new Map<string, string>();
  for (const state of schools) {
    if (!isObject(state) || typeof state.ownerId !== 'string' || !owners.has(state.ownerId) || classes.has(state.ownerId) ||
        !isClassCode(state.classCode) ||
        !isCounter(state.primaryMs) || state.primaryMs > 700 || !isCounter(state.skillMs) || state.skillMs > 10_000 ||
        typeof state.shielded !== 'boolean') return false;
    classes.set(state.ownerId, state.classCode);
  }
  const shots = new Map(projectiles?.map(shot => [shot.id, shot.ownerId]));
  const seen = new Set<number>();
  for (const bolt of bolts) {
    if (!isObject(bolt) || !isCounter(bolt.id) || seen.has(bolt.id) ||
        classes.get(shots.get(bolt.id) ?? '') !== 'SPELL_CULTIVATOR' || (bolt.kind !== 'bolt' && bolt.kind !== 'blast')) return false;
    seen.add(bolt.id);
  }
  const point = (row: Record<string, unknown>) => isInRange(row.x, 0, HUYEN_CO_RUINS.width) &&
    isInRange(row.y, 0, HUYEN_CO_RUINS.height) && isCounter(row.remainingMs);
  const fieldOwners = new Set<string>();
  for (const field of fields) {
    if (!isObject(field) || typeof field.ownerId !== 'string' || fieldOwners.has(field.ownerId) ||
        classes.get(field.ownerId) !== 'FORMATION_MASTER' || !point(field) || (field.remainingMs as number) > 3000) return false;
    fieldOwners.add(field.ownerId);
  }
  return flashes.every(row => isObject(row) && point(row) && (row.remainingMs as number) <= 280 &&
    (row.kind === 'sigil' || row.kind === 'explosion'));
}

export function validateSnapshot(data: Record<string, unknown>): SnapshotMessage | undefined {
  const { combatMode } = data;
  if (!isCombatMode(combatMode)) return;
  const version = PROTOCOL_VERSION;
  const { map, tick, serverTime, players, dummy, enemies, combatEvents, counterattackEvents, parryEvents, projectiles, projectileEvents, classCombat } = data;
  const pvp = combatMode === 'PVP';
  if (!isCounter(tick) || !isCounter(serverTime) || !Array.isArray(players) || players.length > MAX_PLAYERS || !players.every(isPlayerSnapshot)) return;
  if (map !== undefined && (!isRegionCode(map) || dummy || pvp)) return;
  if (dummy !== undefined && !isDummySnapshot(dummy)) return;
  if (enemies !== undefined && (dummy || !Array.isArray(enemies) || enemies.length > (isRegionCode(map) ? REGIONS[map].enemies.length : REGIONS.JADE_FOREST.enemies.length) ||
    !enemies.every(isEnemy) || new Set(enemies.map(enemy => enemy.id)).size !== enemies.length)) return;
  const isEnemyId = (id: string) => id === dummy?.id || !!enemies?.some(enemy => enemy.id === id);
  if (combatEvents !== undefined && ((!dummy && !enemies) || !Array.isArray(combatEvents) || combatEvents.length > MAX_COMBAT_EVENTS ||
    !combatEvents.every((event) => isCombatHit(event) && event.tick <= tick &&
      !isEnemyId(event.attackerId) && (isEnemyId(event.targetId) || pvp)))) return;
  if (counterattackEvents !== undefined && ((!dummy && !enemies) || !Array.isArray(counterattackEvents) ||
    counterattackEvents.length + (combatEvents?.length ?? 0) > MAX_COMBAT_EVENTS ||
    !counterattackEvents.every((event) => isCombatHit(event) && event.tick <= tick &&
      isEnemyId(event.attackerId) && !isEnemyId(event.targetId)))) return;
  if (parryEvents !== undefined && ((!dummy && !enemies) || !Array.isArray(parryEvents) ||
    parryEvents.length + (combatEvents?.length ?? 0) + (counterattackEvents?.length ?? 0) > MAX_COMBAT_EVENTS ||
    !parryEvents.every((event) => isParrySuccess(event) && event.tick <= tick &&
      (isEnemyId(event.attackerId) || pvp) && !isEnemyId(event.targetId)))) return;
  if (projectiles !== undefined) {
    if (!Array.isArray(projectiles) || projectiles.length > MAX_ACTIVE_PROJECTILES || !projectiles.every(isProjectile)) return;
    const owners = new Set(players.map((player) => player.id));
    if (new Set(projectiles.map((shot) => shot.id)).size !== projectiles.length ||
      !projectiles.every((shot) => owners.has(shot.ownerId))) return;
  }
  if (projectileEvents !== undefined && ((!dummy && !enemies) || !Array.isArray(projectileEvents) ||
    projectileEvents.length + (combatEvents?.length ?? 0) + (counterattackEvents?.length ?? 0) +
      (parryEvents?.length ?? 0) > MAX_COMBAT_EVENTS ||
    !projectileEvents.every((event) => isProjectileHit(event) && event.tick <= tick &&
      !isEnemyId(event.attackerId) && (isEnemyId(event.targetId) || pvp)))) return;
  if (classCombat !== undefined && (!enemies || pvp || !validClassCombat(classCombat, players, projectiles))) return;
  const snapshot: SnapshotMessage = { version, type: 'snapshot', tick, serverTime, players };
  if (combatMode) snapshot.combatMode = combatMode;
  if (isRegionCode(map)) snapshot.map = map;
  if (dummy) snapshot.dummy = dummy;
  if (enemies) snapshot.enemies = enemies;
  if (combatEvents) snapshot.combatEvents = combatEvents;
  if (counterattackEvents) snapshot.counterattackEvents = counterattackEvents;
  if (parryEvents) snapshot.parryEvents = parryEvents;
  if (projectiles) snapshot.projectiles = projectiles;
  if (projectileEvents) snapshot.projectileEvents = projectileEvents;
  if (classCombat) snapshot.classCombat = classCombat;
  return snapshot;
}
