import { MAX_ACTIVE_PROJECTILES, MAX_PLAYERS } from './config.ts';
import {
  MAX_COMBAT_EVENTS, PROTOCOL_VERSION, parseServerObject, readObject, validateSnapshot,
  type ServerMessage, type SnapshotMessage,
} from './protocol.ts';

export const COMPACT_SUBPROTOCOL = 'ggd-pvp-v1-compact-1';

const MODES = ['PVE', 'PVP'] as const;
const MOVEMENT = ['IDLE', 'MOVE'] as const;
const DUMMY_STATES = ['IDLE', 'AIRBORNE', 'STAGGER', 'DEFEATED'] as const;
const REACTIONS = ['STAGGER', 'DEFEATED'] as const;
const ATTACK = ['ATTACK_STARTUP', 'ATTACK_ACTIVE', 'ATTACK_RECOVERY'] as const;
const PARRY = ['PARRY_ACTIVE', 'PARRY_RECOVERY'] as const;

function code<T extends string>(values: readonly T[], value?: T) {
  return value === undefined ? null : values.indexOf(value);
}

function enumAt<T>(values: readonly T[], value: unknown) {
  return typeof value === 'number' && Number.isInteger(value) ? values[value] ?? false : false;
}

function optionalEnumAt<T>(values: readonly T[], value: unknown) {
  return value === null ? undefined : enumAt(values, value);
}

export function packSnapshot(snapshot: SnapshotMessage) {
  const { dummy } = snapshot;
  const vitals = snapshot.players.flatMap((p, index) => p.rpg ? [[index, p.rpg.level, p.rpg.mp, p.rpg.maxMp]] : []);
  const melee = (events: SnapshotMessage['combatEvents']) => events?.map((event) =>
    [event.id, event.tick, event.attackerId, event.targetId, event.x, event.y, event.damage]);
  return {
    v: PROTOCOL_VERSION, t: 's1', k: snapshot.tick, s: snapshot.serverTime, m: code(MODES, snapshot.combatMode),
    ...(snapshot.map ? { w: snapshot.map } : {}),
    p: snapshot.players.map((player) => [
      player.id, player.x, player.y, player.facingAngle, code(MOVEMENT, player.state), player.lastProcessedSeq,
      player.z, player.dashing, player.hp, player.maxHp, code(REACTIONS, player.reaction),
      player.attack ? [code(ATTACK, player.attack.phase), player.attack.air, player.attack.stage] : null,
      code(PARRY, player.parry), player.casting,
    ]),
    ...(vitals.length ? { b: vitals } : {}),
    ...(snapshot.enemies ? { e: snapshot.enemies } : {}),
    ...(snapshot.classCombat ? { a: snapshot.classCombat } : {}),
    d: dummy && [
      dummy.id, dummy.x, dummy.y, dummy.z, dummy.hp, dummy.maxHp, code(DUMMY_STATES, dummy.state), dummy.facingAngle,
      dummy.attack ? [code(ATTACK, dummy.attack.phase), dummy.attack.targetId] : null, dummy.groundSlam,
    ],
    q: snapshot.projectiles?.map((shot) => [shot.id, shot.ownerId, shot.x, shot.y, shot.z, shot.angle, shot.life]),
    h: melee(snapshot.combatEvents),
    c: melee(snapshot.counterattackEvents),
    r: snapshot.parryEvents?.map((event) => [event.id, event.tick, event.attackerId, event.targetId, event.x, event.y]),
    i: snapshot.projectileEvents?.map((event) => [
      event.id, event.tick, event.attackerId, event.targetId, event.x, event.y, event.damage, event.projectileId, event.z,
    ]),
  };
}

function tuple(value: unknown, length: number): value is unknown[] {
  return Array.isArray(value) && value.length === length;
}

