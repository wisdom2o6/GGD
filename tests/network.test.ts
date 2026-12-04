import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { PLAYER_RADIUS, WORLD_SIZE } from '../src/shared/config.ts';
import {
  MAX_CLIENT_MESSAGE_BYTES,
  parseClientMessage,
  parseServerMessage,
  PROTOCOL_VERSION,
  PVP_SUBPROTOCOL,
  type ClientMessage,
  type CombatEvent,
  type InputMessage,
  type ServerMessage,
} from '../src/shared/protocol.ts';
import { startGameServer } from '../src/server/GameServer.ts';
import { GameWorld } from '../src/server/GameWorld.ts';
import { COMPACT_SUBPROTOCOL, decodeServerFrame } from '../src/shared/snapshotCodec.ts';

const version = PROTOCOL_VERSION;
const join = { version, type: 'join' } as const;
const aim = { x: 0.5, y: 0.5 };

function movement(seq: number, x: number, y = 0): InputMessage {
  return { version, type: 'input', seq, move: { x, y }, aim };
}

function connect(port: number, protocol?: string | string[]) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}`, protocol);
  const messages: ServerMessage[] = [];
  socket.on('message', (data) => {
    const text = data.toString();
    const message = socket.protocol === COMPACT_SUBPROTOCOL ? decodeServerFrame(text, true) : parseServerMessage(text);
    assert.ok(message);
    messages.push(message);
  });

  return {
    socket,
    messages,
    opened: once(socket, 'open'),
    send(message: ClientMessage) { socket.send(JSON.stringify(message)); },
    async wait<Type extends ServerMessage['type']>(
      type: Type,
      predicate: (message: Extract<ServerMessage, { type: Type }>) => boolean = () => true,
    ) {
      const deadline = performance.now() + 4000;
      while (performance.now() < deadline) {
        const found = messages.find((message): message is Extract<ServerMessage, { type: Type }> =>
          message.type === type && predicate(message as Extract<ServerMessage, { type: Type }>));
        if (found) return found;
        await delay(10);
      }
      assert.fail(`No matching ${type} message received`);
    },
  };
}

for (const compact of [false, true]) {
  test(`three PvP sockets agree on melee, parry and projectiles with session-scoped replay protection (${compact ? 'mixed' : 'legacy'})`,
    { timeout: 12000 }, async (t) => {
    const server = await startGameServer({ port: 0, log: () => {}, combatMode: 'PVP' });
    t.after(() => server.close());
    const legacy = connect(server.port);
    await legacy.opened;
    legacy.send(join);
    await legacy.wait('error', (message) => message.code === 'PVP_CLIENT_REQUIRED');

    const capable = compact ? [PVP_SUBPROTOCOL, COMPACT_SUBPROTOCOL] : PVP_SUBPROTOCOL;
    const a = connect(server.port, capable);
    const b = connect(server.port, PVP_SUBPROTOCOL);
    const c = connect(server.port, capable);
    const clients = [a, b, c];
    const ids: string[] = [];
    for (const client of clients) {
      await client.opened;
      client.send(join);
      const welcome = await client.wait('welcome');
      assert.equal(welcome.combatMode, 'PVP');
      ids.push(welcome.playerId);
    }
    const [idA, idB, idC] = ids;
    assert.equal(a.socket.protocol, compact ? COMPACT_SUBPROTOCOL : PVP_SUBPROTOCOL);
    assert.equal(b.socket.protocol, PVP_SUBPROTOCOL);
    const action = (seq: number, id: number, type: 'ATTACK' | 'PARRY' | 'SKILL_2', right = true): ClientMessage => ({
      ...movement(seq, 0), aim: { x: right ? 1 : 0, y: 0.35 }, action: { id, type },
    });
    const hp = (frame: { players: { id: string; hp?: number }[] }, id: string) => frame.players.find((p) => p.id === id)?.hp;
    await c.wait('snapshot', (frame) => frame.players.length === 3 && frame.combatMode === 'PVP');

    a.socket.send(JSON.stringify({ ...action(0, 0, 'ATTACK'), playerId: idB, combatMode: 'PVE' }));
    await a.wait('error', (message) => message.code === 'INVALID_MESSAGE');
    a.socket.send(JSON.stringify({ ...action(0, 0, 'ATTACK'), action: { id: 0, type: 'ATTACK', damage: 99, stage: 3 } }));
    await a.wait('error', (message) => message.code === 'INVALID_MESSAGE' &&
      a.messages.filter((entry) => entry.type === 'error').length >= 2);
    a.send(action(0, 0, 'ATTACK'));
    a.send(action(1, 0, 'ATTACK'));
    const hit = await a.wait('snapshot', (frame) => frame.combatEvents?.some((event) => event.targetId === idB) === true);
    for (const client of clients) {
      const result = await client.wait('snapshot', (frame) => frame.tick === hit.tick);
      assert.deepEqual(result.combatEvents, hit.combatEvents);
      assert.deepEqual(JSON.parse(JSON.stringify(result)), JSON.parse(JSON.stringify(hit)));
      assert.deepEqual([hp(result, idA), hp(result, idB), hp(result, idC)], [100, 85, 100]);
    }
    assert.equal(hit.combatEvents?.length, 1);

    await delay(500);
    // Move A into reach again after knockback pushed B away.
    a.send(movement(2, 1));
    await a.wait('snapshot', (frame) => {
      const first = frame.players.find((p) => p.id === idA);
      const second = frame.players.find((p) => p.id === idB);
      return !!first && !!second && second.x - first.x < 92;
    });
    a.send({ ...movement(3, 0), aim: { x: 1, y: 0.35 } });
    b.send(action(0, 0, 'ATTACK', false));
    a.send(action(4, 1, 'PARRY'));
    const parry = await c.wait('snapshot', (frame) => frame.parryEvents?.some((event) => event.targetId === idA) === true);
    for (const client of clients) {
      const result = await client.wait('snapshot', (frame) => frame.tick === parry.tick);
      assert.deepEqual(result.parryEvents, parry.parryEvents);
      assert.equal(result.parryEvents?.[0].attackerId, idB);
      assert.equal(hp(result, idA), 100);
      assert.equal(result.players.find((p) => p.id === idB)?.reaction, 'STAGGER');
    }

    a.send(action(5, 2, 'SKILL_2'));
    const impact = await b.wait('snapshot', (frame) => frame.projectileEvents?.some((event) => event.targetId === idB) === true);
    for (const client of clients) {
      const result = await client.wait('snapshot', (frame) => frame.tick === impact.tick);
      assert.deepEqual(result.projectileEvents, impact.projectileEvents);
      assert.equal(hp(result, idB), 85 - impact.projectileEvents!
        .filter((event) => event.targetId === idB).reduce((sum, event) => sum + event.damage, 0));
      assert.equal(hp(result, idA), 100);
    }

    const fourth = connect(server.port, capable);
    await fourth.opened;
    fourth.send(join);
    await fourth.wait('welcome');
    const initial = await fourth.wait('snapshot');
    assert.ok(hp(initial, idB)! < 85);
    for (const frame of [initial, ...fourth.messages.filter((message) => message.type === 'snapshot')]) {
      for (const event of [...(frame.combatEvents ?? []), ...(frame.parryEvents ?? []), ...(frame.projectileEvents ?? [])]) {
        assert.ok(event.id > impact.projectileEvents![0].id);
      }
    }
    b.socket.close();
    await a.wait('snapshot', (frame) => !frame.players.some((p) => p.id === idB));
    const replacement = connect(server.port, capable);
    await replacement.opened;
    replacement.send(join);
    const welcome = await replacement.wait('welcome');
    assert.equal(replacement.socket.protocol, compact ? COMPACT_SUBPROTOCOL : PVP_SUBPROTOCOL);
    assert.notEqual(welcome.playerId, idB);
    const rejoined = await replacement.wait('snapshot');
    assert.equal(hp(rejoined, welcome.playerId), 100);
    assert.equal(rejoined.combatEvents, undefined);
    assert.equal(rejoined.parryEvents, undefined);
    replacement.send(action(0, 0, 'PARRY'));
    await a.wait('snapshot', (frame) => frame.players.some((p) => p.id === welcome.playerId && p.parry === 'PARRY_ACTIVE'));
  });
}

test('PvE supports compact clients and legacy fallback for an unknown compact capability', async (t) => {
  const server = await startGameServer({ port: 0, log: () => {} });
  t.after(() => server.close());
  const compact = connect(server.port, [PVP_SUBPROTOCOL, COMPACT_SUBPROTOCOL]);
  const fallback = connect(server.port, [PVP_SUBPROTOCOL, 'ggd-pvp-v1-compact-unknown']);
  const original = connect(server.port);
  for (const client of [compact, fallback, original]) {
    await client.opened;
    client.send(join);
    assert.equal((await client.wait('welcome')).combatMode, 'PVE');
  }
  assert.equal(compact.socket.protocol, COMPACT_SUBPROTOCOL);
  assert.equal(fallback.socket.protocol, PVP_SUBPROTOCOL);
  assert.equal(original.socket.protocol, '');
  const current = await compact.wait('snapshot', (frame) => frame.players.length === 3);
  const legacy = await original.wait('snapshot', (frame) => frame.tick === current.tick);
  assert.deepEqual(JSON.parse(JSON.stringify(current)), legacy);
});

test('mixed-format broadcast filters events separately for sessions joining between events', async (t) => {
  let pending: CombatEvent[] = [];
  t.mock.method(GameWorld.prototype, 'drainCombatEvents', () => pending.splice(0));
  const server = await startGameServer({ port: 0, snapshotRate: 1, log: () => {} });
  t.after(() => server.close());
  const legacy = connect(server.port);
  await legacy.opened;
  legacy.send(join);
  const { playerId } = await legacy.wait('welcome');
  const firstFrame = await legacy.wait('snapshot');
  const contact = {
    type: 'MELEE_HIT', x: 10, y: 20, attackerId: playerId, targetId: firstFrame.dummy!.id, damage: 15,
  } as const;
  pending.push({ ...contact, id: 1, tick: firstFrame.tick });
  const compact = connect(server.port, [PVP_SUBPROTOCOL, COMPACT_SUBPROTOCOL]);
  await compact.opened;
  compact.send(join);
  await compact.wait('welcome');
  const joined = server.readResources().tick;
  while (server.readResources().tick === joined) await delay(5);
  pending.push({ ...contact, id: 2, tick: server.readResources().tick });
  const full = await legacy.wait('snapshot', (frame) => frame.tick > firstFrame.tick);
  const filtered = await compact.wait('snapshot', (frame) => frame.tick === full.tick);
  assert.deepEqual(full.combatEvents?.map((event) => event.id), [1, 2]);
  assert.deepEqual(filtered.combatEvents?.map((event) => event.id), [2]);
});

test('two clients share authoritative movement, snapshots and despawning', { timeout: 10000 }, async (t) => {
  const server = await startGameServer({ port: 0, log: () => {} });
  t.after(() => server.close());
  const first = connect(server.port);
  const second = connect(server.port);
  await Promise.all([first.opened, second.opened]);
  first.send(join);
  second.send(join);
  const [welcome, other] = await Promise.all([first.wait('welcome'), second.wait('welcome')]);
  const id = welcome.playerId;
  assert.notEqual(id, other.playerId);
  assert.deepEqual(welcome.world, WORLD_SIZE);
  assert.equal(welcome.tickRate, 60);
  assert.equal(welcome.snapshotRate, 20);

  const initial = await first.wait('snapshot', (snapshot) => snapshot.players.length === 2);
  const start = initial.players.find((player) => player.id === id)!;
  const otherStart = initial.players.find((player) => player.id === other.playerId)!;
  let seq = 0;
  first.send(movement(seq++, -1));
  const repeat = setInterval(() => first.send(movement(seq++, -1)), 35);
  try {
    const moved = await second.wait('snapshot', (snapshot) =>
      snapshot.tick > initial.tick &&
      snapshot.players.some((player) => player.id === id && player.x < start.x - 25 && player.lastProcessedSeq >= 0));
    assert.deepEqual(await first.wait('snapshot', (snapshot) => snapshot.tick === moved.tick), moved);
    assert.deepEqual(moved.players.find((player) => player.id === other.playerId), otherStart);
    const edge = await second.wait('snapshot', (snapshot) =>
      snapshot.players.some((player) => player.id === id && player.x === PLAYER_RADIUS));
    assert.equal(edge.players.find((player) => player.id === id)?.y, start.y);
  } finally {
    clearInterval(repeat);
  }

  first.send(movement(seq, 0, -1));
  const up = await second.wait('snapshot', (snapshot) =>
    snapshot.players.some((player) => player.id === id && player.lastProcessedSeq === seq && player.y < start.y - 30));
  first.send(movement(seq - 1, 0, 1));
  const idle = await second.wait('snapshot', (snapshot) => snapshot.tick > up.tick &&
    snapshot.players.some((player) => player.id === id && player.state === 'IDLE' && player.lastProcessedSeq === seq));
  assert.ok(idle.players.find((player) => player.id === id)!.y < up.players.find((player) => player.id === id)!.y);

  const disconnected = once(first.socket, 'close');
  first.socket.close();
  await disconnected;
  const remaining = await second.wait('snapshot', (snapshot) =>
    snapshot.tick > idle.tick && snapshot.players.length === 1);
  assert.equal(remaining.players[0].id, other.playerId);

  const shutdown = once(second.socket, 'close');
  await server.close();
  assert.equal((await shutdown)[0], 1001);
});

test('server rejects invalid messages, oversized frames and excessive traffic while staying online', { timeout: 10000 }, async (t) => {
  const server = await startGameServer({ port: 0, log: () => {} });
  t.after(() => server.close());
  const client = connect(server.port);
  await client.opened;
  client.send(movement(0, 1));
  await client.wait('error', (message) => message.code === 'JOIN_REQUIRED');
  client.socket.send('{');
  client.socket.send(JSON.stringify({ version: 999, type: 'join' }));
  client.socket.send(JSON.stringify({ version, type: 'attack' }));
  client.socket.send(Buffer.from(JSON.stringify(join)));
  await client.wait('error', (message) => message.code === 'UNSUPPORTED_MESSAGE');
  await client.wait('error', (message) => message.code === 'UNSUPPORTED_VERSION');

  client.send(join);
  const welcome = await client.wait('welcome');
  client.send(join);
  await client.wait('error', (message) => message.code === 'ALREADY_JOINED');
  const initial = await client.wait('snapshot');
  client.socket.send(JSON.stringify({ ...movement(1, 1), x: 1270, hp: 999 }));
  client.send(movement(2, 2));
  client.send({ version, type: 'ping', nonce: 23 });
  assert.equal((await client.wait('pong')).nonce, 23);
  const priorTick = client.messages.reduce((tick, message) =>
    message.type === 'snapshot' ? Math.max(tick, message.tick) : tick, initial.tick);
  const latest = await client.wait('snapshot', (snapshot) => snapshot.tick > priorTick);
  assert.deepEqual(latest.players, initial.players);
  assert.equal(latest.players[0].id, welcome.playerId);
  assert.equal(client.messages.filter((message) => message.type === 'error' && message.code === 'INVALID_MESSAGE').length, 4);

  const oversized = connect(server.port);
  await oversized.opened;
  const oversizedClosed = once(oversized.socket, 'close');
  oversized.socket.send('x'.repeat(MAX_CLIENT_MESSAGE_BYTES + 1));
  assert.equal((await oversizedClosed)[0], 1009);

  const flood = connect(server.port);
  await flood.opened;
  const floodClosed = once(flood.socket, 'close');
  for (let i = 0; i < 180; i++) flood.send({ version, type: 'ping', nonce: i });
  assert.equal((await flood.wait('error', (message) => message.code === 'RATE_LIMITED')).code, 'RATE_LIMITED');
  assert.equal((await floodClosed)[0], 1008);

  client.send({ version, type: 'ping', nonce: 24 });
  await client.wait('pong', (message) => message.nonce === 24);
});

test('input schema rejects invalid values and extra fields', () => {
  for (const message of [
    null, [], { ...join, playerId: 'chosen' }, { ...join, combatMode: 'PVP' },
    movement(-1, 1), movement(0.5, 1), movement(Number.MAX_SAFE_INTEGER + 1, 1),
    movement(0, NaN), { ...movement(0, 1), aim: { x: -0.01, y: 1 } },
    { ...movement(0, 1), move: { x: '1', y: 0 } },
    { ...movement(0, 1), move: { x: 1, y: 0, z: 1 } },
    { version, type: 'ping', nonce: -1 },
    ...Object.entries({ playerId: 'other', damage: 100, combatMode: 'PVP', ownerId: 'other', stage: 3 })
      .map(([key, value]) => ({ ...movement(1, 0), [key]: value })),
    ...[
      null, [], { id: 0, type: 'SKILL_1' }, { id: 0, type: 'DASH', speed: 999 },
      { id: 0, type: 'JUMP', height: 99 }, { id: -1, type: 'JUMP' },
      { id: 0.5, type: 'DASH' }, { id: '0', type: 'DASH' }, { type: 'JUMP' },
    ].map((action) => ({ ...movement(0, 0), action })),
  ]) {
    assert.ok('error' in parseClientMessage(JSON.stringify(message)));
  }
  assert.ok('error' in parseClientMessage(JSON.stringify(movement(0, 1)).replace('"x":1', '"x":1e999')));
  const valid = movement(0, 1, -1);
  assert.deepEqual(parseClientMessage(JSON.stringify(valid)), { message: valid });
  const jump = { ...movement(1, 0), action: { id: 0, type: 'JUMP' } };
  assert.deepEqual(parseClientMessage(JSON.stringify(jump)), { message: jump });
});

test('two clients see authoritative jump, landing and dash, then despawn during dash', { timeout: 10000 }, async (t) => {
  const server = await startGameServer({ port: 0, log: () => {} });
  t.after(() => server.close());
  const first = connect(server.port);
  const second = connect(server.port);
  await Promise.all([first.opened, second.opened]);
  first.send(join);
  second.send(join);
  const [a, b] = await Promise.all([first.wait('welcome'), second.wait('welcome')]);
  assert.equal(a.movementAbilities, true);
  assert.equal(b.movementAbilities, true);
  await second.wait('snapshot', (message) => message.players.length === 2);

  first.socket.send(JSON.stringify({ ...movement(0, 0), action: { id: 0, type: 'DASH', speed: 9000 } }));
  await first.wait('error', (message) => message.code === 'INVALID_MESSAGE');
  first.send({ version, type: 'input', seq: 0, move: { x: 0, y: 0 }, aim, action: { id: 0, type: 'JUMP' } });
  first.send(movement(1, 0));
  const jumping = await second.wait('snapshot', (message) => message.players.some((player) =>
    player.id === a.playerId && (player.z ?? 0) > 20 && player.lastProcessedSeq === 1));
  assert.deepEqual(await first.wait('snapshot', (message) => message.tick === jumping.tick), jumping);
  const landed = await second.wait('snapshot', (message) => message.tick > jumping.tick &&
    message.players.some((player) => player.id === a.playerId && player.z === 0));
  assert.deepEqual(await first.wait('snapshot', (message) => message.tick === landed.tick), landed);

  second.send({ version, type: 'input', seq: 0, move: { x: 1, y: 0 }, aim, action: { id: 0, type: 'DASH' } });
  const active = await first.wait('snapshot', (message) =>
    message.players.some((player) => player.id === b.playerId && player.dashing));
  assert.deepEqual(await second.wait('snapshot', (message) => message.tick === active.tick), active);
  const closed = once(second.socket, 'close');
  second.socket.close();
  await closed;
  const after = await first.wait('snapshot', (message) => message.tick > active.tick && message.players.length === 1);
  assert.equal(after.players[0].id, a.playerId);
});

test('legacy welcome and snapshots still parse without ability fields', () => {
  const player = { id: 'legacy', state: 'IDLE', x: 22, y: 22, facingAngle: 0, lastProcessedSeq: -1 };
  const snapshot = { version, type: 'snapshot', tick: 1, serverTime: 1, players: [player] };
  assert.deepEqual(parseServerMessage(JSON.stringify(snapshot)), snapshot);
  const welcome = parseServerMessage(JSON.stringify({
    version, type: 'welcome', playerId: player.id, world: WORLD_SIZE, tickRate: 60, snapshotRate: 20,
  }));
  assert.equal(welcome?.type, 'welcome');
  assert.equal(welcome.movementAbilities, undefined);
  assert.equal(parseServerMessage(JSON.stringify({ ...snapshot, players: [{ ...player, z: -1 }] })), undefined);
  assert.equal(parseServerMessage(JSON.stringify({ ...snapshot, players: [{ ...player, dashing: 'true' }] })), undefined);
});

test('combo snapshot stages are optional for old servers and validate against the authoritative lists', () => {
  const player = { id: 'a', state: 'MOVE', x: 22, y: 22, facingAngle: 0, lastProcessedSeq: 1 };
  const message = { version, type: 'snapshot', tick: 1, serverTime: 1 };
  const check = (attack: unknown) => parseServerMessage(JSON.stringify({ ...message, players: [{ ...player, attack }] }));
  const legacy = { phase: 'ATTACK_ACTIVE', air: true };
  assert.ok(check(legacy));
  assert.ok(check({ ...legacy, stage: 3 }));
  assert.ok(check({ ...legacy, air: false, stage: 2 }));
  for (const stage of [0, 4, -1, 1.5, '3', null]) assert.equal(check({ ...legacy, stage }), undefined);
});

test('snapshot validation rejects malformed health and off-timeline combat events', () => {
  const dummy = { id: 'd', x: 832, y: 360, z: 0, hp: 85, maxHp: 100, state: 'IDLE' };
  const hit = { id: 0, tick: 5, type: 'MELEE_HIT', attackerId: 'a', targetId: 'd', damage: 15, x: 832, y: 360 };
  const valid = { version, type: 'snapshot', tick: 6, serverTime: 1, players: [], dummy, combatEvents: [hit] };
  assert.deepEqual(parseServerMessage(JSON.stringify(valid)), valid);
  for (const malformed of [
    { ...valid, dummy: { ...dummy, hp: -1 } },
    { ...valid, dummy: { ...dummy, state: 'DEFEATED' } },
    { ...valid, dummy: { ...dummy, groundSlam: 0.36 } },
    { ...valid, dummy: { ...dummy, groundSlam: 0.1, hp: 0, state: 'DEFEATED' } },
    { ...valid, combatEvents: [{ ...hit, targetId: 'player' }] },
    { ...valid, combatEvents: [{ ...hit, tick: 7 }] },
    { ...valid, combatEvents: [{ ...hit, damage: 0 }] },
    { ...valid, counterattackEvents: [{ ...hit, attackerId: 'a', targetId: 'b' }] },
    { ...valid, dummy: { ...dummy, attack: { phase: 'ATTACK_STARTUP' } } },
  ]) {
    assert.equal(parseServerMessage(JSON.stringify(malformed)), undefined);
  }
  const counter = { ...hit, id: 1, attackerId: 'd', targetId: 'a', damage: 20 };
  const extended = {
    ...valid, dummy: { ...dummy, facingAngle: 0, attack: { phase: 'ATTACK_ACTIVE', targetId: 'a' } },
    counterattackEvents: [counter],
  };
  assert.deepEqual(parseServerMessage(JSON.stringify(extended)), extended);
});

test('clients share melee feedback and HP, and joining or reconnecting receives current state only', { timeout: 15000 }, async (t) => {
  const server = await startGameServer({ port: 0, log: () => {} });
  t.after(() => server.close());
  const first = connect(server.port);
  const second = connect(server.port);
  await Promise.all([first.opened, second.opened]);
  first.send(join);
  second.send(join);
  const [a, b] = await Promise.all([first.wait('welcome'), second.wait('welcome')]);
  assert.equal(a.meleeCombat, true);
  const initial = await second.wait('snapshot', (frame) => frame.players.length === 2);
  assert.equal(initial.dummy?.hp, 100);
  assert.deepEqual(await first.wait('snapshot', (frame) => frame.tick === initial.tick), initial);

  const dummy = initial.dummy!;
  const aim = { x: dummy.x / WORLD_SIZE.width, y: dummy.y / WORLD_SIZE.height };
  async function approach(client: typeof first, id: string) {
    const start = initial.players.find((player) => player.id === id)!;
    const dx = dummy.x - 55 - start.x;
    const dy = dummy.y - start.y;
    const length = Math.hypot(dx, dy);
    let seq = 0;
    const advance = () => client.send({ version, type: 'input', seq: seq++, move: { x: dx / length, y: dy / length }, aim });
    advance();
    const timer = setInterval(advance, 33);
    try {
      await second.wait('snapshot', (frame) => frame.players.some((player) =>
        player.id === id && player.x >= dummy.x - 85 && Math.abs(player.y - dummy.y) < 40));
    } finally {
      clearInterval(timer);
    }
    client.send({ version, type: 'input', seq, move: { x: 0, y: 0 }, aim });
    await second.wait('snapshot', (frame) => frame.players.some((player) => player.id === id && player.lastProcessedSeq === seq));
    return seq + 1;
  }
  const [aSeq, bSeq] = await Promise.all([approach(first, a.playerId), approach(second, b.playerId)]);
  first.socket.send(JSON.stringify({
    version, type: 'input', seq: aSeq, move: { x: 0, y: 0 }, aim, action: { id: 0, type: 'ATTACK', damage: 999 },
  }));
  await first.wait('error', (message) => message.code === 'INVALID_MESSAGE');
  first.send({ version, type: 'input', seq: aSeq, move: { x: 0, y: 0 }, aim, action: { id: 0, type: 'ATTACK' } });
  const hitA = await second.wait('snapshot', (frame) => frame.combatEvents?.some((hit) => hit.attackerId === a.playerId) === true);
  assert.equal(hitA.dummy?.hp, 85);
  assert.equal(hitA.combatEvents?.[0].damage, 15);
  assert.equal(hitA.combatEvents[0].targetId, dummy.id);
  assert.deepEqual(await first.wait('snapshot', (frame) => frame.tick === hitA.tick), hitA);
  second.send({ version, type: 'input', seq: bSeq, move: { x: 0, y: 0 }, aim, action: { id: 0, type: 'ATTACK' } });
  const hitB = await first.wait('snapshot', (frame) => frame.combatEvents?.some((hit) => hit.attackerId === b.playerId) === true);
  assert.deepEqual(await second.wait('snapshot', (frame) => frame.tick === hitB.tick), hitB);
  assert.equal(hitB.dummy?.hp, 70);
  assert.ok(hitB.players.every((player) => player.hp === 100));

  const late = connect(server.port);
  await late.opened;
  late.send(join);
  const current = await late.wait('snapshot');
  assert.equal(current.dummy?.id, dummy.id);
  assert.equal(current.dummy?.hp, 70);
  assert.equal(current.combatEvents?.length ?? 0, 0);

  const closed = once(second.socket, 'close');
  second.socket.close();
  await closed;
  const remaining = await first.wait('snapshot', (frame) => frame.tick > current.tick &&
    !frame.players.some((player) => player.id === b.playerId));
  assert.equal(remaining.dummy?.hp, 70);
  const reconnected = connect(server.port);
  await reconnected.opened;
  reconnected.send(join);
  assert.notEqual((await reconnected.wait('welcome')).playerId, b.playerId);
  const rejoined = await reconnected.wait('snapshot');
  assert.equal(rejoined.dummy?.hp, 70);
  assert.equal(rejoined.combatEvents?.length ?? 0, 0);
  assert.equal(first.messages.filter((message) => message.type === 'snapshot').flatMap((s) => s.combatEvents ?? []).length, 2);
});

test('two clients see the same dummy target, player HP and counterattack event; reconnect does not replay it', { timeout: 15000 }, async (t) => {
  const server = await startGameServer({ port: 0, log: () => {} });
  t.after(() => server.close());
  const first = connect(server.port);
  const second = connect(server.port);
  await Promise.all([first.opened, second.opened]);
  first.send(join);
  second.send(join);
  const a = await first.wait('welcome');
  await second.wait('welcome');
  const initial = await second.wait('snapshot', (frame) => frame.players.length === 2);
  const dummy = initial.dummy!;
  const { x, y } = initial.players.find((player) => player.id === a.playerId)!;
  const dx = dummy.x - 66 - x;
  const dy = dummy.y - y;
  const distance = Math.hypot(dx, dy);
  let seq = 0;
  const repeat = setInterval(() => first.send(movement(seq++, dx / distance, dy / distance)), 33);
  try {
    await second.wait('snapshot', (frame) => frame.players.some((p) => p.id === a.playerId && p.x >= dummy.x - 91));
  } finally {
    clearInterval(repeat);
  }
  first.send(movement(seq, 0));
  const startup = await second.wait('snapshot', (frame) => frame.dummy?.attack?.phase === 'ATTACK_STARTUP');
  assert.equal(startup.dummy?.attack?.targetId, a.playerId);
  assert.deepEqual(await first.wait('snapshot', (frame) => frame.tick === startup.tick), startup);

  const hurt = await second.wait('snapshot', (frame) => frame.counterattackEvents?.length === 1);
  assert.deepEqual(await first.wait('snapshot', (frame) => frame.tick === hurt.tick), hurt);
  assert.equal(hurt.combatEvents, undefined);
  assert.equal(hurt.counterattackEvents![0].attackerId, dummy.id);
  assert.equal(hurt.counterattackEvents![0].targetId, a.playerId);
  assert.equal(hurt.counterattackEvents![0].damage, 20);
  assert.equal(hurt.players.find((p) => p.id === a.playerId)?.hp, 80);

  const late = connect(server.port);
  await late.opened;
  late.send(join);
  const joined = await late.wait('snapshot');
  assert.equal(joined.players.find((p) => p.id === a.playerId)?.hp, 80);
  assert.equal(joined.counterattackEvents, undefined);
  const closed = once(first.socket, 'close');
  first.socket.close();
  await closed;
  const remaining = await second.wait('snapshot', (frame) => frame.tick > joined.tick &&
    !frame.players.some((p) => p.id === a.playerId));
  assert.equal(remaining.dummy?.attack?.targetId, undefined);
  const replacement = connect(server.port);
  await replacement.opened;
  replacement.send(join);
  const newId = (await replacement.wait('welcome')).playerId;
  assert.notEqual(newId, a.playerId);
  const current = await replacement.wait('snapshot');
  assert.equal(current.players.find((p) => p.id === newId)?.hp, 100);
  assert.equal(current.counterattackEvents, undefined);
});

test('live clients share different combo stages on the same tick; late join and reconnect see current state', { timeout: 15000 }, async (t) => {
  const server = await startGameServer({ port: 0, log: () => {} });
  t.after(() => server.close());
  const first = connect(server.port);
  const second = connect(server.port);
  await Promise.all([first.opened, second.opened]);
  first.send(join);
  second.send(join);
  const a = (await first.wait('welcome')).playerId;
  const b = (await second.wait('welcome')).playerId;
  const attack = (seq: number): ClientMessage => ({
    version, type: 'input', seq, move: { x: 0, y: 0 }, aim, action: { id: seq, type: 'ATTACK' },
  });
  await second.wait('snapshot', (frame) => frame.players.length === 2);
  first.send(attack(0));
  const startup = await second.wait('snapshot', (frame) => frame.players.some((p) => p.id === a && p.attack?.stage === 1));
  const idle = await first.wait('snapshot', (frame) => frame.tick > startup.tick &&
    frame.players.some((p) => p.id === a && p.attack === undefined));
  first.send(attack(1));
  second.send(attack(0));
  const combined = await second.wait('snapshot', (frame) => frame.tick > idle.tick &&
    frame.players.some((p) => p.id === a && p.attack?.stage === 2) &&
    frame.players.some((p) => p.id === b && p.attack?.stage === 1));
  assert.deepEqual(await first.wait('snapshot', (frame) => frame.tick === combined.tick), combined);
  assert.equal(combined.dummy?.hp, 100);
  assert.ok(combined.players.every((p) => p.hp === 100));

  const late = connect(server.port);
  await late.opened;
  late.send(join);
  const joined = await late.wait('snapshot', (frame) => frame.players.length === 3);
  assert.equal(joined.players.find((p) => p.id === a)?.attack?.stage, 2);
  assert.equal(joined.combatEvents, undefined);
  assert.equal(joined.counterattackEvents, undefined);

  const closed = once(first.socket, 'close');
  first.socket.close();
  await closed;
  await second.wait('snapshot', (frame) => frame.tick > joined.tick && !frame.players.some((p) => p.id === a));
  const replacement = connect(server.port);
  await replacement.opened;
  replacement.send(join);
  const id = (await replacement.wait('welcome')).playerId;
  assert.notEqual(id, a);
  const initial = await replacement.wait('snapshot', (frame) => frame.players.some((p) => p.id === id));
  assert.equal(initial.players.find((p) => p.id === id)?.attack, undefined);
  assert.equal(initial.combatEvents, undefined);
  replacement.send(attack(0));
  await second.wait('snapshot', (frame) => frame.players.some((p) => p.id === id && p.attack?.stage === 1));
});

test('live clients share a successful parry and unchanged HP without replaying the result on join or reconnect', { timeout: 15000 }, async (t) => {
  const server = await startGameServer({ port: 0, log: () => {} });
  t.after(() => server.close());
  const first = connect(server.port);
  const second = connect(server.port);
  await Promise.all([first.opened, second.opened]);
  first.send(join);
  second.send(join);
  const a = await first.wait('welcome');
  await second.wait('welcome');
  assert.equal(a.meleeParry, true);
  const initial = await second.wait('snapshot', (frame) => frame.players.length === 2);
  const dummy = initial.dummy!;
  const { x, y } = initial.players.find((player) => player.id === a.playerId)!;
  const dx = dummy.x - 66 - x;
  const dy = dummy.y - y;
  const distance = Math.hypot(dx, dy);
  let seq = 0;
  const repeat = setInterval(() => first.send(movement(seq++, dx / distance, dy / distance)), 33);
  try {
    await second.wait('snapshot', (frame) => frame.players.some((p) => p.id === a.playerId && p.x >= dummy.x - 91));
  } finally {
    clearInterval(repeat);
  }
  first.send(movement(seq++, 0));
  const startup = await second.wait('snapshot', (frame) => frame.dummy?.attack?.phase === 'ATTACK_STARTUP');
  assert.equal(startup.dummy?.attack?.targetId, a.playerId);
  await second.wait('snapshot', (frame) => frame.tick >= startup.tick + 20 && frame.dummy?.attack?.phase === 'ATTACK_STARTUP');
  function parry(seq: number, id: number): ClientMessage {
    return { version, type: 'input', seq, move: { x: 0, y: 0 }, aim, action: { id, type: 'PARRY' } };
  }
  first.send(parry(seq++, 0));
  const result = await second.wait('snapshot', (frame) => frame.parryEvents?.length === 1);
  assert.deepEqual(await first.wait('snapshot', (frame) => frame.tick === result.tick), result);
  assert.equal(result.parryEvents?.[0].type, 'PARRY_SUCCESS');
  assert.equal(result.parryEvents?.[0].targetId, a.playerId);
  assert.equal(result.parryEvents?.[0].attackerId, dummy.id);
  assert.equal(result.counterattackEvents, undefined);
  assert.equal(result.dummy?.state, 'STAGGER');
  assert.ok(result.players.every((p) => p.hp === 100));
  first.send(parry(seq++, 1));
  await second.wait('snapshot', (frame) => frame.tick > result.tick &&
    frame.players.some((p) => p.id === a.playerId && p.parry === 'PARRY_ACTIVE'));

  const late = connect(server.port);
  await late.opened;
  late.send(join);
  const joined = await late.wait('snapshot', (frame) => frame.players.length === 3);
  assert.equal(joined.parryEvents, undefined);
  const closed = once(first.socket, 'close');
  first.socket.close();
  await closed;
  await second.wait('snapshot', (frame) => frame.tick > joined.tick && !frame.players.some((p) => p.id === a.playerId));

  const replacement = connect(server.port);
  await replacement.opened;
  replacement.send(join);
  const id = (await replacement.wait('welcome')).playerId;
  assert.notEqual(id, a.playerId);
  const initialState = await replacement.wait('snapshot');
  assert.equal(initialState.parryEvents, undefined);
  assert.equal(initialState.players.find((p) => p.id === id)?.parry, undefined);
  replacement.send(parry(0, 0));
  await second.wait('snapshot', (frame) => frame.players.some((p) => p.id === id && p.parry === 'PARRY_ACTIVE'));
});

test('two live clients see owned volleys, the same impacts and HP, with late join and disconnect cleanup', { timeout: 12000 }, async (t) => {
  const server = await startGameServer({ port: 0, log: () => {} });
  t.after(() => server.close());
  const first = connect(server.port);
  const second = connect(server.port);
  await Promise.all([first.opened, second.opened]);
  first.send(join);
  second.send(join);
  const [a, b] = await Promise.all([first.wait('welcome'), second.wait('welcome')]);
  assert.equal(a.projectileCombat, true);
  const ready = await second.wait('snapshot', (frame) => frame.players.length === 2);
  const dummy = ready.dummy!;
  const cast: ClientMessage = {
    version, type: 'input', seq: 0, move: { x: 0, y: 0 },
    aim: { x: dummy.x / WORLD_SIZE.width, y: dummy.y / WORLD_SIZE.height },
    action: { id: 0, type: 'SKILL_2' },
  };
  first.send(cast);
  second.send(cast);
  const flying = await second.wait('snapshot', (frame) => frame.projectiles?.length === 6);
  const ids = flying.projectiles!.map((shot) => shot.id);
  assert.equal(new Set(ids).size, 6);
  assert.equal(flying.projectiles!.filter((shot) => shot.ownerId === a.playerId).length, 3);
  assert.equal(flying.projectiles!.filter((shot) => shot.ownerId === b.playerId).length, 3);
  assert.deepEqual(await first.wait('snapshot', (frame) => frame.tick === flying.tick), flying);

  const late = connect(server.port);
  await late.opened;
  late.send(join);
  const joined = await late.wait('snapshot');
  assert.ok(joined.projectiles!.some((shot) => ids.includes(shot.id)));
  assert.equal(joined.projectileEvents, undefined);
  const impact = await second.wait('snapshot', (frame) => frame.projectileEvents?.some((event) => event.attackerId === b.playerId) === true);
  assert.deepEqual(await first.wait('snapshot', (frame) => frame.tick === impact.tick), impact);
  assert.equal(impact.projectileEvents![0].targetId, dummy.id);
  assert.equal(impact.projectileEvents![0].damage, 14);
  assert.equal(impact.dummy?.hp, 100 - impact.projectileEvents!.reduce((sum, event) => sum + event.damage, 0));
  assert.ok(impact.players.every((p) => p.hp === 100));
  assert.ok(impact.projectiles!.some((shot) => shot.ownerId === a.playerId));

  const closed = once(first.socket, 'close');
  first.socket.close();
  await closed;
  const cleanup = await second.wait('snapshot', (frame) => frame.tick > impact.tick && !frame.players.some((p) => p.id === a.playerId));
  assert.ok(cleanup.projectiles!.every((shot) => shot.ownerId !== a.playerId));
  const replacement = connect(server.port);
  await replacement.opened;
  replacement.send(join);
  const rejoined = await replacement.wait('snapshot');
  assert.equal(rejoined.projectileEvents, undefined);
  assert.ok(rejoined.projectiles!.every((shot) => shot.ownerId !== a.playerId));
  await second.wait('snapshot', (frame) => frame.tick > cleanup.tick && frame.projectiles?.length === 0);
});

test('point-blank volley impact survives a snapshot interval that never contains an active projectile', { timeout: 12000 }, async (t) => {
  const server = await startGameServer({ port: 0, snapshotRate: 10, log: () => {} });
  t.after(() => server.close());
  const first = connect(server.port);
  const observer = connect(server.port);
  await Promise.all([first.opened, observer.opened]);
  first.send(join);
  observer.send(join);
  const a = await first.wait('welcome');
  await observer.wait('welcome');
  const start = await observer.wait('snapshot', (frame) => frame.players.length === 2);
  const target = start.dummy!;
  const actor = start.players.find((p) => p.id === a.playerId)!;
  const dx = target.x - 55 - actor.x;
  const dy = target.y - actor.y;
  const distance = Math.hypot(dx, dy);
  const aim = { x: target.x / WORLD_SIZE.width, y: target.y / WORLD_SIZE.height };
  let seq = 0;
  const timer = setInterval(() => first.send(movement(seq++, dx / distance, dy / distance)), 33);
  try {
    await observer.wait('snapshot', (frame) => frame.players.some((p) => p.id === a.playerId && p.x >= target.x - 68));
  } finally {
    clearInterval(timer);
  }
  first.send({ version, type: 'input', seq, move: { x: 0, y: 0 }, aim, action: { id: 0, type: 'SKILL_2' } });
  const impact = await observer.wait('snapshot', (frame) => frame.projectileEvents?.length === 3);
  assert.equal(impact.dummy?.hp, 58);
  assert.equal(impact.projectiles?.length, 0);
  assert.deepEqual(await first.wait('snapshot', (frame) => frame.tick === impact.tick), impact);
  assert.ok(observer.messages.every((message) => message.type !== 'snapshot' || message.projectiles?.length === 0));
});
