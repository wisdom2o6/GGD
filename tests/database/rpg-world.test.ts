import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cp, mkdtempDisposable } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCharacterService } from '../../src/server/characters/service.ts';
import { createRewardQueue } from '../../src/server/characters/rewards.ts';
import { readDatabaseConfig } from '../../src/server/db/config.ts';
import { createDatabase, DatabaseError, schemaIdentifier } from '../../src/server/db/database.ts';
import { migrate } from '../../src/server/db/migrations.ts';
import { createAccountRepository, createAuthSessionRepository, createCatalogRepository,
  createCharacterRepository } from '../../src/server/db/repositories.ts';
import { JADE_FOREST } from '../../src/shared/worldMap.ts';

test('RPG migration upgrade, admission validation and atomic rewards in an isolated schema', { timeout: 30_000 }, async t => {
  const config = readDatabaseConfig(process.env, true);
  const schema = 'ggd_rpg_' + randomUUID().replaceAll('-', '');
  const admin = createDatabase(config);
  const db = createDatabase(config, schema);
  let created = false;
  try {
    await admin.query('CREATE SCHEMA ' + schemaIdentifier(schema));
    created = true;
    await using old = await mkdtempDisposable(join(tmpdir(), 'ggd-rpg-six-'));
    await cp(new URL('../../db/migrations/', import.meta.url), old.path, {
      recursive: true, filter: source => !/00[789]_|01[01]_/.test(source),
    });
    assert.equal((await migrate(db, { directory: old.path })).newlyApplied?.length, 6);
    const account = await createAccountRepository(db).create({
      username: 'reward_fixture', email: 'reward_fixture@example.invalid', passwordHash: 'fixture',
    });
    const expiry = new Date(Date.now() + 3600_000);
    const session = await createAuthSessionRepository(db).create({
      accountId: account.id, expiresAt: expiry, refreshTokenHash: randomUUID(),
    });
    const catalog = createCatalogRepository(db);
    const arena = (await catalog.findMapByCode('COMBAT_ARENA'))!;
    const repo = createCharacterRepository(db);
    const oldStats = { base_hp: 130, base_mp: 89, base_attack: 12, base_defense: 9, move_speed: 275, critical_rate: '0.2000' };
    const { character } = await repo.create({ accountId: account.id, classId: 1, realmId: 1, name: 'Kiếm Lâm',
      mapId: arena.id, x: 130, y: 200, stats: oldStats });
    assert.deepEqual((await migrate(db)).newlyApplied, ['007_rpg_world.sql', '008_character_quests.sql', '009_inventory_loot.sql', '010_class_weapons.sql', '011_world_regions.sql']);
    const forest = (await catalog.findMapByCode(JADE_FOREST.code))!;
    assert.deepEqual([forest.id, forest.name, forest.width, forest.height], [JADE_FOREST.id, JADE_FOREST.name, 2400, 2400]);
    const auth = { accountId: account.id, sessionId: session.id, accessExpiresAt: expiry.getTime() };
    const service = createCharacterService(db, {
      identify: async () => auth,
      validate: async () => ({ ...auth, username: account.username, expiresAt: expiry }),
      batch: async () => new Map([[session.id, expiry]]),
    });

    await t.test('existing character projects validated stats; forest visit keeps arena ownership', async () => {
      const ordinary = await service.select(auth, character.id);
      assert.deepEqual(ordinary.position, { x: 130, y: 200 });
      assert.equal(ordinary.worldVisit, false);
      assert.equal(ordinary.progress?.realm, 'Luyện Khí');
      assert.equal(ordinary.progress?.base.criticalRate, 0.2);
      assert.equal(ordinary.progress?.effective.maxHp, 130);
      assert.equal(ordinary.progress?.effective.maxMp, 89);
      assert.equal(ordinary.progress?.effective.moveSpeed, 275);
      const visit = await service.select(auth, character.id, true);
      assert.equal(visit.worldVisit, true);
      assert.equal(visit.mapId, arena.id);
      const { character: native } = await repo.create({ accountId: account.id, classId: 1, realmId: 1,
        name: 'Kiếm Đá', mapId: forest.id, x: 650, y: 175, stats: oldStats });
      const nativeLoad = await service.select(auth, native.id, true);
      assert.equal(nativeLoad.position, undefined);
      assert.equal(nativeLoad.mapId, forest.id);
    });

    const reward = { eventId: randomUUID(), characterId: character.id, accountId: account.id,
      mapId: arena.id, amount: 45n, expected: { level: 1, experience: '0' } };

    await t.test('position CAS and EXP projection serialize without overwriting each other', async () => {
      const results = await Promise.all([
        repo.grantExperience(reward),
        repo.savePosition({ id: character.id, accountId: account.id, mapId: arena.id, x: 137, y: 219, expectedVersion: 0 }),
      ]);
      assert.deepEqual(results, [{ level: 2, experience: '5' }, { status: 'updated', version: 1 }]);
      assert.deepEqual(await repo.grantExperience(reward), results[0]);
      assert.equal(await repo.grantExperience({ ...reward, eventId: randomUUID() }), null);
      assert.equal(await repo.grantExperience({ ...reward, accountId: randomUUID() }), null);
      const row = (await repo.findByOwner(character.id, account.id))!;
      assert.deepEqual([row.level, row.experience, row.version, row.saved_x, row.saved_y], [2, '5', 1, 137, 219]);
      const count = await db.query('SELECT count(*)::int AS count FROM character_experience_rewards');
      assert.equal(count.rows[0].count, 1);
    });

    await t.test('a progression write failure rolls back its event; replay safely resolves uncertain commit', async () => {
      const second = { ...reward, eventId: randomUUID(), amount: 55n, expected: { level: 2, experience: '5' } };
      await db.query('ALTER TABLE characters ADD CONSTRAINT fixture_level_guard CHECK (level <= 2)');
      await assert.rejects(repo.grantExperience(second), { code: '23514' });
      assert.equal((await db.query('SELECT event_id FROM character_experience_rewards WHERE event_id = $1',
        [second.eventId])).rows.length, 0);
      assert.equal((await repo.findByOwner(character.id, account.id))?.experience, '5');
      await db.query('ALTER TABLE characters DROP CONSTRAINT fixture_level_guard');
      let calls = 0;
      const acknowledgements: string[] = [];
      const queue = createRewardQueue(async (input, signal) => {
        const result = await repo.grantExperience(input, signal);
        if (++calls === 1) throw new DatabaseError('REWARD_COMMIT_UNKNOWN');
        return result;
      }, assert.fail);
      queue.enqueue({ ...second, progress: second.expected, committed: (p, amount) => {
        acknowledgements.push(p.level + '/' + p.experience + '/' + amount);
      } }, second);
      await queue.close(performance.now() + 3500);
      assert.equal(calls, 2);
      assert.deepEqual(acknowledgements, ['3/0/55']);
      assert.equal((await db.query('SELECT count(*)::int AS count FROM character_experience_rewards')).rows[0].count, 2);
      const reloaded = await service.select(auth, character.id, true);
      assert.equal(reloaded.progress?.level, 3);
      assert.equal(reloaded.progress?.experience, '0');
      assert.equal(reloaded.progress?.effective.maxHp, 142);
      assert.deepEqual(reloaded.position, { x: 137, y: 219 });
    });
  } finally {
    await db.close();
    if (created) await admin.query('DROP SCHEMA ' + schemaIdentifier(schema) + ' CASCADE');
    await admin.close();
  }
});