function unpackPlayer(row: unknown[]) {
  const [id, x, y, facingAngle, movement, lastProcessedSeq, z, dashing, hp, maxHp, reaction, attack, parry, casting] = row;
  return {
    id, x, y, facingAngle, state: enumAt(MOVEMENT, movement), lastProcessedSeq,
    z: z ?? undefined, dashing: dashing ?? undefined, hp: hp ?? undefined, maxHp: maxHp ?? undefined,
    reaction: optionalEnumAt(REACTIONS, reaction),
    attack: attack === null ? undefined : tuple(attack, 3) ?
      { phase: enumAt(ATTACK, attack[0]), air: attack[1], stage: attack[2] ?? undefined } : false,
    parry: optionalEnumAt(PARRY, parry), casting: casting ?? undefined,
  };
}

function unpackDummy(row: unknown[]) {
  const [id, x, y, z, hp, maxHp, state, facingAngle, attack, groundSlam] = row;
  return {
    id, x, y, z, hp, maxHp, state: enumAt(DUMMY_STATES, state),
    facingAngle: facingAngle ?? undefined, groundSlam: groundSlam ?? undefined,
    attack: attack === null ? undefined : tuple(attack, 2) ?
      { phase: enumAt(ATTACK, attack[0]), targetId: attack[1] ?? undefined } : false,
  };
}

function unpackContact(type: string, [id, tick, attackerId, targetId, x, y]: unknown[]) {
  return { type, id, tick, attackerId, targetId, x, y };
}

function unpackMelee(row: unknown[]) {
  return { ...unpackContact('MELEE_HIT', row), damage: row[6] };
}

function unpackList<T>(value: unknown, limit: number, length: number, unpack: (row: unknown[]) => T) {
  if (value === undefined) return undefined;
  return Array.isArray(value) && value.length <= limit && value.every((row) => tuple(row, length)) ?
    value.map(unpack) : false;
}

function unpackSnapshot(data: Record<string, unknown>): SnapshotMessage | undefined {
  if (data.v !== PROTOCOL_VERSION || !Array.isArray(data.p) ||
    (data.d !== undefined && !tuple(data.d, 10))) return;
  const players = unpackList(data.p, MAX_PLAYERS, 14, unpackPlayer);
  if (!players) return;
  const vitals = unpackList(data.b, MAX_PLAYERS, 4, ([index, level, mp, maxMp]) => ({ index, level, mp, maxMp }));
  if (vitals === false) return;
  const seen = new Set<number>();
  for (const { index } of vitals ?? []) {
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= players.length || seen.has(index)) return;
    seen.add(index);
  }
  const byIndex = new Map((vitals ?? []).map(({ index, ...rpg }) => [index, rpg]));
  return validateSnapshot({
    tick: data.k, serverTime: data.s, combatMode: optionalEnumAt(MODES, data.m),
    players: players.map((player, index) => ({ ...player, rpg: byIndex.get(index) })),
    map: data.w,
    enemies: data.e,
    classCombat: data.a,
    dummy: data.d === undefined ? undefined : unpackDummy(data.d),
    projectiles: unpackList(data.q, MAX_ACTIVE_PROJECTILES, 7, ([id, ownerId, x, y, z, angle, life]) =>
      ({ id, ownerId, x, y, z, angle, life })),
    combatEvents: unpackList(data.h, MAX_COMBAT_EVENTS, 7, unpackMelee),
    counterattackEvents: unpackList(data.c, MAX_COMBAT_EVENTS, 7, unpackMelee),
    parryEvents: unpackList(data.r, MAX_COMBAT_EVENTS, 6, (row) => unpackContact('PARRY_SUCCESS', row)),
    projectileEvents: unpackList(data.i, MAX_COMBAT_EVENTS, 9, (row) => ({
      ...unpackContact('PROJECTILE_HIT', row), damage: row[6], projectileId: row[7], z: row[8],
    })),
  });
}

export function decodeServerFrame(text: string, compact: boolean): ServerMessage | undefined {
  return decodeServerObject(readObject(text), compact);
}

export function decodeServerObject(frame: Record<string, unknown> | undefined, compact: boolean): ServerMessage | undefined {
  if (!frame) return;
  if (frame.t === 's1') return compact ? unpackSnapshot(frame) : undefined;
  if (compact && frame.type === 'snapshot') return;
  return parseServerObject(frame);
}
