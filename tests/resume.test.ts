import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import { test } from 'node:test';
import type { WebSocket } from 'ws';
import { GameWorld } from '../src/server/GameWorld.ts';
import { createGameplayAuth } from '../src/server/auth/gameplay.ts';
import type { CharacterLoad } from '../src/server/characters/persistence.ts';
import type { AuthServerMessage } from '../src/shared/authProtocol.ts';
import type { Player } from '../src/shared/Player.ts';
import type { ActionRequest } from '../src/shared/protocol.ts';

function lifecycle() {
  let clock = 0;
  const expiresAt = new Date(Date.now() + 60_000);
  const identity = { accountId: 'account', sessionId: 'session', accessExpiresAt: expiresAt.getTime() };
  const character: CharacterLoad = { id: 'character', accountId: identity.accountId, mapId: 'map', version: 0,
    level: 1, experience: '0', realmId: 1, realmStage: 1,
    stats: { base_hp: 100, base_mp: 100, base_attack: 10, base_defense: 5, critical_rate: '0', critical_damage: '1.5', move_speed: 350 } };
  const replies = new Map<WebSocket, AuthServerMessage>();
  const errors: string[] = [];
  const spawned = new Set<string>();
  let playerId: string;
  const auth = createGameplayAuth({
    origin: 'http://localhost', retention: { graceMs: 10, hardLimitMs: 30, quietMs: 6, now: () => clock },
    service: { identify: async () => identity, validate: async () => ({ ...identity, username: 'test', expiresAt }),
      batch: async () => new Map([[identity.sessionId, expiresAt]]) },
    selectCharacter: async () => character, verifyResume: async () => {},
  }, {
    error: (_, code) => { errors.push(code); },
    reply: (socket, message) => { replies.set(socket, message); return true; },
    close() {}, blocksLoad: () => false, neutralize() {},
    join: (_, id, load) => {
      playerId = id;
      if (load) spawned.add(id);
      else assert(spawned.has(id));
    },
    despawn: id => { assert(spawned.delete(id)); },
  });
  async function join(ack = true) {
    const socket = { OPEN: 1, readyState: 1 } as WebSocket;
    auth.add(socket, performance.now() + 5000);
    auth.handle(socket, { version: 1, type: 'auth', accessToken: 'fixture' });
    await flush();
    await auth.claim(socket, character.id);
    if (ack) acknowledge(socket);
    return socket;
  }
  function acknowledge(socket: WebSocket) {
    auth.sentSnapshot(socket, 42);
    const message = replies.get(socket);
    assert(message?.type === 'initial_sync');
    assert(auth.handle(socket, { version: 1, type: 'sync_ack', tick: message.tick, syncId: message.syncId }));
  }
  return {
    auth, join, acknowledge, errors, spawned, player: () => playerId,
    at(time: number) { clock = time; auth.expire(); },
  };
}

test('positive contact extends grace until quiet expires, with an absolute hard limit', async () => {
  const quiet = lifecycle();
  quiet.auth.remove(await quiet.join());
  quiet.at(9);
  quiet.auth.damaged('attacker', quiet.player());
  quiet.at(14);
  assert.equal(quiet.auth.resources().retainedEntities, 1);
  quiet.at(15);
  assert.equal(quiet.spawned.size, 0);

  const cap = lifecycle();
  cap.auth.remove(await cap.join());
  for (const time of [9, 14, 19, 24, 29]) {
    cap.at(time);
    assert.equal(cap.spawned.size, 1);
    cap.auth.damaged(cap.player(), 'target');
  }
  cap.at(30);
  assert.equal(cap.spawned.size, 0);
});

test('abandoned rebinds and rapid successful hops cannot extend a retention episode', async () => {
  const f = lifecycle();
  const original = await f.join();
  const id = f.player();
  f.auth.remove(original);
  f.at(2);
  const abandoned = await f.join(false);
  assert.equal(f.auth.resources().rebindingEntities, 1);
  f.auth.remove(abandoned);
  f.at(4);
  const resumed = await f.join();
  assert.equal(f.player(), id);
  f.auth.remove(original);
  assert(f.auth.inWorld(resumed));
  f.at(6);
  f.auth.remove(resumed);
  f.at(9);
  const pending = await f.join(false);
  f.at(10);
  assert.equal(f.errors.at(-1), 'CHARACTER_RETENTION_EXPIRED');
  assert.equal(f.auth.alive(pending), false);
  assert.equal(f.spawned.size, 0);
});

