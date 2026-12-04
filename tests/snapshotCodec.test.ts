import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_ACTIVE_PROJECTILES, MAX_PLAYERS } from '../src/shared/config.ts';
import { MAX_COMBAT_EVENTS, parseServerMessage, type PlayerSnapshot, type SnapshotMessage } from '../src/shared/protocol.ts';
import { decodeServerFrame, packSnapshot } from '../src/shared/snapshotCodec.ts';

const base: SnapshotMessage = { version: 1, type: 'snapshot', tick: 100, serverTime: 1000, players: [] };
const player: PlayerSnapshot = {
  id: 'người chơi', x: 99.12345678987654, y: 719.999999999998, facingAngle: -Math.PI,
  state: 'MOVE', z: 72.00000000001, lastProcessedSeq: Number.MAX_SAFE_INTEGER, hp: 13, maxHp: 100, dashing: false,
};
const stripUndefined = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

test('compact snapshot round trip preserves exact numbers, combat states, combo stages and event identities', () => {
  const attackPlayers = [false, true].flatMap((air) => ([
    'ATTACK_STARTUP', 'ATTACK_ACTIVE', 'ATTACK_RECOVERY',
  ] as const).map((phase, index) => ({
    ...player, id: `${air}-${phase}`, attack: { phase, air, stage: index + 1 },
  })));
  const players: PlayerSnapshot[] = [
    player, ...attackPlayers, { ...player, id: 'dash', dashing: true },
    { ...player, id: 'stagger', reaction: 'STAGGER' },
    { ...player, id: 'defeat', hp: 0, reaction: 'DEFEATED' },
    { ...player, id: 'parry-active', parry: 'PARRY_ACTIVE' },
    { ...player, id: 'parry-recovery', parry: 'PARRY_RECOVERY' },
    { ...player, id: 'cast', casting: true },
    { id: 'optional', x: 0, y: 0, facingAngle: 0, state: 'IDLE', lastProcessedSeq: -1 },
  ];
  const contact = { id: 1, tick: 99, attackerId: player.id, targetId: 'dummy', x: player.x, y: player.y };
  const snapshot: SnapshotMessage = {
    ...base, combatMode: 'PVP', players,
    dummy: { id: 'dummy', x: 0, y: 720, z: 0, hp: 75, maxHp: 100, state: 'IDLE', facingAngle: Math.PI,
      attack: { phase: 'ATTACK_ACTIVE', targetId: player.id }, groundSlam: 0.35 },
    projectiles: [{ id: 900, ownerId: player.id, x: 1280, y: 720, z: player.z!, angle: Math.PI, life: 1e-17 }],
    combatEvents: [{ ...contact, type: 'MELEE_HIT', damage: 35 }],
    counterattackEvents: [{ ...contact, id: 2, type: 'MELEE_HIT', attackerId: 'dummy', targetId: player.id, damage: 20 }],
    parryEvents: [{ ...contact, id: 3, type: 'PARRY_SUCCESS', attackerId: 'dummy', targetId: player.id }],
    projectileEvents: [{ ...contact, id: 4, type: 'PROJECTILE_HIT', projectileId: 899, damage: 14, z: player.z! }],
  };
  for (const canonical of [base, snapshot, ...(['AIRBORNE', 'STAGGER', 'DEFEATED'] as const).map((state) => ({
    ...snapshot, dummy: { ...snapshot.dummy!, state, hp: state === 'DEFEATED' ? 0 : 20, attack: undefined, groundSlam: undefined },
  }))]) {
    const legacy = JSON.stringify(canonical);
    const packed = JSON.stringify(packSnapshot(canonical));
    assert.deepEqual(stripUndefined(decodeServerFrame(packed, true)), parseServerMessage(legacy));
    assert.equal(decodeServerFrame(packed, false), undefined);
    assert.equal(decodeServerFrame(legacy, true), undefined);
  }
});

test('compact full frame handles entity and event limits and rejects malformed or inconsistent rows', () => {
  const players = Array.from({ length: MAX_PLAYERS }, (_, i) => ({ ...player, id: `player-${i}` }));
  const snapshot: SnapshotMessage = {
    ...base, players,
    dummy: { id: 'dummy', x: 1, y: 2, z: 0, hp: 100, maxHp: 100, state: 'IDLE' },
    projectiles: Array.from({ length: MAX_ACTIVE_PROJECTILES }, (_, id) => ({
      id, ownerId: players[id % players.length].id, x: 12, y: 34, z: 0, angle: 1, life: 0.5,
    })),
    combatEvents: Array.from({ length: MAX_COMBAT_EVENTS }, (_, id) => ({
      id, type: 'MELEE_HIT', tick: base.tick, attackerId: players[0].id, targetId: 'dummy', x: 1, y: 2, damage: 15,
    })),
  };
  const makeFrame = () => packSnapshot(snapshot);
  const decode = (frame: ReturnType<typeof makeFrame>) => decodeServerFrame(JSON.stringify(frame), true);
  assert.deepEqual(stripUndefined(decode(makeFrame())), snapshot);
  const mutations: ((frame: ReturnType<typeof makeFrame>) => void)[] = [
    (frame) => { frame.p[0].pop(); },
    (frame) => { frame.p[0][4] = 'IDLE'; },
    (frame) => { frame.p[0][7] = 2; },
    (frame) => { frame.p[0][10] = 3; },
    (frame) => { frame.p[0][11] = [1, false]; },
    (frame) => { frame.p[0][13] = 1; },
    (frame) => { frame.p[0][8] = 100.5; },
    (frame) => { frame.p[0][3] = Infinity; },
    (frame) => { frame.p.push(frame.p[0]); },
    (frame) => { frame.q![0][1] = 'absent owner'; },
    (frame) => { frame.q![0][0] = frame.q![1][0]; },
    (frame) => { frame.q!.push(frame.q![0]); },
    (frame) => { frame.h!.push(frame.h![0]); },
    (frame) => { frame.h![0][1] = base.tick + 1; },
  ];
  for (const mutate of mutations) {
    const frame = makeFrame();
    mutate(frame);
    assert.equal(decode(frame), undefined, mutate.toString());
  }
  const raw = JSON.stringify(makeFrame());
  assert.equal(decodeServerFrame(raw.replace('99.12345678987654', '1e400'), true), undefined);
  assert.equal(decodeServerFrame(raw.replace('"v":1', '"v":2'), true), undefined);
  assert.equal(decodeServerFrame(raw.slice(1), true), undefined);
});
