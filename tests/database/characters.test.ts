import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { startGameServer } from '../../src/server/GameServer.ts';
import { readAuthConfig } from '../../src/server/auth/config.ts';
import { createAuthHttp } from '../../src/server/auth/http.ts';
import { createAccessTokens } from '../../src/server/auth/tokens.ts';
import { readDatabaseConfig } from '../../src/server/db/config.ts';
import { createDatabase, schemaIdentifier } from '../../src/server/db/database.ts';
import { migrate } from '../../src/server/db/migrations.ts';
import { createAccountRepository, createAuthSessionRepository } from '../../src/server/db/repositories.ts';
import { PLAYER_GROUND_MAX_SPEED } from '../../src/shared/config.ts';
import type { CharacterClass, CharacterDetails, CharacterRealm, CharacterSummary } from '../../src/shared/characters.ts';

const origin = 'http://localhost:5173';
const cfg = readAuthConfig({
  AUTH_ENABLED: 'true', JWT_SECRET: randomBytes(32).toString('base64url'),
  JWT_ISSUER: 'character-test', JWT_AUDIENCE: 'character-test',
  AUTH_ALLOWED_ORIGIN: origin, AUTH_COOKIE_SECURE: 'false',
}, '127.0.0.1')!;

test('protected Character API with real PostgreSQL', { timeout: 30_000 }, async t => {
  const config = readDatabaseConfig(process.env, true);
  const schema = `ggd_char_${randomUUID().replaceAll('-', '')}`;
  const admin = createDatabase(config);
  const db = createDatabase(config, schema);
  let server: Awaited<ReturnType<typeof startGameServer>> | undefined;
  let schemaCreated = false;
  try {
    await admin.query(`CREATE SCHEMA ${schemaIdentifier(schema)}`);
    schemaCreated = true;
    await migrate(db);
    async function start(enabled: boolean) {
      await server?.close();
      const http = await createAuthHttp(db, cfg, { characterProfile: enabled });
      server = await startGameServer({ port: 0, httpListener: http.listener, log() {} });
    }
    async function identity() {
      const username = 'test_' + randomUUID().replaceAll('-', '').slice(0, 16);
      const account = await createAccountRepository(db).create({ username, email: username + '@example.test', passwordHash: 'fixture' });
      const expiresAt = new Date(Date.now() + 3600_000);
      const session = await createAuthSessionRepository(db).create({
        accountId: account.id, expiresAt, refreshTokenHash: randomBytes(32).toString('hex'),
      });
      const { accessToken } = await createAccessTokens(cfg).issue(account.id, session.id, expiresAt);
      return { id: account.id, accessToken };
    }
    async function request(token?: string, path = '', body?: object, requestOrigin = origin) {
      return fetch(`http://127.0.0.1:${server!.port}/api/characters${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body ? { 'Content-Type': 'application/json', Origin: requestOrigin } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(4000),
      });
    }
    async function code(response: Response, status: number, error: string) {
      assert.equal(response.status, status);
      assert.equal(((await response.json()) as { error: string }).error, error);
    }
    async function json<T>(response: Response): Promise<T> { return await response.json() as T; }

    const a = await identity();
    const b = await identity();
    await start(false);
    const disabled = await json<CharacterClass[]>(await request(a.accessToken, '/classes'));
    const classId = disabled.find(item => item.code === 'SWORD_CULTIVATOR')!.id;
    await t.test('protected catalogs and explicit development profile', async () => {
      await code(await request(undefined, '/classes'), 401, 'UNAUTHORIZED');
      assert.deepEqual(disabled.map(item => item.name), ['Kiếm Tu', 'Pháp Tu', 'Trận Sư']);
      assert(disabled.every(item => !item.creationAvailable));
      assert.equal((await request(a.accessToken)).headers.get('Character-Quota'), null);
      await code(await request(a.accessToken, '', { name: 'Vô Danh', classId }), 503, 'CHARACTER_PROFILE_DISABLED');
      await start(true);
      const roster = await request(a.accessToken);
      assert.equal(roster.headers.get('Character-Quota'), '3');
      assert.deepEqual(await roster.json(), []);
      const classes = await json<CharacterClass[]>(await request(a.accessToken, '/classes'));
      assert.deepEqual(classes.filter(item => item.creationAvailable).map(item => item.code),
        ['SWORD_CULTIVATOR', 'SPELL_CULTIVATOR', 'FORMATION_MASTER']);
      const realms = await json<CharacterRealm[]>(await request(a.accessToken, '/realms'));
      assert.deepEqual(realms.map(item => item.name), ['Luyện Khí', 'Trúc Cơ', 'Kim Đan']);
    });

    const name = 'Vô Danh';
    let characterId: string;
    await t.test('atomic creation, exact Origin, normalized name, server stats and scoped DTOs', async () => {
      await code(await request(a.accessToken, '', { name, classId }, 'http://127.0.0.1:5173'), 403, 'INVALID_ORIGIN');
      await code(await request(a.accessToken, '', { name, classId, level: 500 }), 400, 'INVALID_CHARACTER');
      await code(await request(a.accessToken, '', { name: '\ud800ab', classId }), 400, 'INVALID_CHARACTER_NAME');
      await code(await request(a.accessToken, '', { name, classId: 2_147_483_647 }), 400, 'CLASS_UNAVAILABLE');
      const response = await request(a.accessToken, '', { name: ('  ' + name.replace(' ', '  ') + '  ').normalize('NFD'), classId });
      assert.equal(response.status, 201);
      const created = await json<CharacterDetails>(response);
      characterId = created.id;
      assert.equal(created.name, name);
      assert.equal(created.level, 1);
      assert.equal(created.realmStage, 1);
      assert.equal(created.experience, '0');
      assert.deepEqual(created.stats, {
        baseHp: 100, baseMp: 100, baseAttack: 10, baseDefense: 5,
        criticalRate: '0.0000', criticalDamage: '1.500', moveSpeed: PLAYER_GROUND_MAX_SPEED,
      });
      assert(!JSON.stringify(created).includes(a.id));
      await code(await request(b.accessToken, '/' + characterId), 404, 'CHARACTER_NOT_FOUND');
      await code(await request(a.accessToken, '/not-a-uuid'), 404, 'CHARACTER_NOT_FOUND');
      assert.deepEqual(await (await request(b.accessToken)).json(), []);
      await db.query('UPDATE characters SET experience = $1 WHERE id = $2', ['9223372036854775807', characterId]);
      assert.equal((await json<CharacterDetails>(await request(a.accessToken, '/' + characterId))).experience, '9223372036854775807');
      await start(true);
      assert.deepEqual((await json<CharacterSummary[]>(await request(a.accessToken))).map(item => item.id), [characterId]);
      await code(await request(b.accessToken, '', { name: name.normalize('NFD'), classId }), 409, 'CHARACTER_NAME_CONFLICT');
    });

    await t.test('the server chooses each advanced class profile and its persistent Bích Lâm spawn', async () => {
      const fixture = await identity();
      const classes = await json<CharacterClass[]>(await request(fixture.accessToken, '/classes'));
      for (const [school, expected] of [
        ['SPELL_CULTIVATOR', [80, 140, 10, 3, 320]],
        ['FORMATION_MASTER', [125, 110, 8, 8, 300]],
      ] as const) {
        const catalog = classes.find(item => item.code === school)!;
        assert.deepEqual(Object.values(catalog.base!), expected);
        const response = await request(fixture.accessToken, '', { name: catalog.name + ' Thử', classId: catalog.id });
        assert.equal(response.status, 201);
        const saved = await json<CharacterDetails>(response);
        assert.deepEqual([saved.stats.baseHp, saved.stats.baseMp, saved.stats.baseAttack, saved.stats.baseDefense, saved.stats.moveSpeed], expected);
        const { rows: [row] } = await db.query(`SELECT m.code, c.class_id FROM characters c JOIN maps m ON m.id = c.map_id
          WHERE c.id = $1`, [saved.id]);
        assert.deepEqual(row, { code: 'JADE_FOREST', class_id: catalog.id });
      }
    });

    await t.test('concurrent name uniqueness and quota use the same transaction', async () => {
      const c = await identity();
      const duplicate = await Promise.all([request(b.accessToken, '', { name: 'Tên Trùng', classId }),
        request(c.accessToken, '', { name: 'Tên Trùng'.normalize('NFD'), classId })]);
      assert.deepEqual(duplicate.map(item => item.status).sort(), [201, 409]);
      await Promise.all(duplicate.map(item => item.json()));
      const quota = await identity();
      const create = (name: string) => request(quota.accessToken, '', { name, classId });
      for (const names of [['Nhất', 'Nhì'], ['Tam', 'Tứ Tầng']]) {
        const responses = await Promise.all(names.map(create));
        assert.deepEqual(responses.map(item => item.status).sort(), names[0] === 'Nhất' ? [201, 201] : [201, 409]);
        await Promise.all(responses.map(item => item.json()));
      }
      assert.equal((await json<CharacterSummary[]>(await request(quota.accessToken))).length, 3);
    });

    await t.test('invalid reference and invalid statistics leave no partial character', async () => {
      await db.query("UPDATE maps SET is_active = false WHERE code = 'COMBAT_ARENA'");
      await code(await request(b.accessToken, '', { name: 'Arena lỗi', classId }), 503, 'CHARACTER_PROFILE_INVALID');
      await db.query("UPDATE maps SET is_active = true WHERE code = 'COMBAT_ARENA'");
      await db.query(`CREATE FUNCTION invalidate_hp() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN NEW.base_hp := 0; RETURN NEW; END $$`);
      await db.query('CREATE TRIGGER bad_stats BEFORE INSERT ON character_stats FOR EACH ROW EXECUTE FUNCTION invalidate_hp()');
      await code(await request(b.accessToken, '', { name: 'Lỗi Chỉ Số', classId }), 503, 'DATABASE_UNAVAILABLE');
      const { rows } = await db.query("SELECT name FROM characters WHERE name IN ('Arena lỗi', 'Lỗi Chỉ Số')");
      assert.deepEqual(rows, []);
      await db.query('DROP TRIGGER bad_stats ON character_stats');
      const response = await request(b.accessToken, '', { name: 'Lỗi Chỉ Số', classId });
      assert.equal(response.status, 201);
      await response.json();
    });

    await t.test('creation rate is bounded per account and reading stays available', async () => {
      const account = await identity();
      for (let attempt = 0; attempt < 8; attempt++) {
        await code(await request(account.accessToken, '', { name: '!', classId }), 400, 'INVALID_CHARACTER_NAME');
      }
      const limited = await request(account.accessToken, '', { name: 'Tên Hợp Lệ', classId });
      assert.equal(limited.status, 429);
      assert(Number(limited.headers.get('retry-after')) > 0);
      assert.deepEqual(await json<CharacterSummary[]>(await request(account.accessToken)), []);
    });
  } finally {
    await server?.close();
    await db.close();
    if (schemaCreated) await admin.query(`DROP SCHEMA ${schemaIdentifier(schema)} CASCADE`);
    await admin.close();
  }
});