test('continuous authority rearms grace and stopping drains retained entities', async () => {
  const f = lifecycle();
  f.auth.remove(await f.join());
  f.at(8);
  const resumed = await f.join();
  f.at(18);
  f.auth.remove(resumed);
  f.at(27);
  assert.equal(f.spawned.size, 1);
  f.auth.stop();
  assert.equal(f.spawned.size, 0);
});

function combat(positions: Record<string, { x: number; y: number }>) {
  const world = new GameWorld('PVP');
  const entries = (world as unknown as { players: Map<string, { player: Player }> }).players;
  for (const [id, position] of Object.entries(positions)) world.spawn(id, position);
  let tick = 0;
  function step(n = 1) { for (let i = 0; i < n; i++) world.step(1 / 60, ++tick * 1000 / 60); }
  function input(id: string, seq: number, type: ActionRequest['type']) {
    world.setInput(id, { version: 1, type: 'input', seq, move: { x: 0, y: 0 },
      aim: { x: 0.8, y: 0.5 }, action: { id: seq, type } }, tick * 1000 / 60);
  }
  return { world, step, input, player: (id: string) => entries.get(id)!.player };
}

test('disconnect preserves a started attack and drops queued actions', () => {
  const g = combat({ a: { x: 310, y: 360 }, b: { x: 380, y: 360 } });
  g.input('a', 0, 'ATTACK');
  g.step();
  assert.equal(g.player('a').state, 'ATTACK_STARTUP');
  g.input('a', 1, 'SKILL_2');
  g.world.revokeController('a');
  g.world.revokeController('b');
  g.step(40);
  assert(g.player('b').hp < 100);
  assert.equal(g.world.getResourceCounts().pendingActions, 0);
  assert.equal(g.world.snapshot(0).projectiles?.length ?? 0, 0);
  assert.equal(g.player('a').facingAngle, 0);
});

test('launched projectiles retain their owner and hit detached targets until actual despawn', () => {
  const g = combat({ a: { x: 270, y: 360 }, b: { x: 545, y: 360 } });
  g.input('a', 0, 'SKILL_2');
  g.step(8);
  assert(g.world.snapshot(0).projectiles?.some(shot => shot.ownerId === 'a'));
  g.world.revokeController('a');
  g.world.revokeController('b');
  g.step(28);
  assert(g.world.drainCombatEvents().some(event => event.type === 'PROJECTILE_HIT' && event.attackerId === 'a' && event.targetId === 'b'));
  g.world.despawn('a');
  assert(!g.world.snapshot(0).projectiles?.some(shot => shot.ownerId === 'a'));
});

test('dash, parry, cooldowns and gravity advance after intent is neutralized', () => {
  const g = combat({ a: { x: 300, y: 360 }, b: { x: 560, y: 400 } });
  g.input('a', 0, 'DASH');
  g.input('b', 0, 'PARRY');
  g.step();
  const dash = g.player('a');
  const parry = g.player('b');
  assert.equal(dash.state, 'DASH');
  assert.equal(parry.state, 'PARRY_ACTIVE');
  const x = dash.pos.x;
  const cooldown = parry.parryCooldownTimer;
  dash.z = 40;
  g.world.revokeController('a');
  g.world.revokeController('b');
  g.step(4);
  assert.equal(dash.state, 'DASH');
  assert.equal(parry.state, 'PARRY_ACTIVE');
  assert(dash.pos.x > x);
  assert(parry.parryCooldownTimer < cooldown);
  g.step(60);
  assert.equal(dash.z, 0);
  assert.equal(dash.state, 'IDLE');
  assert.equal(parry.state, 'IDLE');
});
