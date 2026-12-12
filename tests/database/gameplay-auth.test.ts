import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { fork, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { connect, createServer, type Socket } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { test, type TestContext } from 'node:test';
import { WebSocket } from 'ws';
import { decodeJwt } from 'jose';
import { startGameServer } from '../../src/server/GameServer.ts';
import { GameWorld } from '../../src/server/GameWorld.ts';
import type { Dummy } from '../../src/shared/Dummy.ts';
import type { Player } from '../../src/shared/Player.ts';
import { createAuthHttp } from '../../src/server/auth/http.ts';
import { readAuthConfig } from '../../src/server/auth/config.ts';
import type { SessionAuthorization } from '../../src/server/auth/service.ts';
import { createAccessTokens } from '../../src/server/auth/tokens.ts';
import type { CharacterSelection, CharacterResumeAuthorization } from '../../src/server/characters/service.ts';
import type { GameplayAuthOptions } from '../../src/server/auth/gameplay.ts';
import type { PersistenceOptions } from '../../src/server/characters/persistence.ts';
import { readDatabaseConfig } from '../../src/server/db/config.ts';
import { createDatabase, DatabaseError, schemaIdentifier } from '../../src/server/db/database.ts';
import { migrate } from '../../src/server/db/migrations.ts';
import { createAccountRepository, createAuthSessionRepository, createCharacterRepository, createCatalogRepository } from '../../src/server/db/repositories.ts';
import { AUTH_COMPACT_PROTOCOL, AUTH_LEGACY_PROTOCOL, AUTH_PATH } from '../../src/shared/authProtocol.ts';
import { COMPACT_SUBPROTOCOL, decodeServerFrame } from '../../src/shared/snapshotCodec.ts';
import { PVP_SUBPROTOCOL, readObject, type SnapshotMessage } from '../../src/shared/protocol.ts';

const origin = 'http://127.0.0.1:5173';
const cfg = readAuthConfig({
  AUTH_ENABLED: 'true', JWT_SECRET: randomBytes(32).toString('base64url'),
  JWT_ISSUER: 'ws-test', JWT_AUDIENCE: 'ws-api', AUTH_COOKIE_SECURE: 'false', AUTH_ALLOWED_ORIGIN: origin,
}, '127.0.0.1')!;
const issuer = createAccessTokens(cfg);
const uuid = () => randomUUID().replaceAll('-', '');
const credentialsDeadline = () => new Date(Date.now() + 86_400_000);

function peer(port: number, protocol = AUTH_COMPACT_PROTOCOL, roster: Map<string, string>) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}${AUTH_PATH}`, protocol, { origin });
  const messages: string[] = [];
  socket.on('message', payload => {
    messages.push(payload.toString());
    if (messages.length > 128) messages.shift();
  });
  socket.on('error', () => {});
  const closed = once(socket, 'close').then(([code]) => code as number);
  function send(type: string, data?: object) {
    socket.send(JSON.stringify({ version: 1, type, ...data }));
  }
  async function next(type: string, code?: string) {
    const until = performance.now() + 3000;
    while (performance.now() < until) {
      const index = messages.findIndex(raw => {
        const object = readObject(raw);
        return (object?.type === type || (type === 'snapshot' && object?.t === 's1')) &&
          (code === undefined || object?.code === code);
      });
      if (index >= 0) return messages.splice(index, 1)[0];
      await delay(5);
    }
    const errors = messages.map(readObject).filter(message => message?.type === 'error').map(message => message!.code);
    throw new Error(`Missing WebSocket message ${type} ${code ?? ''} (errors: ${errors.join(', ')})`);
  }
  let selectedId: string | undefined;
  async function auth(accessToken: string) {
    send('auth', { accessToken });
    await next('auth_result');
    selectedId = roster.get(decodeJwt(accessToken).sub!);
  }
  function select(characterId = selectedId) { send('join', { characterId }); }
  async function join(acknowledge = true, characterId = selectedId) {
    select(characterId);
    const welcome = readObject(await next('welcome'))!;
    const data = readObject(await next('initial_sync'))!;
    if (acknowledge) send('sync_ack', { tick: data.tick, syncId: data.syncId });
    return { playerId: welcome.playerId as string, admission: welcome.admission, tick: data.tick, syncId: data.syncId };
  }
  async function snapshot(predicate: (frame: SnapshotMessage) => boolean) {
    for (let i = 0; i < 40; i++) {
      const frame = decodeServerFrame(await next('snapshot'), protocol === AUTH_COMPACT_PROTOCOL);
      if (frame?.type === 'snapshot' && predicate(frame)) return frame;
    }
    throw new Error('No matching snapshot');
  }
  return { socket, opened: once(socket, 'open'), closed, send, select, next, auth, join, snapshot,
    clearMessages: () => { messages.length = 0; } };
}

function deferred() {
  let resolve!: () => void;
  return { promise: new Promise<void>(done => { resolve = done; }), resolve };
}
async function until<T>(read: () => Promise<T | undefined>) {
  const deadline = performance.now() + 3000;
  do {
    const value = await read();
    if (value !== undefined) return value;
    await delay(10);
  } while (performance.now() < deadline);
  throw Error('Timed out observing persistence');
}
const movement = (seq: number) => ({ seq, move: { x: 1, y: 0 }, aim: { x: 1, y: 0.5 } });

async function settledPosition(client: ReturnType<typeof peer>, playerId: string, seq: number) {
  let previous: SnapshotMessage['players'][number] | undefined;
  for (let i = 0; i < 20; i++) {
    const frame = await client.snapshot(snapshot => snapshot.players.some(player =>
      player.id === playerId && player.lastProcessedSeq === seq));
    const player = frame.players.find(player => player.id === playerId)!;
    if (previous?.x === player.x && previous.y === player.y) return player;
    previous = player;
  }
  throw new Error('Player continued moving after neutral input');
}

test('authenticated WebSockets with real PostgreSQL', { timeout: 90_000 }, async t => {
  const dbConfig = readDatabaseConfig(process.env, true);
  const admin = createDatabase(dbConfig);
  t.after(() => admin.close());
  const schema = `ggd_ws_${uuid()}`;
  const quoted = schemaIdentifier(schema);
  const { rows: [target] } = await admin.query<{ name: string }>('SELECT current_database() AS name');
  assert.equal(target.name, new URL(dbConfig.connectionString).pathname.slice(1));
  await admin.query(`CREATE SCHEMA ${quoted}`);
  const db = createDatabase(dbConfig, schema);
  try {
    await migrate(db);
    const accounts = createAccountRepository(db);
    const sessions = createAuthSessionRepository(db);
    const roster = new Map<string, string>();
    const catalog = createCatalogRepository(db);
    const sword = (await catalog.findClassByCode('SWORD_CULTIVATOR'))!;
    const realm = (await catalog.findRealmByCode('QI_REFINING'))!;
    const arena = (await catalog.findMapByCode('COMBAT_ARENA'))!;
    async function seedCharacter(accountId: string, name: string) {
      const { character } = await createCharacterRepository(db).create({
        accountId, classId: sword.id, realmId: realm.id, mapId: arena.id, name, x: 0, y: 0,
        stats: { base_hp: 100, base_mp: 100, base_attack: 10, base_defense: 5, move_speed: 350 },
      });
      return character.id;
    }
    async function identity(accountId?: string) {
      const name = `ws_${uuid().slice(0, 20)}`;
      accountId ??= (await accounts.create({ username: name, email: `${name}@example.test`, passwordHash: 'test-fixture' })).id;
      if (!roster.has(accountId)) {
        roster.set(accountId, await seedCharacter(accountId, name));
      }
      const session = await sessions.create({
        accountId, refreshTokenHash: randomBytes(32).toString('hex'), expiresAt: credentialsDeadline(),
      });
      const token = async (expiresAt = credentialsDeadline()) => (await issuer.issue(accountId, session.id, expiresAt)).accessToken;
      return { accountId, sessionId: session.id, token, characterId: roster.get(accountId)! };
    }
    async function fixture(sub: TestContext, opts: {
      override?: (service: SessionAuthorization) => SessionAuthorization;
      select?: (select: CharacterSelection) => CharacterSelection;
      pool?: typeof db;
      recheckMs?: number;
      leaseMs?: number;
      joinTimeoutMs?: number;
      persistence?: PersistenceOptions;
      retention?: GameplayAuthOptions['retention'];
      resume?: (verify: CharacterResumeAuthorization) => CharacterResumeAuthorization;
      combatMode?: 'PVE' | 'PVP';
    } = {}) {
      let revoke: ((id: string) => void) | undefined;
      const http = await createAuthHttp(opts.pool ?? db, cfg, { onLogout: id => revoke?.(id), characterProfile: true });
      const logs: string[] = [];
      const server = await startGameServer({
        port: 0, httpListener: http.listener, combatMode: opts.combatMode ?? 'PVP', joinTimeoutMs: opts.joinTimeoutMs,
        persistence: opts.persistence,
        log: message => logs.push(message),
        authenticated: {
          origin, service: opts.override?.(http.authorization) ?? http.authorization,
          selectCharacter: opts.select?.(http.selectCharacter) ?? http.selectCharacter,
          verifyResume: opts.resume?.(http.verifyResume) ?? http.verifyResume,
          retention: opts.retention ?? false,
          recheckMs: opts.recheckMs, leaseMs: opts.leaseMs,
        },
      });
      revoke = server.revokeAuthSession;
      sub.after(() => server.close());
      async function logout(token: string) {
        return fetch(`http://127.0.0.1:${server.port}/api/auth/logout`, {
          method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}` },
        });
      }
      function connect(protocol?: string) { return peer(server.port, protocol, roster); }
      return { server, connect, logout, logs };
    }
    async function postUpgrade(port: number, protocol: string, requestOrigin?: string, path = AUTH_PATH) {
      const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`, protocol, { origin: requestOrigin });
      return new Promise<number>((resolve, reject) => {
        socket.on('error', reject);
        socket.once('open', () => { socket.close(); reject(new Error('Unexpected upgrade')); });
        socket.once('unexpected-response', (_, res) => { res.resume(); resolve(res.statusCode!); });
      });
    }

    await t.test('logout retains a PvP target, melee and projectiles land, and resume fences input behind a new ACK', async sub => {
      const target = await identity();
      const fighter = await identity();
      const outsider = await identity();
      await db.query('UPDATE characters SET saved_x=CASE WHEN id=$1 THEN 411 ELSE 340 END, saved_y=360 WHERE id IN ($1,$2)',
        [target.characterId, fighter.characterId]);
      const f = await fixture(sub, { retention: {} });
      const victim = f.connect(AUTH_LEGACY_PROTOCOL);
      const attacker = f.connect();
      await Promise.all([victim.opened, attacker.opened]);
      const token = await target.token();
      await Promise.all([victim.auth(token), attacker.auth(await fighter.token())]);
      const original = await victim.join();
      const striker = await attacker.join();
      await until(async () => f.server.readResources().authControllers === 2 ? true : undefined);
      assert.equal((await f.logout(token)).status, 204);
      assert.equal(f.server.readResources().authControllers, 1);
      assert.equal(f.server.readResources().retainedEntities, 1);
      await victim.closed;
      const stale = f.connect();
      await stale.opened;
      stale.send('auth', { accessToken: token });
      await stale.next('error', 'AUTH_INVALID');
      const denied = f.connect();
      await denied.opened;
      await denied.auth(await outsider.token());
      denied.select(target.characterId);
      await denied.next('error', 'CHARACTER_NOT_FOUND');
      denied.socket.close();

      const strike = (seq: number, type: string) => attacker.send('input', {
        seq, move: { x: 0, y: 0 }, aim: { x: 0.9, y: 0.5 }, action: { id: seq, type },
      });
      strike(0, 'ATTACK');
      const melee = await attacker.snapshot(frame => !!frame.combatEvents?.some(event =>
        event.attackerId === striker.playerId && event.targetId === original.playerId));
      const hurt = melee.players.find(player => player.id === original.playerId)!;
      assert(hurt.hp! < 100);
      await delay(400);
      strike(1, 'SKILL_2');
      const projectile = await attacker.snapshot(frame => !!frame.projectileEvents?.some(event =>
        event.attackerId === striker.playerId && event.targetId === original.playerId));
      const hurtAgain = projectile.players.find(player => player.id === original.playerId)!;
      assert(hurtAgain.hp! < hurt.hp!);

      const replacement = await identity(target.accountId);
      const resumed = f.connect();
      const duplicate = f.connect();
      await Promise.all([resumed.opened, duplicate.opened]);
      await Promise.all([resumed.auth(await replacement.token()), duplicate.auth(await replacement.token())]);
      const rebound = await resumed.join(false);
      duplicate.select();
      await duplicate.next('error', 'CONTROLLER_EXISTS');
      assert.equal(rebound.admission, 'resumed');
      assert.equal(rebound.playerId, original.playerId);
      resumed.send('input', { ...movement(3000), action: { type: 'SKILL_2', id: 3000 } });
      await resumed.next('error', 'SYNC_REQUIRED');
      resumed.send('sync_ack', { tick: original.tick, syncId: original.syncId });
      await resumed.next('error', 'INVALID_SYNC');
      const initial = await resumed.snapshot(frame => frame.players.some(player =>
        player.id === original.playerId && player.hp === hurtAgain.hp && player.lastProcessedSeq === -1));
      assert(initial.players.some(player => player.id === original.playerId && player.x! >= hurt.x!));
      resumed.send('sync_ack', { tick: rebound.tick, syncId: rebound.syncId });
      resumed.send('input', movement(0));
      await resumed.snapshot(frame => frame.players.some(player => player.id === original.playerId && player.lastProcessedSeq === 0));
      assert.equal(f.server.readResources().players, 2);
    });

    await t.test('Dummy damage and authoritative defeat/respawn continue through retention', async sub => {
      const target = await identity();
      const observer = await identity();
      await db.query('UPDATE characters SET saved_x=710, saved_y=360 WHERE id=$1', [target.characterId]);
      const spawn = GameWorld.prototype.spawn;
      sub.mock.method(GameWorld.prototype, 'spawn', function (this: GameWorld, id: string, position?: { x: number; y: number }) {
        const added = spawn.call(this, id, position);
        if (added && position?.x === 710) {
          const world = this as unknown as { players: Map<string, { player: Player }>; dummy: Dummy };
          world.players.get(id)!.player.hp = 20;
          world.dummy.attackCooldownTimer = 0.30;
        }
        return added;
      });
      const f = await fixture(sub, { retention: {}, combatMode: 'PVE' });
      const p = f.connect();
      const watch = f.connect();
      await Promise.all([p.opened, watch.opened]);
      const token = await target.token();
      await Promise.all([p.auth(token), watch.auth(await observer.token())]);
      const joined = await p.join();
      await watch.join();
      await until(async () => f.server.readResources().authControllers === 2 ? true : undefined);
      p.socket.close();
      await p.closed;
      const frame = await watch.snapshot(snapshot => !!snapshot.counterattackEvents?.some(event => event.targetId === joined.playerId));
      assert.equal(frame.players.find(player => player.id === joined.playerId)!.hp, 0);
      assert.equal(f.server.readResources().retainedEntities, 1);
      const freshSocket = f.connect();
      await freshSocket.opened;
      await freshSocket.auth(token);
      const rebound = await freshSocket.join();
      assert.equal(rebound.playerId, joined.playerId);
      await freshSocket.snapshot(snapshot => snapshot.players.some(player => player.id === joined.playerId && player.hp === 0));
      await freshSocket.snapshot(snapshot => snapshot.players.some(player => player.id === joined.playerId && player.hp === 100));
    });

    await t.test('retention releases capacity independently of 64 transports and rejects an unrelated fresh entity', async sub => {
      let clock = 0;
      const releaseFinalSaves = deferred();
      sub.after(() => releaseFinalSaves.resolve());
      const repository = createCharacterRepository(db);
      const f = await fixture(sub, {
        retention: { graceMs: 100, hardLimitMs: 200, quietMs: 25, now: () => clock },
        persistence: {
          canWrite: db.canStartBackground,
          async write(input, signal) {
            await releaseFinalSaves.promise;
            return repository.savePosition(input, signal);
          },
        },
      });
      const owners: Awaited<ReturnType<typeof identity>>[] = [];
      for (let i = 0; i < 64; i++) owners.push(await identity());
      const outside = await identity();
      const peers = [];
      for (let i = 0; i < 64; i += 2) {
        peers.push(...await Promise.all(owners.slice(i, i + 2).map(async owner => {
          const p = f.connect();
          await p.opened;
          await p.auth(await owner.token());
          await p.join();
          return p;
        })));
      }
      await until(async () => f.server.readResources().authControllers === 64 ? true : undefined);
      for (const p of peers) p.socket.close();
      await Promise.all(peers.map(p => p.closed));
      await until(async () => f.server.readResources().retainedEntities === 64 ? true : undefined);
      assert.equal(f.server.readResources().sessionCount, 0);
      const outsideJoin = f.connect();
      const a = f.connect();
      const b = f.connect();
      const alternative = f.connect();
      await Promise.all([outsideJoin.opened, a.opened, b.opened, alternative.opened]);
      await outsideJoin.auth(await outside.token());
      outsideJoin.select();
      await outsideJoin.next('error', 'SERVER_FULL');
      const token = await owners[0].token();
      const otherCharacter = await seedCharacter(owners[0].accountId, 'other_' + uuid().slice(0, 20));
      await alternative.auth(token);
      alternative.select(otherCharacter);
      await alternative.next('error', 'CONTROLLER_EXISTS');
      await Promise.all([a.auth(token), b.auth(token)]);
      a.select();
      b.select();
      const accepted = await Promise.race([a.next('welcome').then(() => a), b.next('welcome').then(() => b)]);
      const rejected = accepted === a ? b : a;
      await rejected.next('error', 'CONTROLLER_EXISTS');
      assert.equal(f.server.readResources().players, 64);
      assert.equal(f.server.readResources().rebindingEntities, 1);
      clock = 200;
      await accepted.next('error', 'CHARACTER_RETENTION_EXPIRED');
      await until(async () => f.server.readResources().players === 0 ? true : undefined);
      await until(async () => f.server.readResources().persistenceActive === 2 ? true : undefined);
      const burst = f.server.readResources();
      assert.equal(burst.persistenceFinalizing, 64);
      assert.equal(burst.persistenceQueue, 62);
      for (const blockedToken of [await outside.token(), token, token]) {
        const blocked = f.connect();
        await blocked.opened;
        await blocked.auth(blockedToken);
        blocked.select();
        await blocked.next('error', 'CHARACTER_SAVE_PENDING');
        assert.equal(await blocked.closed, 1013);
      }
      assert.equal(f.server.readResources().players, 0);
      releaseFinalSaves.resolve();
      await until(async () => f.server.readResources().persistenceFinalizing === 0 ? true : undefined);
      const saved = await db.query<{ version: number }>('SELECT version FROM characters WHERE id=ANY($1::uuid[])',
        [owners.map(owner => owner.characterId)]);
      assert.equal(saved.rowCount, 64);
      assert(saved.rows.every(row => row.version === 1));
      const fresh = f.connect();
      await fresh.opened;
      await fresh.auth(await outside.token());
      assert.equal((await fresh.join()).admission, 'fresh');
      await f.server.close();
      assert.equal(f.server.readResources().players, 0);
      assert.equal(f.server.readResources().retainedEntities, 0);
    });

    await t.test('same-entity resume bypasses a real pending position row lock and seals only at expiry', async sub => {
      const a = await identity();
      let at = 0;
      const locked = deferred();
      const release = deferred();
      let pause = true;
      const held: typeof db = { ...db, transaction: (operation, options) => db.transaction(async client => {
        const result = await operation(client);
        if (pause) {
          pause = false;
          locked.resolve();
          await release.promise;
        }
        return result;
      }, options) };
      const f = await fixture(sub, { retention: { graceMs: 2000, hardLimitMs: 4000, quietMs: 500, now: () => at },
        persistence: { intervalMs: 200, write: createCharacterRepository(held).savePosition } });
      try {
        const token = await a.token();
        const first = f.connect();
        await first.opened;
        await first.auth(token);
        const entered = await first.join();
        await locked.promise;
        first.socket.close();
        await first.closed;
        await until(async () => f.server.readResources().retainedEntities === 1 ? true : undefined);
        const second = f.connect();
        await second.opened;
        await second.auth(token);
        const resumed = await second.join();
        assert.equal(resumed.playerId, entered.playerId);
        assert.equal(resumed.admission, 'resumed');
        assert.equal(f.server.readResources().persistenceActive, 1);
        assert.equal(f.server.readResources().persistenceOwners, 1);
        assert.equal(f.server.readResources().persistenceFinalizing, 0);
        second.socket.close();
        await second.closed;
        await until(async () => f.server.readResources().retainedEntities === 1 ? true : undefined);
        at = 2000;
        await until(async () => f.server.readResources().persistenceFinalizing === 1 ? true : undefined);
        const blocked = f.connect();
        await blocked.opened;
        await blocked.auth(token);
        blocked.select();
        await blocked.next('error', 'CHARACTER_SAVE_PENDING');
        release.resolve();
        await until(async () => f.server.readResources().persistenceFinalizing === 0 ? true : undefined);
        const version = await createCharacterRepository(db).findByOwner(a.characterId, a.accountId);
        assert.equal(version?.version, 1);
        const fresh = f.connect();
        await fresh.opened;
        await fresh.auth(token);
        const next = await fresh.join(false);
        assert.equal(next.admission, 'fresh');
        assert.notEqual(next.playerId, entered.playerId);
      } finally {
        release.resolve();
        await f.server.close();
      }
    });

    await t.test('continued movement during grace is dirty and autosaves without a controller', async sub => {
      const a = await identity();
      await db.query('UPDATE characters SET saved_x=330, saved_y=250 WHERE id=$1', [a.characterId]);
      const repository = createCharacterRepository(db);
      const f = await fixture(sub, { retention: {}, persistence: { write: repository.savePosition, intervalMs: 650 } });
      const p = f.connect();
      await p.opened;
      await p.auth(await a.token());
      const { playerId } = await p.join();
      p.send('input', { ...movement(0), action: { id: 0, type: 'DASH' } });
      const moving = await p.snapshot(frame => frame.players.some(player => player.id === playerId && player.dashing));
      const atClose = moving.players.find(player => player.id === playerId)!.x;
      p.socket.close();
      await p.closed;
      await until(async () => f.server.readResources().retainedEntities === 1 ? true : undefined);
      assert.equal(f.server.readResources().activeControllers, 0);
      const persisted = await until(async () => {
        const row = await repository.findByOwner(a.characterId, a.accountId);
        return row && row.version > 0 && row.saved_x > atClose + 20 ? row : undefined;
      });
      assert(persisted.saved_x > 350);
      assert.equal(f.server.readResources().persistenceOwners, 1);
    });

    await t.test('CAS conflict and unconfirmed COMMIT quarantine survive resume of their entity', async sub => {
      const repository = createCharacterRepository(db);
      for (const mode of ['conflict', 'uncertain']) {
        const a = await identity();
        const securityEvents: string[] = [];
        const lostReply: typeof db = { ...db, async transaction(operation, options) {
          await db.transaction(operation, options);
          throw new DatabaseError('POSITION_COMMIT_UNKNOWN');
        } };
        const f = await fixture(sub, { retention: {}, persistence: {
          intervalMs: 300,
          securityEvent: (category, code) => { securityEvents.push(category + ':' + code); },
          write: async input => {
            if (mode === 'uncertain') return createCharacterRepository(lostReply).savePosition(input);
            assert.equal((await repository.updatePosition({
              id: a.characterId, accountId: a.accountId, expectedVersion: 0, x: 700, y: 350,
            })).status, 'updated');
            return repository.savePosition(input);
          },
        } });
        const token = await a.token();
        const first = f.connect();
        await first.opened;
        await first.auth(token);
        const joined = await first.join();
        await until(async () => f.server.readResources().persistenceQuarantined === 1 ? true : undefined);
        assert.deepEqual(securityEvents, mode === 'conflict'
          ? ['persistence_conflict:POSITION_CONFLICT']
          : ['transaction_uncertain:POSITION_COMMIT_UNKNOWN']);
        first.socket.close();
        await first.closed;
        await until(async () => f.server.readResources().retainedEntities === 1 ? true : undefined);
        const rebound = f.connect();
        await rebound.opened;
        await rebound.auth(token);
        assert.equal((await rebound.join()).playerId, joined.playerId);
        const saved = (await repository.findByOwner(a.characterId, a.accountId))!;
        assert.equal(saved.version, 1);
        if (mode === 'conflict') assert.equal(saved.saved_x, 700);
        assert.equal(f.server.readResources().persistenceQuarantined, 1);
        await f.server.close();
      }
    });

    await t.test('logout and expired deadlines cannot publish a pending resume or grant its reserved controller', async sub => {
      for (const mode of ['lookup-logout', 'lookup-expiry', 'lookup-shutdown', 'ack-logout', 'ack-jwt', 'ack-lease',
        'ack-account', 'ack-close']) {
        const a = await identity();
        const began = deferred();
        const finish = deferred();
        let clock = 0;
        const f = await fixture(sub, {
          retention: { graceMs: 100, hardLimitMs: 200, quietMs: 25, now: () => clock },
          ...(mode === 'ack-lease' ? { recheckMs: 100, leaseMs: 850,
            override: (service: SessionAuthorization) => ({ ...service, batch: async () => { throw Error('DB down'); } }) } : {}),
          ...(mode === 'ack-account' ? { recheckMs: 100, leaseMs: 850 } : {}),
          resume: verify => async (...args) => {
            await verify(...args);
            began.resolve();
            if (mode.startsWith('lookup')) await finish.promise;
          },
        });
        try {
          const token = await a.token();
          const original = f.connect();
          await original.opened;
          await original.auth(token);
          await original.join();
          await until(async () => f.server.readResources().activeControllers === 1 ? true : undefined);
          original.socket.close();
          await original.closed;
          await until(async () => f.server.readResources().retainedEntities === 1 ? true : undefined);
          const next = f.connect();
          await next.opened;
          const replacement = mode === 'ack-jwt' ? await a.token(new Date(Date.now() + 2400)) : token;
          await next.auth(replacement);
          if (mode.startsWith('ack')) {
            await next.join(false);
            assert.equal(f.server.readResources().rebindingEntities, 1);
            assert.equal(f.server.readResources().activeControllers, 0);
          } else {
            next.select();
            await began.promise;
          }
          if (mode.endsWith('logout')) {
            assert.equal((await f.logout(replacement)).status, 204);
            await next.next('auth_revoked');
          } else if (mode === 'ack-jwt') await next.next('auth_expired');
          else if (mode === 'ack-lease') await next.next('error', 'AUTH_UNAVAILABLE');
          else if (mode === 'ack-account') {
            await db.query("UPDATE accounts SET status='DISABLED' WHERE id=$1", [a.accountId]);
            await next.next('auth_revoked');
          } else if (mode === 'ack-close') next.socket.close();
          else if (mode === 'lookup-shutdown') await f.server.close();
          else {
            clock = 100;
            await until(async () => f.server.readResources().players === 0 ? true : undefined);
            finish.resolve();
            await next.next('error', 'CHARACTER_RETENTION_EXPIRED');
          }
          finish.resolve();
          await next.closed;
          const res = await until(async () => {
            const current = f.server.readResources();
            return current.authControllers === 0 ? current : undefined;
          });
          assert.equal(res.authControllers, 0);
          assert.equal(res.players, mode === 'lookup-expiry' || mode === 'lookup-shutdown' ? 0 : 1);
        } finally {
          finish.resolve();
          await f.server.close();
        }
      }
    });

    await t.test('HTTP create, initial position, ACK, real autosave, fresh rejoin and backend restart', async sub => {
      const repository = createCharacterRepository(db);
      const a = await identity();
      const other = await identity();
      const token = await a.token();
      const f = await fixture(sub, { persistence: { write: repository.savePosition, intervalMs: 200 } });
      const response = await fetch(`http://127.0.0.1:${f.server.port}/api/characters`, {
        method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: `Vô Danh ${uuid().slice(0, 12)}`, classId: sword.id }),
      });
      assert.equal(response.status, 201);
      const { id } = await response.json() as { id: string };
      const read = () => repository.findByOwner(id, a.accountId);
      const start = (await read())!;
      assert.equal(start.version, 0);
      const p = f.connect();
      await p.opened;
      await p.auth(token);
      const first = await p.join(false, id);
      const before = (await p.snapshot(frame => frame.players.some(player => player.id === first.playerId))).players[0];
      assert.deepEqual([before.x, before.y, before.hp, before.z], [start.saved_x, start.saved_y, 100, 0]);
      p.send('input', movement(0));
      await p.next('error', 'SYNC_REQUIRED');
      await delay(180);
      assert.equal((await read())!.version, 0);
      p.send('sync_ack', { tick: first.tick, syncId: first.syncId });
      p.send('input', movement(1));
      await p.snapshot(frame => frame.players.some(player => player.id === first.playerId && player.x > start.saved_x + 20));
      p.send('input', { ...movement(2), move: { x: 0, y: 0 } });
      const saved = await until(async () => {
        const row = await read();
        return row && row.version > 0 && row.saved_x > start.saved_x + 20 ? row : undefined;
      });
      p.socket.close();
      await p.closed;
      await until(async () => {
        const state = f.server.readResources();
        return state.sessionCount === 0 && state.persistenceFinalizing === 0 ? true : undefined;
      });
      const committed = (await read())!;
      assert(committed.version >= saved.version);
      const checkRejoin = async (server: typeof f) => {
        const socket = server.connect(AUTH_LEGACY_PROTOCOL);
        await socket.opened;
        await socket.auth(token);
        const fresh = await socket.join(false, id);
        const snapshot = await socket.snapshot(frame => frame.players.some(player => player.id === fresh.playerId));
        const player = snapshot.players.find(player => player.id === fresh.playerId)!;
        assert.notEqual(fresh.playerId, first.playerId);
        assert.deepEqual([player.x, player.y, player.hp, player.z, player.lastProcessedSeq],
          [committed.saved_x, committed.saved_y, 100, 0, -1]);
        return fresh.playerId;
      };
      const second = await checkRejoin(f);
      await f.server.close();
      const restarted = await fixture(sub, { persistence: { write: repository.savePosition, intervalMs: 200 } });
      assert.notEqual(await checkRejoin(restarted), second);
      const outsider = restarted.connect();
      await outsider.opened;
      await outsider.auth(await other.token());
      outsider.select(id);
      await outsider.next('error', 'CHARACTER_NOT_FOUND');
    });

    await t.test('fallback positions write only after ACK and inactive maps are rejected', async sub => {
      const a = await identity();
      const repository = createCharacterRepository(db);
      const f = await fixture(sub, { persistence: { write: repository.savePosition, intervalMs: 200 } });
      const p = f.connect();
      await p.opened;
      await p.auth(await a.token());
      await db.query('UPDATE maps SET is_active = false WHERE id = $1', [arena.id]);
      try {
        p.select();
        await p.next('error', 'CHARACTER_UNAVAILABLE');
      } finally {
        await db.query('UPDATE maps SET is_active = true WHERE id = $1', [arena.id]);
      }
      const result = await p.join(false);
      const snapshot = await p.snapshot(frame => frame.players.some(player => player.id === result.playerId));
      const spawn = [arena.width * 0.25, arena.height * 0.35];
      assert.deepEqual([snapshot.players[0].x, snapshot.players[0].y], spawn);
      await delay(170);
      assert.equal((await repository.findByOwner(a.characterId, a.accountId))!.saved_x, 0);
      p.send('sync_ack', { tick: result.tick, syncId: result.syncId });
      const repaired = await until(async () => {
        const row = await repository.findByOwner(a.characterId, a.accountId);
        return row?.version === 1 ? row : undefined;
      });
      assert.deepEqual([repaired.saved_x, repaired.saved_y], spawn);
      assert(f.logs.includes('Invalid saved arena position; used slot spawn'));
    });

    await t.test('in-flight write prevents replacement until commit and CAS conflict quarantines the old version', async sub => {
      const a = await identity();
      const repository = createCharacterRepository(db);
      const started = deferred();
      const unblock = deferred();
      let writes = 0;
      const f = await fixture(sub, { persistence: { intervalMs: 200, write: async input => {
        if (++writes === 1) {
          started.resolve();
          await unblock.promise;
        }
        return repository.savePosition(input);
      } } });
      try {
        const token = await a.token();
        const before = f.connect();
        await before.opened;
        await before.auth(token);
        await before.join();
        await started.promise;
        before.socket.close();
        await before.closed;
        await until(async () => f.server.readResources().persistenceFinalizing === 1 ? true : undefined);
        const pending = f.connect();
        await pending.opened;
        await pending.auth(token);
        pending.select();
        await pending.next('error', 'CHARACTER_SAVE_PENDING');
        assert.equal(await pending.closed, 1013);
        assert.equal(f.server.readResources().players, 0);
        unblock.resolve();
        await until(async () => f.server.readResources().persistenceFinalizing === 0 ? true : undefined);
        const committed = (await repository.findByOwner(a.characterId, a.accountId))!;
        assert.equal(committed.version, 1);

        const replacement = f.connect();
        await replacement.opened;
        await replacement.auth(token);
        const joined = await replacement.join();
        await replacement.snapshot(frame => frame.players.some(player => player.id === joined.playerId && player.x === committed.saved_x));
        assert.deepEqual(await repository.updatePosition({
          id: a.characterId, accountId: a.accountId, expectedVersion: 1, x: 700, y: 350,
        }), { status: 'updated', version: 2 });
        replacement.send('input', movement(0));
        await until(async () => f.server.readResources().persistenceQuarantined === 1 ? true : undefined);
        await delay(240);
        const latest = (await repository.findByOwner(a.characterId, a.accountId))!;
        assert.deepEqual([latest.saved_x, latest.saved_y, latest.version], [700, 350, 2]);
        const attempted = { id: a.characterId, accountId: a.accountId, mapId: arena.id, expectedVersion: 2, x: 600, y: 350 };
        assert.deepEqual(await repository.savePosition({ ...attempted, mapId: randomUUID() }), { status: 'invalid' });
        assert.deepEqual(await repository.savePosition({ ...attempted, accountId: randomUUID() }), { status: 'invalid' });
        assert.equal((await repository.findByOwner(a.characterId, a.accountId))!.version, 2);
        assert.equal(writes, 2);
      } finally {
        unblock.resolve();
        await f.server.close();
      }
    });

    await t.test('lost COMMIT acknowledgement quarantines the writer and next load reads the true version', async sub => {
      const a = await identity();
      const committedThenLost: typeof db = { ...db, async transaction(operation, options) {
        await db.transaction(operation, options);
        throw new DatabaseError('POSITION_COMMIT_UNKNOWN');
      } };
      const f = await fixture(sub, { persistence: {
        write: createCharacterRepository(committedThenLost).savePosition, intervalMs: 200,
      } });
      const token = await a.token();
      const socket = f.connect();
      await socket.opened;
      await socket.auth(token);
      await socket.join();
      await until(async () => f.server.readResources().persistenceQuarantined === 1 ? true : undefined);
      const persisted = (await createCharacterRepository(db).findByOwner(a.characterId, a.accountId))!;
      assert.equal(persisted.version, 1);
      socket.socket.close();
      await socket.closed;
      const fresh = f.connect();
      await fresh.opened;
      await fresh.auth(token);
      const joined = await fresh.join(false);
      const snapshot = await fresh.snapshot(frame => frame.players.some(player => player.id === joined.playerId));
      const player = snapshot.players.find(player => player.id === joined.playerId)!;
      assert.deepEqual([player.x, player.y], [persisted.saved_x, persisted.saved_y]);
    });

    await t.test('final projection freezes at retention expiry behind an older in-flight autosave', async sub => {
      const a = await identity();
      const repository = createCharacterRepository(db);
      await db.query('UPDATE characters SET saved_x=320, saved_y=360 WHERE id=$1', [a.characterId]);
      const entered = deferred();
      const release = deferred();
      const captures: { x: number; expectedVersion: number }[] = [];
      let clock = 0;
      const f = await fixture(sub, {
        retention: { now: () => clock, graceMs: 120, hardLimitMs: 200, quietMs: 50 },
        persistence: { intervalMs: 300, async write(input, signal) {
          if (input.id === a.characterId) captures.push(input);
          if (input.id === a.characterId && captures.length === 1) {
            entered.resolve();
            await release.promise;
          }
          return repository.savePosition(input, signal);
        } },
      });
      try {
        const viewer = await identity();
        const p = f.connect();
        await p.opened;
        const token = await a.token();
        await p.auth(token);
        const first = await p.join();
        p.send('input', movement(0));
        await entered.promise;
        p.send('input', movement(1));
        await p.snapshot(frame => frame.players.some(player => player.id === first.playerId && player.x > captures[0].x + 20));
        p.send('input', { ...movement(2), move: { x: 0, y: 0 } });
        const observer = f.connect();
        await observer.opened;
        await observer.auth(await viewer.token());
        await observer.join();
        const final = await settledPosition(p, first.playerId, 2);
        p.socket.close();
        await p.closed;
        await until(async () => f.server.readResources().retainedEntities === 1 ? true : undefined);
        clock = 120;
        await observer.snapshot(frame => frame.players.every(player => player.id !== first.playerId));
        assert.equal(f.server.readResources().persistenceFinalizing, 1);
        const blocked = f.connect();
        await blocked.opened;
        await blocked.auth(token);
        blocked.select();
        await blocked.next('error', 'CHARACTER_SAVE_PENDING');
        assert.equal(await blocked.closed, 1013);
        release.resolve();
        await until(async () => f.server.readResources().persistenceFinalizing === 0 ? true : undefined);
        const committed = (await repository.findByOwner(a.characterId, a.accountId))!;
        assert.deepEqual([committed.saved_x, committed.saved_y, committed.version], [final.x, final.y, 2]);
        assert.deepEqual(captures.map(item => item.expectedVersion), [0, 1]);
        const fresh = f.connect();
        await fresh.opened;
        await fresh.auth(token);
        const joined = await fresh.join();
        assert.equal(joined.admission, 'fresh');
        assert.notEqual(joined.playerId, first.playerId);
        await fresh.snapshot(frame => frame.players.some(player => player.id === joined.playerId && player.x === final.x));
      } finally { release.resolve(); }
    });

    await t.test('server-owned final saves remain valid after logout, revoke, deactivation and lease expiry', async sub => {
      const repository = createCharacterRepository(db);
      let leaseFault = false;
      const f = await fixture(sub, {
        retention: { graceMs: 100, hardLimitMs: 180, quietMs: 50 }, recheckMs: 100, leaseMs: 450,
        override: service => ({ ...service, batch: (...args) => leaseFault ? Promise.reject(new DatabaseError('ECONNREFUSED')) : service.batch(...args) }),
        persistence: { write: repository.savePosition, recover: repository.recoverPosition },
      });
      for (const reason of ['logout', 'revoke', 'account', 'lease']) {
        const a = await identity();
        const token = await a.token();
        const p = f.connect();
        await p.opened;
        await p.auth(token);
        const joined = await p.join();
        p.send('input', movement(0));
        await p.snapshot(frame => frame.players.some(player => player.id === joined.playerId && player.x > 340));
        if (reason === 'logout') assert.equal((await f.logout(token)).status, 204);
        if (reason === 'revoke') await sessions.revoke(a.sessionId, a.accountId);
        if (reason === 'account') await db.query("UPDATE accounts SET status='DISABLED' WHERE id=$1", [a.accountId]);
        if (reason === 'lease') leaseFault = true;
        if (reason === 'lease') await p.next('error', 'AUTH_UNAVAILABLE');
        else await p.next('auth_revoked');
        assert.equal(await p.closed, reason === 'lease' ? 1013 : 4401);
        const row = await until(async () => {
          const saved = await repository.findByOwner(a.characterId, a.accountId);
          return saved?.version === 1 ? saved : undefined;
        });
        assert(row.saved_x > 340, reason);
      }
    });

    await t.test('shutdown drains an in-flight PostgreSQL autosave before writing the frozen projection', async sub => {
      const a = await identity();
      const repository = createCharacterRepository(db);
      const executing = deferred();
      const release = deferred();
      const f = await fixture(sub, { persistence: {
        intervalMs: 300, async write(input, signal) {
          if (input.expectedVersion !== 0) return repository.savePosition(input, signal);
          return db.transaction(async client => {
            const result = await repository.updatePosition(input, client);
            executing.resolve();
            await release.promise;
            return result;
          }, { signal, uncertainCommitCode: 'POSITION_COMMIT_UNKNOWN', background: true });
        },
      } });
      try {
        const p = f.connect();
        await p.opened;
        await p.auth(await a.token());
        const joined = await p.join();
        p.send('input', movement(0));
        await executing.promise;
        await p.snapshot(frame => frame.players.some(player => player.x > 425));
        p.send('input', { ...movement(1), move: { x: 0, y: 0 } });
        const final = await settledPosition(p, joined.playerId, 1);
        const closing = f.server.close();
        assert.equal(f.server.close(), closing);
        await p.closed;
        assert.equal(f.server.readResources().players, 0);
        assert.equal(f.server.readResources().persistenceActive, 1);
        release.resolve();
        await closing;
        const saved = (await repository.findByOwner(a.characterId, a.accountId))!;
        assert.deepEqual([saved.saved_x, saved.saved_y, saved.version], [final.x, final.y, 2]);
        assert.deepEqual(f.server.readShutdownPersistence(), { dirty: 1, confirmed: 1, equivalent: 0, unresolved: 0 });
      } finally { release.resolve(); }
    });

    await t.test('finalization deadline cancels a blocked SQL write and fresh admission reads the committed row', async sub => {
      const a = await identity();
      const repository = createCharacterRepository(db);
      await db.query('UPDATE characters SET saved_x=320, saved_y=360 WHERE id=$1', [a.characterId]);
      const locked = deferred();
      const unlock = deferred();
      const started = deferred();
      const failures: string[] = [];
      const f = await fixture(sub, { persistence: {
        finalizationMs: 180,
        async write(input, signal) {
          started.resolve();
          return repository.savePosition(input, signal);
        },
        onFinalFailure: outcome => failures.push(outcome),
      } });
      const p = f.connect();
      await p.opened;
      const token = await a.token();
      await p.auth(token);
      await p.join();
      p.send('input', movement(0));
      await p.snapshot(frame => frame.players.some(player => player.x > 340));
      const holding = db.transaction(async client => {
        await client.query('SELECT id FROM characters WHERE id=$1 FOR UPDATE', [a.characterId]);
        locked.resolve();
        await unlock.promise;
      });
      try {
        await locked.promise;
        p.socket.close();
        await p.closed;
        await started.promise;
        await until(async () => failures.length && f.server.readResources().persistenceActive === 0 ? true : undefined);
        assert.deepEqual(failures, ['deadline']);
      } finally { unlock.resolve(); await holding; }
      const fresh = f.connect();
      await fresh.opened;
      await fresh.auth(token);
      const joined = await fresh.join();
      assert.equal(joined.admission, 'fresh');
      await fresh.snapshot(frame => frame.players.some(player => player.id === joined.playerId && player.x === 320));
      assert.equal((await repository.findByOwner(a.characterId, a.accountId))!.version, 0);
    });

    await t.test('real PostgreSQL recovery distinguishes dropped COMMIT request and dropped reply without replay', async sub => {
      const endpoint = new URL(dbConfig.connectionString);
      const sockets = new Set<Socket>();
      let dropped = false;
      let drop: 'request' | 'reply' = 'reply';
      const relay = createServer(front => {
        const back = connect(Number(endpoint.port || 5432), endpoint.hostname.replace(/^\[|\]$/g, ''));
        for (const socket of [front, back]) {
          sockets.add(socket);
          socket.on('error', () => socket.destroy());
          socket.once('close', () => {
            sockets.delete(socket);
            (socket === front ? back : front).destroy();
          });
        }
        function forward(source: Socket, destination: Socket, direction: 'request' | 'reply', type: number) {
          let startup = direction === 'request';
          let buffer = Buffer.alloc(0);
          source.on('data', data => {
            buffer = Buffer.concat([buffer, data]);
            while (buffer.length >= (startup ? 4 : 5)) {
              const size = startup ? buffer.readUInt32BE(0) : buffer.readUInt32BE(1) + 1;
              if (buffer.length < size) return;
              const message = buffer.subarray(0, size);
              buffer = buffer.subarray(size);
              if (!startup && drop === direction && !dropped && message[0] === type &&
                  message.subarray(5).equals(Buffer.from('COMMIT\0'))) {
                dropped = true;
                front.destroy();
                return;
              }
              startup = false;
              destination.write(message);
            }
          });
        }
        forward(front, back, 'request', 81);
        forward(back, front, 'reply', 67);
      });
      relay.listen(0, '127.0.0.1');
      await once(relay, 'listening');
      const target = new URL(endpoint);
      target.hostname = '127.0.0.1';
      target.port = String((relay.address() as { port: number }).port);
      const pool = createDatabase({ ...dbConfig, connectionString: target.href }, schema);
      sub.after(async () => {
        await pool.close();
        for (const socket of sockets) socket.destroy();
        await new Promise<void>(resolve => relay.close(() => resolve()));
      });
      const repository = createCharacterRepository(pool);
      for (const boundary of ['reply', 'request'] as const) {
        drop = boundary;
        dropped = false;
        const a = await identity();
        const writeErrors: string[] = [];
        const outcomes: string[] = [];
        const f = await fixture(sub, { persistence: {
          async write(input, signal) {
            try { return await repository.savePosition(input, signal); }
            catch (error) {
              writeErrors.push((error as DatabaseError).code);
              throw error;
            }
          },
          onFinalFailure: outcome => outcomes.push(outcome),
          recover: repository.recoverPosition,
        } });
        const p = f.connect();
        await p.opened;
        await p.auth(await a.token());
        await p.join();
        p.send('input', movement(0));
        await p.snapshot(frame => frame.players.some(player => player.x > 340));
        await f.server.close();
        assert(dropped);
        assert.deepEqual(writeErrors, ['POSITION_COMMIT_UNKNOWN']);
        const committed = boundary === 'reply';
        assert.deepEqual(outcomes, committed ? [] : ['recovery_different']);
        assert.deepEqual(f.server.readShutdownPersistence(), {
          dirty: 1, confirmed: 0, equivalent: +committed, unresolved: +!committed,
        });
        const row = (await createCharacterRepository(db).findByOwner(a.characterId, a.accountId))!;
        assert.equal(row.version, +committed);
        assert(committed ? row.saved_x > 340 : row.saved_x === 0);
        assert.equal(f.server.readResources().persistenceFinalizing, 0);
      }
    });

    await t.test('backend process drains active and retained dirty positions and restarts from committed rows', async sub => {
      const repository = createCharacterRepository(db);
      const a = await identity();
      const b = await identity();
      const outsider = await identity();
      await db.query('UPDATE characters SET saved_x=320, saved_y=360 WHERE id IN ($1,$2)', [a.characterId, b.characterId]);
      const reservation = createServer();
      reservation.listen(0, '127.0.0.1');
      await once(reservation, 'listening');
      const port = (reservation.address() as { port: number }).port;
      await new Promise<void>(resolve => reservation.close(() => resolve()));
      let child: ChildProcess | undefined;
      let exited: Promise<[number | null, NodeJS.Signals | null]>;
      let output = '';
      async function boot() {
        output = '';
        child = fork('src/server/index.ts', ['--test-schema=' + schema], {
          silent: true, windowsHide: true, execArgv: [],
          env: {
            ...process.env, AUTH_ENABLED: 'true', AUTH_COOKIE_SECURE: 'false', AUTH_ALLOWED_ORIGIN: origin,
            JWT_SECRET: cfg.secret.toString('base64url'), JWT_ISSUER: cfg.issuer, JWT_AUDIENCE: cfg.audience,
            WQL_SERVER_HOST: '127.0.0.1', WQL_SERVER_PORT: String(port), CHARACTER_PROFILE: 'development',
            DB_STATEMENT_TIMEOUT_MS: '5000',
            CHARACTER_GRACE_MS: '2000', CHARACTER_COMBAT_LIMIT_MS: '3000', CHARACTER_COMBAT_QUIET_MS: '500',
          },
        });
        child.stdout!.setEncoding('utf8').on('data', data => { output += data; });
        child.stderr!.resume();
        exited = once(child, 'exit') as typeof exited;
        await until(async () => output.includes('Game server listening') ? true : undefined);
      }
      async function waitExit() {
        const timer = new AbortController();
        try {
          return await Promise.race([
            exited,
            delay(12_000, undefined, { signal: timer.signal }).then(() => { throw new Error('Backend exit deadline exceeded'); }),
          ]);
        } finally { timer.abort(); }
      }
      async function stop(graceful: boolean, expectedCode = 0) {
        if (graceful) child?.disconnect();
        else child?.kill('SIGKILL');
        const [code, signal] = await waitExit();
        if (!graceful) {
          assert(signal === 'SIGKILL' || (code !== null && code !== 0));
          return;
        }
        assert.equal(code, expectedCode);
        const report = await until(async () => output.split(/\r?\n/).slice(0, -1)
          .find(line => line.includes('"event":"game_server_shutdown"')));
        const parsed = JSON.parse(report);
        assert.deepEqual(parsed.database, { admitted: 0, connections: 0, idle: 0, waiting: 0 });
        assert.equal(parsed.resources.players, 0);
        return parsed.persistence;
      }
      sub.after(async () => {
        if (child && child.exitCode === null && child.signalCode === null) {
          child.kill();
          await waitExit();
        }
      });
      async function join(who: Awaited<ReturnType<typeof identity>>, ack = true) {
        const p = peer(port, AUTH_COMPACT_PROTOCOL, roster);
        await p.opened;
        await p.auth(await who.token());
        const result = await p.join(ack);
        assert.equal(result.admission, 'fresh');
        return { p, ...result };
      }
      async function move(p: ReturnType<typeof peer>, playerId: string, x: number, seq = 0) {
        p.clearMessages();
        p.send('input', movement(seq));
        await p.snapshot(frame => frame.players.some(player => player.id === playerId && player.x > x + 16));
        p.send('input', { ...movement(seq + 1), move: { x: 0, y: 0 } });
        return settledPosition(p, playerId, seq + 1);
      }

      await boot();
      const first = await join(a);
      await move(first.p, first.playerId, 320);
      await stop(false);
      assert.equal((await repository.findByOwner(a.characterId, a.accountId))!.version, 0);

      await boot();
      const active = await join(a, false);
      assert.notEqual(active.playerId, first.playerId);
      await active.p.snapshot(frame => frame.players.some(player => player.id === active.playerId && player.x === 320));
      active.p.send('input', movement(0));
      await active.p.next('error', 'SYNC_REQUIRED');
      active.p.send('sync_ack', { tick: active.tick, syncId: active.syncId });
      const retained = await join(b);
      const aFinal = await move(active.p, active.playerId, 320);
      const bFinal = await move(retained.p, retained.playerId, 320);
      retained.p.socket.close();
      await retained.p.closed;
      assert.deepEqual(await stop(true), { dirty: 2, confirmed: 2, equivalent: 0, unresolved: 0 });
      for (const [who, final] of [[a, aFinal], [b, bFinal]] as const) {
        const row = (await repository.findByOwner(who.characterId, who.accountId))!;
        assert.deepEqual([row.saved_x, row.saved_y, row.version], [final.x, final.y, 1]);
      }

      await boot();
      const foreign = peer(port, AUTH_COMPACT_PROTOCOL, roster);
      await foreign.opened;
      await foreign.auth(await outsider.token());
      foreign.select(a.characterId);
      await foreign.next('error', 'CHARACTER_NOT_FOUND');
      const restored = await join(a);
      await restored.p.snapshot(frame => frame.players.some(player => player.id === restored.playerId && player.x === aFinal.x));
      assert.notEqual(restored.playerId, active.playerId);
      const checkpoint = await move(restored.p, restored.playerId, aFinal.x);
      // Slot zero's first staggered autosave is due at 15 seconds after ACK.
      const untilAutosave = performance.now() + 18_000;
      while ((await repository.findByOwner(a.characterId, a.accountId))!.version === 1) {
        assert(performance.now() < untilAutosave, 'Expected confirmed autosave before abrupt exit');
        await delay(100);
      }
      await move(restored.p, restored.playerId, checkpoint.x, 2);
      await stop(false);
      await boot();
      const recovered = await join(a);
      assert.notEqual(recovered.playerId, restored.playerId);
      await recovered.p.snapshot(frame => frame.players.some(player => player.id === recovered.playerId && player.x === checkpoint.x));
      const row = (await repository.findByOwner(a.characterId, a.accountId))!;
      assert.deepEqual([row.saved_x, row.saved_y, row.version], [checkpoint.x, checkpoint.y, 2]);
      await move(recovered.p, recovered.playerId, checkpoint.x);
      const lockPool = createDatabase({ ...dbConfig, statementTimeoutMillis: 10_000 }, schema);
      const locked = deferred();
      const unlock = deferred();
      const holding = lockPool.transaction(async client => {
        await client.query('SELECT id FROM characters WHERE id=$1 FOR UPDATE', [a.characterId]);
        locked.resolve();
        await unlock.promise;
      });
      try {
        await Promise.race([locked.promise, holding]);
        const started = performance.now();
        assert.deepEqual(await stop(true, 1), { dirty: 1, confirmed: 0, equivalent: 0, unresolved: 1 });
        const elapsed = performance.now() - started;
        assert(elapsed >= 9500 && elapsed <= 10_250, `Shutdown deadline: ${elapsed}ms`);
      } finally {
        unlock.resolve();
        await holding;
        await lockPool.close();
      }
      assert.equal((await repository.findByOwner(a.characterId, a.accountId))!.version, 2);
    });

    await t.test('JOIN waits for a PostgreSQL row writer before reading its committed snapshot', async sub => {
      const a = await identity();
      const selected = deferred();
      const staged = deferred();
      const commit = deferred();
      const f = await fixture(sub, { select: select => async (identity, id) => {
        selected.resolve();
        return select(identity, id);
      } });
      const p = f.connect();
      await p.opened;
      await p.auth(await a.token());
      const transaction = db.transaction(async client => {
        await client.query('UPDATE characters SET saved_x = $1, saved_y = $2, version = 1 WHERE id = $3',
          [697, 311, a.characterId]);
        staged.resolve();
        await commit.promise;
      });
      try {
        await staged.promise;
        p.select();
        await selected.promise;
        await delay(60);
        assert.equal(f.server.readResources().players, 0);
      } finally {
        commit.resolve();
        await transaction;
      }
      const welcome = readObject(await p.next('welcome'))!;
      const snapshot = await p.snapshot(frame => frame.players.some(player => player.id === welcome.playerId));
      assert.deepEqual([snapshot.players[0].x, snapshot.players[0].y], [697, 311]);
    });

    await t.test('real pool saturation and PostgreSQL statement timeout allow a later bounded save retry', async sub => {
      const pool = createDatabase({ ...dbConfig, max: 1, queueMax: 0, statementTimeoutMillis: 420 }, schema);
      sub.after(() => pool.close());
      const writer = createCharacterRepository(pool);
      for (const mode of ['busy', 'timeout']) {
        const a = await identity();
        const errors: string[] = [];
        const f = await fixture(sub, { persistence: { intervalMs: 200, write: async input => {
          try { return await writer.savePosition(input); }
          catch (error) {
            if (error instanceof DatabaseError) errors.push(error.code);
            throw error;
          }
        } } });
        const p = f.connect();
        await p.opened;
        await p.auth(await a.token());
        const joined = await p.join(false);
        const locked = deferred();
        const unlock = deferred();
        const held = mode === 'busy' ? pool.transaction(async () => {
          locked.resolve();
          await unlock.promise;
        }) : db.transaction(async client => {
          await client.query('LOCK TABLE characters IN ACCESS EXCLUSIVE MODE');
          locked.resolve();
          await unlock.promise;
        });
        try {
          await locked.promise;
          p.send('sync_ack', { tick: joined.tick, syncId: joined.syncId });
          await until(async () => errors[0]);
          assert.deepEqual(errors, [mode === 'busy' ? 'DB_BUSY' : '57014']);
        } finally {
          unlock.resolve();
          await held;
        }
        await until(async () => {
          const row = await createCharacterRepository(db).findByOwner(a.characterId, a.accountId);
          return row?.version === 1 ? row : undefined;
        });
        assert.equal(f.server.readResources().persistenceQuarantined, 0);
        await f.server.close();
      }
    });

    await t.test('a JOIN projection cannot outlive an intervening controller generation', async sub => {
      const a = await identity();
      const repository = createCharacterRepository(db);
      const loaded = deferred();
      const release = deferred();
      let calls = 0;
      const f = await fixture(sub, {
        persistence: { write: repository.savePosition, intervalMs: 200 },
        select: select => async (identity, id) => {
          const character = await select(identity, id);
          if (++calls === 1) {
            loaded.resolve();
            await release.promise;
          }
          return character;
        },
      });
      try {
        const token = await a.token();
        const late = f.connect();
        await late.opened;
        await late.auth(token);
        late.select();
        await loaded.promise;
        const winner = f.connect();
        await winner.opened;
        await winner.auth(token);
        await winner.join();
        await until(async () => {
          const row = await repository.findByOwner(a.characterId, a.accountId);
          return row?.version === 1 ? true : undefined;
        });
        winner.socket.close();
        await winner.closed;
        await until(async () => f.server.readResources().persistenceOwners === 0 ? true : undefined);
        release.resolve();
        await late.next('error', 'CONTROLLER_EXISTS');
        assert.equal(await late.closed, 1013);
        assert.equal(f.server.readResources().players, 0);
      } finally {
        release.resolve();
        await f.server.close();
      }
    });

    await t.test('Origin, supported protocol and strict pre-auth/input synchronization gates', async sub => {
      const f = await fixture(sub);
      for (const protocol of [PVP_SUBPROTOCOL, COMPACT_SUBPROTOCOL, 'unsupported', 'ggd-auth-v1-legacy', 'ggd-auth-v1-compact-1']) {
        assert.equal(await postUpgrade(f.server.port, protocol, origin), 426);
      }
      assert.equal(await postUpgrade(f.server.port, AUTH_COMPACT_PROTOCOL), 403);
      assert.equal(await postUpgrade(f.server.port, AUTH_COMPACT_PROTOCOL, 'http://localhost:5173'), 403);
      assert.equal(await postUpgrade(f.server.port, AUTH_COMPACT_PROTOCOL, origin, '/'), 404);
      const a = await identity();
      const p = f.connect(AUTH_LEGACY_PROTOCOL);
      await p.opened;
      p.send('auth');
      await p.next('error', 'INVALID_AUTH_MESSAGE');
      p.send('join');
      await p.next('error', 'CHARACTER_REQUIRED');
      p.select(a.characterId);
      await p.next('error', 'AUTH_REQUIRED');
      p.send('input', movement(0));
      await p.next('error', 'AUTH_JOIN_REQUIRED');
      assert.equal(f.server.readResources().players, 0);
      const token = await a.token();
      p.send('auth', { accessToken: token, accountId: a.accountId, sessionId: a.sessionId });
      await p.next('error', 'INVALID_AUTH_MESSAGE');
      await p.auth(token);
      p.send('join');
      await p.next('error', 'CHARACTER_REQUIRED');
      p.select('invalid');
      await p.next('error', 'INVALID_CHARACTER_JOIN');
      assert.equal(f.server.readResources().players, 0);
      p.send('input', movement(0));
      await p.next('error', 'AUTH_JOIN_REQUIRED');
      const { playerId, tick, syncId } = await p.join(false);
      p.select();
      await p.next('error', 'ALREADY_JOINED');
      p.send('input', movement(0));
      await p.next('error', 'SYNC_REQUIRED');
      p.send('sync_ack', { tick, syncId: randomUUID() });
      await p.next('error', 'INVALID_SYNC');
      const initial = await p.snapshot(frame => frame.players.some(player => player.id === playerId && player.lastProcessedSeq === -1));
      const serialized = JSON.stringify(initial);
      assert(!serialized.includes(a.accountId) && !serialized.includes(a.sessionId) && !serialized.includes(a.characterId));
      p.send('sync_ack', { tick, syncId });
      p.send('input', movement(0));
      await p.snapshot(frame => frame.players.some(player => player.id === playerId && player.lastProcessedSeq === 0));
      assert(f.logs.every(message => !message.includes(token) && !message.includes(a.sessionId)));
    });

    await t.test('invalid signatures, issuer/audience, session ownership, expiry, revocation and oversized auth', async sub => {
      const f = await fixture(sub);
      const a = await identity();
      const b = await identity();
      const invalid = [
        (await createAccessTokens({ ...cfg, secret: randomBytes(32) }).issue(a.accountId, a.sessionId, credentialsDeadline())).accessToken,
        (await createAccessTokens({ ...cfg, issuer: 'other' }).issue(a.accountId, a.sessionId, credentialsDeadline())).accessToken,
        (await createAccessTokens({ ...cfg, audience: 'other' }).issue(a.accountId, a.sessionId, credentialsDeadline())).accessToken,
        (await issuer.issue(b.accountId, a.sessionId, credentialsDeadline())).accessToken,
        await a.token(new Date(Date.now() - 1000)),
      ];
      const revoked = await identity();
      await sessions.revoke(revoked.sessionId, revoked.accountId);
      invalid.push(await revoked.token());
      await db.query("UPDATE accounts SET status='DISABLED' WHERE id=$1", [b.accountId]);
      invalid.push(await b.token());
      for (const token of invalid) {
        const p = f.connect();
        await p.opened;
        p.send('auth', { accessToken: token });
        await p.next('error', 'AUTH_INVALID');
        assert.equal(await p.closed, 4401);
      }
      const oversized = f.connect();
      await oversized.opened;
      oversized.send('auth', { accessToken: 'a'.repeat(2400) });
      assert.equal(await oversized.closed, 1009);
      assert.equal(f.server.readResources().players, 0);
    });

    await t.test('single controller across sessions, renewal preserves combat and logout revokes only its binding', async sub => {
      const f = await fixture(sub);
      const a = await identity();
      const b = await identity(a.accountId);
      const other = await identity();
      const p = f.connect();
      const duplicate = f.connect();
      const observer = f.connect(AUTH_LEGACY_PROTOCOL);
      await Promise.all([p.opened, duplicate.opened, observer.opened]);
      const old = await a.token(new Date(Date.now() + 30_000));
      await Promise.all([p.auth(old), duplicate.auth(await b.token()), observer.auth(await other.token())]);
      p.select();
      const { playerId } = readObject(await p.next('welcome'))!;
      duplicate.select(await seedCharacter(a.accountId, `other_${uuid().slice(0, 20)}`));
      const sync = readObject(await p.next('initial_sync'))!;
      p.send('sync_ack', { tick: sync.tick, syncId: sync.syncId });
      await duplicate.next('error', 'CONTROLLER_EXISTS');
      await duplicate.closed;
      await observer.join();
      p.send('auth_renew', { accessToken: await a.token(new Date(Date.now() + 20_000)) });
      await p.next('error', 'AUTH_STALE');
      await delay(1050);
      p.send('input', { ...movement(8), action: { id: 0, type: 'DASH' } });
      const before = await p.snapshot(frame => frame.players.some(player => player.id === playerId && player.dashing));
      const next = await a.token();
      p.send('auth_renew', { accessToken: next });
      p.send('auth_renew', { accessToken: next });
      await p.next('error', 'AUTH_PENDING');
      await p.next('auth_renew_result');
      const after = await p.snapshot(frame => frame.tick > before.tick &&
        frame.players.some(player => player.id === playerId && player.lastProcessedSeq === 8 && player.dashing));
      assert.equal(after.players.find(player => player.id === playerId)?.hp, before.players.find(player => player.id === playerId)?.hp);
      p.send('input', { ...movement(9), action: { id: 1, type: 'SKILL_2' } });
      assert.equal((await f.logout(next)).status, 204);
      await p.next('auth_revoked');
      assert.equal(await p.closed, 4401);
      await observer.snapshot(frame => frame.players.length === 1 && frame.projectiles?.every(shot => shot.ownerId !== playerId) !== false);
      const protectedOther = await fetch(`http://127.0.0.1:${f.server.port}/api/auth/session`, {
        headers: { Authorization: `Bearer ${await b.token()}` },
      });
      assert.equal(protectedOther.status, 200);
      const renewed = f.connect();
      await renewed.opened;
      await renewed.auth(await b.token());
      assert.notEqual((await renewed.join()).playerId, playerId);
    });

    await t.test('renewal rejects expired, different account and different session credentials', async sub => {
      const f = await fixture(sub);
      const a = await identity();
      const sameAccount = await identity(a.accountId);
      const different = await identity();
      for (const token of [await a.token(new Date(Date.now() - 1000)), await sameAccount.token(), await different.token()]) {
        const p = f.connect();
        await p.opened;
        await p.auth(await a.token());
        await p.join();
        p.send('auth_renew', { accessToken: token });
        await p.next('error', 'AUTH_INVALID');
        assert.equal(await p.closed, 4401);
        assert.equal(f.server.readResources().authControllers, 0);
      }
    });

    await t.test('a late SQL result cannot restore AUTH or renewal after logout, transport close or expiry', async sub => {
      let gate: { entered: ReturnType<typeof deferred>; release: ReturnType<typeof deferred> } | undefined;
      const f = await fixture(sub, { override: service => ({
        ...service, async validate(who) {
          const result = await service.validate(who);
          const hold = gate;
          if (hold) { hold.entered.resolve(); await hold.release.promise; }
          return result;
        },
      }) });
      const hold = () => (gate = { entered: deferred(), release: deferred() });
      async function drained() {
        for (let i = 0; i < 40 && f.server.readResources().authJobs; i++) await delay(10);
        assert.equal(f.server.readResources().authJobs, 0);
      }

      const a = await identity();
      const token = await a.token();
      const pending = f.connect();
      await pending.opened;
      let g = hold();
      pending.send('auth', { accessToken: token });
      pending.send('auth', { accessToken: token });
      await pending.next('error', 'AUTH_PENDING');
      await g.entered.promise;
      assert.equal((await f.logout(token)).status, 204);
      await pending.next('auth_revoked');
      g.release.resolve();
      await pending.closed;
      gate = undefined;
      await drained();
      assert.equal(f.server.readResources().players, 0);

      const b = await identity();
      const p = f.connect();
      await p.opened;
      await p.auth(await b.token(new Date(Date.now() + 2300)));
      await p.join();
      g = hold();
      p.send('auth_renew', { accessToken: await b.token() });
      await g.entered.promise;
      await p.next('auth_expired');
      assert.equal(await p.closed, 4401);
      g.release.resolve();
      gate = undefined;
      await drained();

      for (const mode of ['disconnect', 'logout', 'shutdown']) {
        const c = await identity();
        const socket = f.connect();
        await socket.opened;
        const access = await c.token(new Date(Date.now() + 32_000));
        if (mode === 'logout') { await socket.auth(access); await socket.join(); }
        g = hold();
        socket.send(mode === 'logout' ? 'auth_renew' : 'auth', { accessToken: mode === 'logout' ? await c.token() : access });
        await g.entered.promise;
        if (mode === 'disconnect') socket.socket.close();
        if (mode === 'logout') assert.equal((await f.logout(access)).status, 204);
        if (mode === 'shutdown') await f.server.close();
        await socket.closed;
        g.release.resolve();
        gate = undefined;
        await drained();
        assert.equal(f.server.readResources().authConnections, 0);
      }
    });

    await t.test('external session/account changes and shared database failure fail closed', async sub => {
      const pool = createDatabase(dbConfig, schema);
      sub.after(() => pool.close());
      const f = await fixture(sub, { pool, recheckMs: 160, leaseMs: 600 });
      for (const account of [false, true]) {
        const a = await identity();
        const p = f.connect();
        await p.opened;
        await p.auth(await a.token());
        await p.join();
        if (account) await db.query("UPDATE accounts SET status='DISABLED' WHERE id=$1", [a.accountId]);
        else await sessions.revoke(a.sessionId, a.accountId);
        await p.next('auth_revoked');
        assert.equal(await p.closed, 4401);
      }
      const a = await identity();
      const p = f.connect();
      await p.opened;
      await p.auth(await a.token());
      await p.join();
      const started = performance.now();
      await pool.close();
      const newSocket = f.connect();
      await newSocket.opened;
      newSocket.send('auth', { accessToken: await a.token() });
      await newSocket.next('error', 'AUTH_UNAVAILABLE');
      await p.next('error', 'AUTH_UNAVAILABLE');
      assert.equal(await p.closed, 1013);
      assert(performance.now() - started < 950);
      assert.equal(f.server.readResources().players, 0);
    });

    await t.test('cross-account selection and stale admission cannot publish a runtime player', async sub => {
      for (const mode of ['disconnect', 'logout', 'expiry', 'lease', 'shutdown']) {
        const a = await identity();
        const b = await identity();
        const started = deferred();
        const release = deferred();
        const completed = deferred();
        const f = await fixture(sub, {
          ...(mode === 'lease' ? {
            recheckMs: 100, leaseMs: 650,
            override: (service: SessionAuthorization) => ({ ...service, batch: async () => { throw Error('DB unavailable'); } }),
          } : {}),
          select: select => async (access, id) => {
            const character = await select(access, id);
            started.resolve();
            await release.promise;
            completed.resolve();
            return character;
          },
        });
        const p = f.connect();
        try {
          await p.opened;
          const token = await a.token(mode === 'expiry' ? new Date(Date.now() + 2300) : undefined);
          await p.auth(token);
          p.select(b.characterId);
          await p.next('error', 'CHARACTER_NOT_FOUND');
          p.select();
          await started.promise;
          p.select();
          await p.next('error', 'JOIN_PENDING');
          assert.equal(f.server.readResources().players, 0);
          if (mode === 'disconnect') p.socket.close();
          if (mode === 'logout') assert.equal((await f.logout(token)).status, 204);
          if (mode === 'expiry') await p.next('auth_expired');
          if (mode === 'lease') await p.next('error', 'AUTH_UNAVAILABLE');
          if (mode === 'shutdown') await f.server.close();
          await p.closed;
          release.resolve();
          await completed.promise;
          await delay(30);
          assert.equal(f.server.readResources().players, 0);
          assert.equal(f.server.readResources().authControllers, 0);
          assert.equal(f.server.readResources().characterControllers, 0);
        } finally {
          release.resolve();
          p.socket.terminate();
          await f.server.close();
        }
      }
    });

    await t.test('JOIN rejects incomplete or ineligible data and handles database saturation and timeout', async sub => {
      const a = await identity();
      const pool = createDatabase({ ...dbConfig, max: 1, queueMax: 0, statementTimeoutMillis: 500 }, schema);
      sub.after(() => pool.close());
      const f = await fixture(sub, { pool });
      const first = f.connect();
      await first.opened;
      await first.auth(await a.token());
      const spell = (await catalog.findClassByCode('SPELL_CULTIVATOR'))!;
      await db.query('UPDATE characters SET class_id=$1 WHERE id=$2', [spell.id, a.characterId]);
      first.select();
      await first.next('error', 'CHARACTER_UNAVAILABLE');
      await db.query('UPDATE characters SET class_id=$1 WHERE id=$2', [sword.id, a.characterId]);
      await db.query('DELETE FROM character_stats WHERE character_id=$1', [a.characterId]);
      first.select();
      await first.next('error', 'CHARACTER_UNAVAILABLE');
      const holding = pool.query('SELECT pg_sleep(0.35)');
      try {
        first.select();
        await first.next('error', 'DB_BUSY');
        assert.equal(await first.closed, 1013);
      } finally { await holding; }
      const blocked = f.connect();
      await blocked.opened;
      await blocked.auth(await a.token());
      const locked = deferred();
      const release = deferred();
      const transaction = db.transaction(async client => {
        await client.query('LOCK TABLE characters IN ACCESS EXCLUSIVE MODE');
        locked.resolve();
        await release.promise;
      });
      try {
        await locked.promise;
        blocked.select();
        await blocked.next('error', 'CHARACTER_DB_UNAVAILABLE');
        assert.equal(await blocked.closed, 1013);
      } finally {
        release.resolve();
        await transaction;
      }
      assert.equal(f.server.readResources().players, 0);
      assert.equal(f.server.readResources().characterControllers, 0);
    });

    await t.test('simultaneous joins claim one owner and an old recheck cannot revive it after logout', async sub => {
      const entered = deferred();
      const release = deferred();
      sub.after(() => release.resolve());
      const a = await identity();
      const b = await identity(a.accountId);
      const f = await fixture(sub, { recheckMs: 160, leaseMs: 1500, override: service => ({
        ...service, async batch(identities) {
          const result = await service.batch(identities);
          if (result.has(a.sessionId) || result.has(b.sessionId)) {
            entered.resolve();
            await release.promise;
          }
          return result;
        },
      }) });
      const first = f.connect();
      const second = f.connect();
      await Promise.all([first.opened, second.opened]);
      const firstToken = await a.token();
      const secondToken = await b.token();
      await Promise.all([first.auth(firstToken), second.auth(secondToken)]);
      first.select();
      second.select();
      const winner = await Promise.race([
        first.next('welcome').then(() => ({ p: first, other: second, token: firstToken, spare: secondToken })),
        second.next('welcome').then(() => ({ p: second, other: first, token: secondToken, spare: firstToken })),
      ]);
      const sync = readObject(await winner.p.next('initial_sync'))!;
      winner.p.send('sync_ack', { tick: sync.tick, syncId: sync.syncId });
      await winner.other.next('error', 'CONTROLLER_EXISTS');
      await winner.other.closed;
      assert.equal(f.server.readResources().authControllers, 1);
      await entered.promise;
      assert.equal((await f.logout(winner.token)).status, 204);
      await winner.p.next('auth_revoked');
      await winner.p.closed;
      const reconnect = f.connect();
      await reconnect.opened;
      await reconnect.auth(winner.spare);
      const { playerId } = await reconnect.join();
      release.resolve();
      reconnect.send('input', movement(0));
      await reconnect.snapshot(frame => frame.players.some(p => p.id === playerId && p.lastProcessedSeq === 0));
      assert.equal(f.server.readResources().authControllers, 1);
    });

    await t.test('auth work and pending slots are bounded and idle sockets time out', async sub => {
      const blocked = deferred();
      sub.after(() => blocked.resolve());
      const f = await fixture(sub, { joinTimeoutMs: 1200, override: service => ({
        ...service, async validate(who) { const result = await service.validate(who); await blocked.promise; return result; },
      }) });
      const a = await identity();
      const token = await a.token();
      const peers = Array.from({ length: 64 }, () => f.connect());
      await Promise.all(peers.map(p => p.opened));
      const full = f.connect();
      await full.opened;
      await full.next('error', 'SERVER_FULL');
      assert.equal(await full.closed, 1013);
      for (const p of peers.slice(0, 5)) p.send('auth', { accessToken: token });
      await peers[4].next('error', 'AUTH_BUSY');
      assert.equal(f.server.readResources().authJobs, 4);
      assert.equal(f.server.readResources().players, 0);
      await peers[5].next('error', 'AUTH_TIMEOUT');
      blocked.resolve();
      await Promise.all(peers.map(p => p.closed));
      assert.equal(f.server.readResources().authConnections, 0);
    });

    await t.test('a silent database transport cannot leave authorization or pool shutdown waiting indefinitely', async sub => {
      const target = new URL(dbConfig.connectionString);
      const sockets = new Set<Socket>();
      let forwarding = true;
      const relay = createServer(client => {
        const upstream = connect(Number(target.port || 5432), target.hostname.replace(/^\[|\]$/g, ''));
        for (const socket of [client, upstream]) {
          sockets.add(socket);
          socket.on('error', () => socket.destroy());
          socket.on('close', () => {
            sockets.delete(socket);
            (socket === client ? upstream : client).destroy();
          });
        }
        client.on('data', data => { if (forwarding) upstream.write(data); });
        upstream.on('data', data => { if (forwarding) client.write(data); });
      });
      relay.listen(0, '127.0.0.1');
      await once(relay, 'listening');
      const address = relay.address();
      assert(address && typeof address !== 'string');
      const endpoint = new URL(target);
      endpoint.hostname = '127.0.0.1';
      endpoint.port = String(address.port);
      const stalled = createDatabase({
        ...dbConfig, connectionString: endpoint.href, max: 1, statementTimeoutMillis: 100,
      }, schema);
      sub.after(async () => {
        try { await stalled.close(); } finally {
          for (const socket of sockets) socket.destroy();
          await new Promise<void>(resolve => relay.close(() => resolve()));
        }
      });
      await stalled.query('SELECT 1');
      forwarding = false;
      const pending = stalled.query('SELECT 1');
      const closed = stalled.close();
      const started = performance.now();
      await assert.rejects(pending, { code: 'DATABASE_IO' });
      await closed;
      assert(performance.now() - started < 3000);
      assert.equal(stalled.resources().admitted, 0);
    });
  } finally {
    await db.close();
    await admin.query(`DROP SCHEMA ${quoted} CASCADE`);
  }
});
