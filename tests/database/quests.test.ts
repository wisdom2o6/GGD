import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cp, mkdtempDisposable } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { QuestOperation } from '../../src/shared/questProtocol.ts';
import { JADE_FOREST } from '../../src/shared/worldMap.ts';
import { readDatabaseConfig } from '../../src/server/db/config.ts';
import { rollEnemyLoot } from '../../src/server/characters/loot.ts';
import { createInventoryRepository } from '../../src/server/db/inventory.ts';
import { HUYEN_CO_RUINS } from '../../src/shared/worldMap.ts';
import { createQuestGameplay } from '../../src/server/characters/questGameplay.ts';
import { createRewardQueue } from '../../src/server/characters/rewards.ts';
import { createDatabase, DatabaseError, schemaIdentifier } from '../../src/server/db/database.ts';
import { migrate } from '../../src/server/db/migrations.ts';
import { createQuestRepository } from '../../src/server/db/quests.ts';
import { createAccountRepository, createCatalogRepository, createCharacterRepository } from '../../src/server/db/repositories.ts';

test('Quest migration, scoped state, rewards and CAS on PostgreSQL', { timeout: 24000 }, async t => {
  const config = readDatabaseConfig(process.env, true);
  const schema = 'ggd_quests_' + randomUUID().replaceAll('-', '');
  const admin = createDatabase(config);
  const db = createDatabase(config, schema);
  let created = false;
  try {
    await admin.query('CREATE SCHEMA ' + schemaIdentifier(schema));
    created = true;
    await using prior = await mkdtempDisposable(join(tmpdir(), 'ggd-quest-007-'));
    await cp(new URL('../../db/migrations/', import.meta.url), prior.path, {
      recursive: true, filter: source => !/00[89]_|01[01]_/.test(source),
    });
    assert.equal((await migrate(db, { directory: prior.path })).newlyApplied?.length, 7);
    const map = (await createCatalogRepository(db).findMapByCode('COMBAT_ARENA'))!;
    const accounts = createAccountRepository(db);
    const characters = createCharacterRepository(db);
    const scopes = [];
    for (const name of ['fixture_a', 'fixture_b']) {
      const account = await accounts.create({ username: name, email: name + '@example.test', passwordHash: 'fixture' });
      const { character } = await characters.create({ accountId: account.id, mapId: map.id, classId: 1, realmId: 1,
        name, x: 330, y: 245, stats: { base_hp: 100, base_mp: 100, base_attack: 10, base_defense: 5, move_speed: 350 } });
      scopes.push({ characterId: character.id, accountId: account.id, mapId: map.id });
    }
    const [a, b] = scopes;
    assert.deepEqual((await migrate(db)).newlyApplied, ['008_character_quests.sql', '009_inventory_loot.sql', '010_class_weapons.sql', '011_world_regions.sql']);
    const quest = createQuestRepository(db);
    const signal = AbortSignal.timeout(18000);
    const accept = (quest: 'Q001' | 'Q002' | 'Q003'): QuestOperation => ({ operation: 'accept', quest, target: 'moc-linh' });
    const turn = (quest: 'Q001' | 'Q002' | 'Q003'): QuestOperation => ({ operation: 'turn_in', quest, target: 'moc-linh' });
    const station = { operation: 'interact', target: 'guide-station' } as const;
    const altar = { operation: 'interact', target: 'spirit-altar' } as const;
    const initial = { level: 1, experience: '0' };
    const yes = () => true;

    await t.test('prerequisites, authorized targets and independently accepted Q001', async () => {
      assert.deepEqual(await quest.load(a, signal), [{ id: 'Q001', state: 'AVAILABLE', counts: [0] }]);
      assert.equal(await quest.load({ ...a, accountId: b.accountId }, signal), undefined);
      assert.equal(await quest.act(a, initial, accept('Q002'), yes, signal), undefined);
      assert.equal(await quest.act(a, initial, accept('Q001'), () => false, signal), undefined);
      assert.equal(await quest.act(a, initial, { ...accept('Q001'), target: 'guide-station' }, yes, signal), undefined);
      for (const result of await Promise.all([quest.act(a, initial, accept('Q001'), yes, signal),
        quest.act(b, initial, accept('Q001'), yes, signal)])) {
        assert.deepEqual(result?.journal, [{ id: 'Q001', state: 'ACTIVE', counts: [0] }]);
      }
      assert.equal((await quest.act(a, initial, station, yes, signal))?.journal[0].state, 'READY');
      assert.equal((await quest.act(a, initial, station, yes, signal))?.journal[0].counts[0], 1);
      assert.equal((await quest.load(b, signal))?.[0].state, 'ACTIVE');
      assert.equal(await quest.act(b, initial, turn('Q001'), yes, signal), undefined);
    });

    const at20 = { level: 1, experience: '20' };
    await t.test('concurrent turn-in and position CAS commit independently, retry acknowledges the original result', async () => {
      const contender = createDatabase(config, schema);
      const [one, two, position] = await Promise.allSettled([
        quest.act(a, initial, turn('Q001'), yes, signal),
        createQuestRepository(contender).act(a, initial, turn('Q001'), yes, signal),
        characters.savePosition({ id: a.characterId, accountId: a.accountId, mapId: a.mapId, x: 380, y: 242, expectedVersion: 0 }),
      ]);
      await contender.close();
      for (const result of [one, two, position]) {
        if (result.status === 'rejected') throw result.reason;
      }
      assert(one.status === 'fulfilled' && two.status === 'fulfilled' && position.status === 'fulfilled');
      assert.equal([one.value, two.value].filter(result => result?.amount === 20n).length, 1);
      assert.deepEqual(position.value, { status: 'updated', version: 1 });
      assert.deepEqual((await quest.act(a, initial, turn('Q001'), () => false, signal, true))?.progress, at20);
      assert.equal((await quest.act(a, at20, turn('Q001'), yes, signal))?.progress, undefined);
      const saved = await characters.findByOwner(a.characterId, a.accountId);
      assert.deepEqual([saved?.saved_x, saved?.saved_y, saved?.version, saved?.experience], [380, 242, 1, '20']);
    });

    let run = at20;
    await t.test('legacy XP is retained and only eligible post-acceptance lives advance Q002 once', async () => {
      const killed = { ...a, amount: 45n, eventId: randomUUID(), expected: run };
      const early = await quest.rewardDefeat(killed, { enemy: 'JADE_BEAST', map: JADE_FOREST.code, accepted: [] }, signal);
      assert.deepEqual(early?.progress, { level: 2, experience: '25' });
      run = early!.progress!;
      await quest.act(a, run, accept('Q002'), yes, signal);
      const accepted = ['Q002'] as const;
      const replay = await quest.rewardDefeat(killed, { enemy: 'JADE_BEAST', map: JADE_FOREST.code, accepted }, signal);
      assert.equal(replay?.journal.find(q => q.id === 'Q002')?.counts[0], 0);
      for (let index = 1; index <= 3; index++) {
        const reward = { ...a, amount: 45n, eventId: randomUUID(), expected: run };
        const credit = { enemy: 'JADE_BEAST' as const, map: JADE_FOREST.code, accepted };
        const first = await quest.rewardDefeat(reward, credit, signal);
        const duplicate = await quest.rewardDefeat(reward, credit, signal);
        assert.equal(first?.journal.find(q => q.id === 'Q002')?.counts[0], index);
        assert.deepEqual(duplicate, first);
        run = first!.progress!;
      }
      assert.equal((await quest.load(b, signal))?.length, 1);
      assert.equal((await quest.load(a, signal))?.find(q => q.id === 'Q002')?.state, 'READY');
      run = (await quest.act(a, run, turn('Q002'), yes, signal))!.progress!;
    });

    await t.test('failure rolls back Q003 completion and EXP, then a fresh connection reloads committed results', async () => {
      await quest.act(a, run, accept('Q003'), yes, signal);
      await quest.act(a, run, altar, yes, signal);
      await db.query("ALTER TABLE character_quests ADD CONSTRAINT fixture_fail CHECK (quest_id <> 'Q003' OR completed_at IS NULL)");
      await assert.rejects(quest.act(a, run, turn('Q003'), yes, signal), { code: '23514' });
      assert.equal((await quest.load(a, signal))?.find(q => q.id === 'Q003')?.state, 'READY');
      assert.equal((await characters.findByOwner(a.characterId, a.accountId))?.experience, run.experience);
      await db.query('ALTER TABLE character_quests DROP CONSTRAINT fixture_fail');
      const after = await quest.act(a, run, turn('Q003'), yes, signal);
      assert(after?.progress);
      const reopened = createDatabase(config, schema);
      try {
        const restored = await createQuestRepository(reopened).load(a, signal);
        assert.deepEqual(restored?.map(({ id, state }) => [id, state]), [
          ['Q001', 'COMPLETED'], ['Q002', 'COMPLETED'], ['Q003', 'COMPLETED'], ['Q005', 'AVAILABLE'],
        ]);
        const { rows } = await reopened.query(`SELECT q.quest_id, r.experience_awarded
          FROM character_quests q JOIN character_experience_rewards r ON r.event_id = q.completion_event_id
          AND r.character_id = q.character_id ORDER BY q.quest_id`);
        assert.deepEqual(rows, [{ quest_id: 'Q001', experience_awarded: '20' },
          { quest_id: 'Q002', experience_awarded: '80' }, { quest_id: 'Q003', experience_awarded: '120' }]);
      } finally { await reopened.close(); }
    });
    await t.test('city and ruin quest chain, boss life and owner loot reconcile in the isolated schema', async () => {
      const { rows: [starting] } = await db.query<{ level: number; experience: string }>(
        'SELECT level, experience::text FROM characters WHERE id=$1', [a.characterId]);
      assert(starting);
      let progress = starting;
      await quest.act(a, progress, { operation: 'accept', quest: 'Q005', target: 'moc-linh' }, yes, signal);
      await quest.act(a, progress, { operation: 'interact', target: 'city-guide' }, yes, signal);
      progress = (await quest.act(a, progress, { operation: 'turn_in', quest: 'Q005', target: 'city-guide' }, yes, signal))!.progress!;
      await quest.act(a, progress, { operation: 'accept', quest: 'Q006', target: 'city-guide' }, yes, signal);
      for (const enemy of ['RUIN_GUARD', 'RUIN_GUARD', 'RUIN_ELITE'] as const) {
        const result = await quest.rewardDefeat({ ...a, expected: progress, eventId: randomUUID(), amount: 65n },
          { accepted: ['Q006'], enemy, map: HUYEN_CO_RUINS.code }, signal);
        progress = result!.progress!;
      }
      progress = (await quest.act(a, progress, { operation: 'turn_in', quest: 'Q006', target: 'city-guide' }, yes, signal))!.progress!;
      await quest.act(a, progress, { operation: 'accept', quest: 'Q007', target: 'city-guide' }, yes, signal);
      const eventId = randomUUID();
      const input = { ...a, expected: progress, amount: 350n, eventId };
      const credit = { accepted: ['Q007'], enemy: 'RUIN_BOSS', map: HUYEN_CO_RUINS.code } as const;
      const loot = rollEnemyLoot('RUIN_BOSS', eventId, { x: 2530, y: 1600 });
      const bossResult = await quest.rewardDefeat(input, credit, signal, loot);
      assert.equal(bossResult?.journal.find(row => row.id === 'Q007')?.state, 'READY');
      assert.deepEqual(await quest.rewardDefeat(input, credit, signal, loot), bossResult);
      progress = bossResult!.progress!;
      const inventory = createInventoryRepository(db);
      const pickup = { version: 1, type: 'inventory_action', requestId: randomUUID(), operation: 'pickup', dropId: loot.drops[0].id } as const;
      const auth = { active: yes, starter: yes, pickup: () => false, use: () => undefined, useWritten() {} };
      assert.deepEqual(await inventory.act(a, pickup, auth, signal), { reason: 'DENIED' });
      const inside = { ...auth, pickup: (drop: { mapId?: string }) => drop.mapId === HUYEN_CO_RUINS.id };
      const claimed = await inventory.act(a, pickup, inside, signal);
      assert('inventory' in claimed && claimed.inventory.balance === '30');
      const replay = await inventory.act(a, pickup, inside, signal);
      assert('inventory' in replay && replay.replay && replay.inventory.balance === '30');
      const completed = await quest.act(a, progress, { operation: 'turn_in', quest: 'Q007', target: 'city-guide' }, yes, signal);
      assert.equal(completed?.journal.find(row => row.id === 'Q007')?.state, 'COMPLETED');
    });

    await t.test('a lost quest COMMIT acknowledgement is reconciled through the bounded runtime queue', async () => {
      await quest.act(b, initial, station, yes, signal);
      let committedAttempts = 0;
      const notices: string[] = [];
      const queue = createRewardQueue(characters.grantExperience, assert.fail);
      const gameplay = createQuestGameplay({ ...quest, async act(...parameters) {
        const result = await quest.act(...parameters);
        if (++committedAttempts === 1) throw new DatabaseError('QUEST_COMMIT_UNKNOWN');
        return result;
      } }, queue, {
        owner: () => ({ ...b, progress: initial }), canInteract: yes, send() {},
        publishProgress(_id, progress, gained) {
          assert.deepEqual(progress, at20);
          if (gained) notices.push(gained);
        }, log: assert.fail,
      });
      gameplay.act('b', { version: 1, type: 'quest_action', requestId: 1, operation: 'turn_in',
        quest: 'Q001', target: 'moc-linh' }, yes);
      await queue.close(performance.now() + 4000);
      assert.equal(committedAttempts, 2);
      assert.deepEqual(notices, ['20']);
      const { rows } = await db.query('SELECT count(*)::int AS count FROM character_experience_rewards WHERE character_id = $1',
        [b.characterId]);
      assert.equal(rows[0].count, 1);
    });
  } finally {
    await db.close();
    if (created) await admin.query('DROP SCHEMA ' + schemaIdentifier(schema) + ' CASCADE');
    await admin.close();
  }
});
