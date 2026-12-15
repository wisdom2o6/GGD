import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createCultivationGameplay } from '../../src/server/characters/cultivationGameplay.ts';
import { createRewardQueue } from '../../src/server/characters/rewards.ts';
import { readDatabaseConfig } from '../../src/server/db/config.ts';
import { createCultivationRepository } from '../../src/server/db/cultivation.ts';
import { createDatabase, DatabaseError, schemaIdentifier } from '../../src/server/db/database.ts';
import { createInventoryRepository } from '../../src/server/db/inventory.ts';
import { migrate } from '../../src/server/db/migrations.ts';
import { createAccountRepository, createCharacterRepository } from '../../src/server/db/repositories.ts';
import type { RealmCode } from '../../src/shared/cultivation.ts';
import type { CultivationServerMessage } from '../../src/shared/cultivationProtocol.ts';
import { effectiveStats } from '../../src/shared/rpg.ts';
import { MOC_LINH_SHOP } from '../../src/shared/shopProtocol.ts';
import { JADE_FOREST } from '../../src/shared/worldMap.ts';

test('PostgreSQL cultivation with isolated, seeded boundary fixtures', { timeout: 20000 }, async t => {
  const config = readDatabaseConfig(process.env, true);
  const schema = 'ggd_cultivation_' + randomUUID().replaceAll('-', '');
  const admin = createDatabase(config);
  const db = createDatabase(config, schema);
  try {
    await admin.query('CREATE SCHEMA ' + schemaIdentifier(schema));
    await migrate(db);
    const chars = createCharacterRepository(db);
    const accounts = createAccountRepository(db);
    async function create(name: string) {
      const account = await accounts.create({ username: name, email: name + '@example.test', passwordHash: 'fixture' });
      const { character } = await chars.create({ classId: 1, realmId: 1, accountId: account.id, name, mapId: JADE_FOREST.id,
        x: 1260, y: 595, stats: { base_hp: 100, base_mp: 100, base_attack: 10, base_defense: 5, move_speed: 350 } });
      return { characterId: character.id, accountId: account.id, mapId: JADE_FOREST.id };
    }
    const a = await create('cultivate_a');
    const b = await create('cultivate_b');
    const cultivation = createCultivationRepository(db);
    const inventory = createInventoryRepository(db);
    const active = () => true;
    const signal = () => AbortSignal.timeout(5000);
    const order = (stage = 1, realm: RealmCode = 'QI_REFINING') => ({
      version: 1, type: 'cultivation_advance', config: 1, requestId: randomUUID(), source: { realm, stage },
    } as const);
    const read = () => chars.findByOwner(a.characterId, a.accountId);
    async function seed(realm: RealmCode, stage: number, level: number, stones: number, herb: number, core = 0) {
      await db.query(`UPDATE characters SET realm_id = (SELECT id FROM realms WHERE code = $2),
        realm_stage = $3, level = $4 WHERE id = $1`, [a.characterId, realm, stage, level]);
      await db.query(`INSERT INTO character_wallets(character_id,linh_thach) VALUES($1,$2)
        ON CONFLICT(character_id) DO UPDATE SET linh_thach = EXCLUDED.linh_thach`, [a.characterId, stones]);
      await db.query('DELETE FROM inventory_items WHERE character_id = $1', [a.characterId]);
      for (const [slot, code, amount] of [[2, 'LINH_THAO', Math.ceil(herb / 2)], [7, 'LINH_THAO', Math.floor(herb / 2)],
        [8, 'LINH_THU_HACH', core]]) {
        if (amount) await db.query(`INSERT INTO inventory_items(id,character_id,item_code,max_stack,quantity,inventory_slot)
          VALUES($1,$2,$3,99,$4,$5)`, [randomUUID(), a.characterId, code, amount, slot]);
      }
    }
    const receiptCount = async () => (await db.query<{ count: number }>(`SELECT count(*)::int FROM character_inventory_operations
      WHERE character_id = $1 AND fingerprint LIKE 'cultivation:%'`, [a.characterId])).rows[0].count;

    await t.test('server scope, completed Q003, current source, level, wallet and materials', async () => {
      assert.deepEqual(await cultivation.advance({ ...a, accountId: b.accountId }, order(), active, signal()), { reason: 'DENIED' });
      assert.deepEqual(await cultivation.advance(a, order(), () => false, signal()), { reason: 'DENIED' });
      assert.deepEqual(await cultivation.advance(a, order(2), active, signal()), { reason: 'STALE' });
      assert.deepEqual(await cultivation.advance(a, order(0), active, signal()), { reason: 'STALE' });
      assert.deepEqual(await cultivation.advance(a, order(), active, signal()), { reason: 'QUEST' });
      const uuid = randomUUID();
      await db.query(`INSERT INTO character_quests(character_id,quest_id,objective_counts,completion_event_id)
        VALUES($1,'Q003','[1]',$2)`, [a.characterId, uuid.slice(0, 14) + '8' + uuid.slice(15)]);
      assert.deepEqual(await cultivation.advance(a, order(), active, signal()), { reason: 'QUEST' });
      await db.query('UPDATE character_quests SET completed_at = now() WHERE character_id = $1', [a.characterId]);
      assert.deepEqual(await cultivation.advance(a, order(), active, signal()), { reason: 'LEVEL' });
      await seed('QI_REFINING', 1, 2, 4, 1);
      assert.deepEqual(await cultivation.advance(a, order(), active, signal()), { reason: 'FUNDS' });
      await seed('QI_REFINING', 1, 2, 5, 0);
      assert.deepEqual(await cultivation.advance(a, order(), active, signal()), { reason: 'MATERIALS' });
      assert.equal((await read())?.realm_stage, 1);
      assert.equal((await inventory.load(a))?.balance, '5');
      assert.equal(await receiptCount(), 0);
    });

    await t.test('two same-source attempts serialize, duplicate replays and parameter conflicts are stable', async () => {
      await seed('QI_REFINING', 1, 5, 20, 3);
      const commands = [order(), order()];
      const results = await Promise.all(commands.map(request => cultivation.advance(a, request, active, signal())));
      const winner = results.findIndex(result => 'inventory' in result);
      assert(winner >= 0);
      assert.deepEqual(results[1 - winner], { reason: 'STALE' });
      const state = (await inventory.load(a))!;
      assert.equal(state.balance, '15');
      assert.deepEqual(state.items.map(item => [item.slot, item.quantity]), [[2, 1], [7, 1]]);
      const replay = await cultivation.advance(a, commands[winner], active, signal());
      assert('inventory' in replay && replay.destination.stage === 2);
      assert.deepEqual(await cultivation.advance(a, { ...commands[winner], source: { realm: 'QI_REFINING', stage: 2 } },
        active, signal()), { reason: 'CONFLICT' });
      assert.deepEqual(await cultivation.advance(b, commands[winner], active, signal(), true), { reason: 'NO_RECEIPT' });
      assert.equal(await receiptCount(), 1);
      assert.deepEqual(await inventory.load(a), state);
    });

    await t.test('seeded stage-nine breakthroughs consume across stacks and final cap keeps resources', async () => {
      for (const [source, target, level, stones, herb, core] of [
        ['QI_REFINING', 'FOUNDATION_ESTABLISHMENT', 10, 30, 5, 2],
        ['FOUNDATION_ESTABLISHMENT', 'GOLDEN_CORE', 20, 60, 10, 3],
      ] as const) {
        await seed(source, 9, level - 1, stones, herb, core);
        assert.deepEqual(await cultivation.advance(a, order(9, source), active, signal()), { reason: 'LEVEL' });
        await seed(source, 9, level, stones, herb, core - 1);
        assert.deepEqual(await cultivation.advance(a, order(9, source), active, signal()), { reason: 'MATERIALS' });
        await seed(source, 9, level, stones, herb, core);
        let calls = 0;
        await assert.rejects(cultivation.advance(a, order(9, source), () => ++calls < 3, signal()), { code: 'CULTIVATION_AUTHORITY_ENDED' });
        assert.equal((await read())?.realm_stage, 9);
        assert.equal((await inventory.load(a))?.balance, String(stones));
        const result = await cultivation.advance(a, order(9, source), active, signal());
        assert('inventory' in result);
        assert.deepEqual(result.current, { realm: target, stage: 1 });
        assert.equal(result.inventory.balance, '0');
        assert.deepEqual(result.inventory.items, []);
      }
      await seed('GOLDEN_CORE', 9, 100, 100, 10, 3);
      const before = await inventory.load(a);
      assert.deepEqual(await cultivation.advance(a, order(9, 'GOLDEN_CORE'), active, signal()), { reason: 'MAXIMUM' });
      assert.deepEqual(await inventory.load(a), before);
    });

    await t.test('purchases, pickup, EXP and position CAS serialize without lost fields', async () => {
      await seed('QI_REFINING', 1, 5, 35, 9);
      const [raised, bought] = await Promise.all([cultivation.advance(a, order(), active, signal()),
        inventory.purchase(a, { shop: MOC_LINH_SHOP, item: 'HOI_LINH_DAN', quantity: 1, requestId: randomUUID() }, active, signal())]);
      assert('inventory' in raised && 'inventory' in bought);
      const eventId = randomUUID();
      const dropId = randomUUID();
      await db.query('INSERT INTO character_experience_rewards(event_id,character_id,experience_awarded) VALUES($1,$2,1)',
        [eventId, a.characterId]);
      await db.query(`INSERT INTO character_loot_drops(id,source_event_id,character_id,map_id,ordinal,quantity,x,y,expires_at)
        VALUES($1,$2,$3,$4,0,5,1260,595,now() + INTERVAL '30 seconds')`, [dropId, eventId, a.characterId, a.mapId]);
      const [second, picked] = await Promise.all([cultivation.advance(a, order(2), active, signal()),
        inventory.act(a, { version: 1, type: 'inventory_action', operation: 'pickup', requestId: randomUUID(), dropId },
          { active, starter: active, pickup: active, use: () => undefined, useWritten() {} }, signal())]);
      assert('inventory' in second && 'inventory' in picked);
      const [third, saved] = await Promise.all([cultivation.advance(a, order(3), active, signal()),
        chars.savePosition({ id: a.characterId, accountId: a.accountId, mapId: a.mapId, expectedVersion: 0, x: 1261, y: 595 }, signal())]);
      assert('inventory' in third && saved.status === 'updated');
      const [fourth, rewarded] = await Promise.all([cultivation.advance(a, order(4), active, signal()),
        chars.grantExperience({ ...a, eventId: randomUUID(), amount: 150n, expected: { level: 5, experience: '0' } }, signal())]);
      assert('inventory' in fourth && rewarded);
      const row = (await read())!;
      assert.deepEqual([row.realm_stage, row.version, row.saved_x, row.level, row.experience], [5, 1, 1261, 6, '30']);
      assert.equal((await inventory.load(a))?.balance, '3');
    });

    await t.test('real commit with simulated lost acknowledgement, detached controller and fresh recovery', async () => {
      await seed('QI_REFINING', 1, 2, 5, 1);
      const commands = order();
      const attempts: boolean[] = [];
      const frames: CultivationServerMessage[] = [];
      const updates: boolean[] = [];
      let controller = true;
      const base = { baseHp: 100, baseMp: 100, baseAttack: 10, baseDefense: 5, moveSpeed: 350, criticalRate: 0, criticalDamage: 1.5 };
      const queue = createRewardQueue(chars.grantExperience, assert.fail);
      const before = await receiptCount();
      const runtime = createCultivationGameplay({ async advance(...args) {
        attempts.push(args[4] ?? false);
        const result = await cultivation.advance(...args);
        if (attempts.length === 1) {
          assert('inventory' in result);
          controller = false;
          runtime.close('entity');
          throw new DatabaseError('CULTIVATION_COMMIT_UNKNOWN');
        }
        return result;
      } }, queue, {
        owner: () => ({ ...a, progress: { name: 'fixture', level: 2, experience: '0', realm: 'Luyện Khí',
          realmCode: 'QI_REFINING', realmStage: 1, nextLevelExp: '60', base, effective: effectiveStats(base, 2) } }),
        inRange: active, safe: active, send: (_id, frame) => frames.push(frame),
        apply: (_id, position, _name, view, notify) => { assert.equal(position.stage, 2); assert.equal(view.balance, '0'); updates.push(notify); },
      });
      runtime.act('entity', { version: 1, type: 'cultivation_open' }, () => controller);
      runtime.act('entity', commands, () => controller);
      await queue.close(performance.now() + 4000);
      assert.deepEqual(attempts, [false, true]);
      assert.deepEqual(updates, [false]);
      assert.deepEqual(frames.map(f => f.type), ['cultivation_state']);
      assert.equal(await receiptCount(), before + 1);
      const reopened = createDatabase(config, schema);
      try {
        const result = await createCultivationRepository(reopened).advance(a, commands, () => false, signal(), true);
        assert('inventory' in result && result.current.stage === 2 && result.inventory.balance === '0' && result.inventory.items.length === 0);
      } finally { await reopened.close(); }
    });
  } finally {
    await db.close();
    await admin.query('DROP SCHEMA IF EXISTS ' + schemaIdentifier(schema) + ' CASCADE');
    await admin.close();
  }
});
