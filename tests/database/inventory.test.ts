import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cp, mkdtempDisposable } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createInventoryGameplay } from '../../src/server/characters/inventoryGameplay.ts';
import { createRewardQueue } from '../../src/server/characters/rewards.ts';
import { rollBeastLoot } from '../../src/server/characters/loot.ts';
import { readDatabaseConfig } from '../../src/server/db/config.ts';
import { createDatabase, DatabaseError, schemaIdentifier } from '../../src/server/db/database.ts';
import { createInventoryRepository } from '../../src/server/db/inventory.ts';
import { migrate } from '../../src/server/db/migrations.ts';
import { createQuestRepository } from '../../src/server/db/quests.ts';
import { createAccountRepository, createCatalogRepository, createCharacterRepository } from '../../src/server/db/repositories.ts';
import type { InventoryOperation } from '../../src/shared/inventoryProtocol.ts';
import { JADE_FOREST } from '../../src/shared/worldMap.ts';

test('PostgreSQL inventory upgrade, loot and runtime settlement', { timeout: 20000 }, async t => {
  const config = readDatabaseConfig(process.env, true);
  const schema = 'ggd_inventory_' + randomUUID().replaceAll('-', '');
  const admin = createDatabase(config);
  const db = createDatabase(config, schema);
  let created = false;
  try {
    await admin.query('CREATE SCHEMA ' + schemaIdentifier(schema));
    created = true;
    await using old = await mkdtempDisposable(join(tmpdir(), 'ggd-inventory-008-'));
    await cp(new URL('../../db/migrations/', import.meta.url), old.path,
      { recursive: true, filter: source => !source.endsWith('009_inventory_loot.sql') && !source.endsWith('010_class_weapons.sql') && !source.endsWith('011_world_regions.sql') });
    assert.equal((await migrate(db, { directory: old.path })).newlyApplied?.length, 8);
    const arena = (await createCatalogRepository(db).findMapByCode('COMBAT_ARENA'))!;
    const accounts = createAccountRepository(db);
    const characters = createCharacterRepository(db);
    const scopes = [];
    for (const name of ['loot_a', 'loot_b', 'loot_upgrade']) {
      const owner = await accounts.create({ username: name, email: name + '@example.test', passwordHash: 'fixture' });
      const { character } = await characters.create({ classId: 1, realmId: 1, accountId: owner.id, name, mapId: arena.id,
        x: 330, y: 240, stats: { base_hp: 100, base_mp: 100, base_attack: 10, base_defense: 5, move_speed: 350 } });
      scopes.push({ characterId: character.id, accountId: owner.id, mapId: arena.id });
    }
    const [a, b, upgrade] = scopes;
    await cp(new URL('../../db/migrations/009_inventory_loot.sql', import.meta.url), join(old.path, '009_inventory_loot.sql'));
    assert.deepEqual((await migrate(db, { directory: old.path })).newlyApplied, ['009_inventory_loot.sql']);
    const swordBeforeUpgrade = randomUUID();
    await db.query(`INSERT INTO inventory_items(id,character_id,item_code,max_stack,quantity,equipped_slot)
      VALUES($1,$2,'THANH_PHONG_KIEM',1,1,'WEAPON')`, [swordBeforeUpgrade, upgrade.characterId]);
    assert.deepEqual((await migrate(db)).newlyApplied, ['010_class_weapons.sql', '011_world_regions.sql']);
    const inventory = createInventoryRepository(db);
    const quests = createQuestRepository(db);
    const signal = AbortSignal.timeout(16000);
    const authorization = { active: () => true, starter: () => true, pickup: () => true, use: () => undefined, useWritten() {} };
    const action = (op: InventoryOperation) => ({ version: 1, type: 'inventory_action', requestId: randomUUID(), ...op } as const);
    const initial = { level: 1, experience: '0' };
    let progress = initial;
    let usedPill: ReturnType<typeof action>;
    const credit = { enemy: 'JADE_BEAST' as const, map: JADE_FOREST.code, accepted: [] };
    async function defeat(roll: number) {
      const eventId = randomUUID();
      const reward = { ...a, amount: 45n, eventId, expected: progress };
      const loot = rollBeastLoot(eventId, { x: 698, y: 451 }, () => roll);
      const result = await quests.rewardDefeat(reward, credit, signal, loot);
      assert(result?.inventory && result.progress);
      progress = result.progress;
      return { reward, loot, state: result.inventory };
    }

    await t.test('one enemy life yields a single fixed outcome and two clients cannot share claims', async () => {
      const { reward, loot, state } = await defeat(0);
      assert.equal(state.drops.length, 4);
      const replay = await quests.rewardDefeat(reward, credit, signal, rollBeastLoot(reward.eventId, loot.position, () => 999));
      assert.deepEqual(replay?.inventory, state);
      const coins = loot.drops[0];
      assert.deepEqual(await inventory.act(b, action({ operation: 'pickup', dropId: coins.id }), authorization, signal), { reason: 'DENIED' });
      assert.equal(await inventory.load({ ...a, accountId: b.accountId }), undefined);
      const pickup = action({ operation: 'pickup', dropId: coins.id });
      const attempts = await Promise.all([inventory.act(a, pickup, authorization, signal),
        inventory.act(a, action({ operation: 'pickup', dropId: coins.id }), authorization, signal)]);
      assert.equal(attempts.filter(result => 'inventory' in result).length, 1);
      const acknowledged = await inventory.act(a, pickup, authorization, signal);
      assert('inventory' in acknowledged && acknowledged.replay);
      assert.equal(acknowledged.inventory.balance, '5');
      assert.deepEqual(await inventory.load(b), { items: [], balance: '0', starterClaimed: false, drops: [] });
      await assert.rejects(db.query('UPDATE character_wallets SET linh_thach = -1 WHERE character_id = $1', [a.characterId]), { code: '23514' });
    });

    await t.test('starter is one-time and equip, swap, move and failure preserve unique ownership', async () => {
      const supplies = await inventory.act(a, action({ operation: 'starter' }), authorization, signal);
      assert('inventory' in supplies);
      assert.equal(supplies.inventory.items.length, 5);
      assert.deepEqual(await inventory.act(a, action({ operation: 'starter' }), authorization, signal), { reason: 'DENIED' });
      const sword = supplies.inventory.items.find(item => item.code === 'THANH_PHONG_KIEM')!;
      const gear = await inventory.act(a, action({ operation: 'equip', itemId: sword.id }), authorization, signal);
      assert('inventory' in gear);
      assert.equal(gear.inventory.items.find(item => item.id === sword.id)?.equipped, 'WEAPON');
      const alternate = randomUUID();
      await db.query(`INSERT INTO inventory_items(id,character_id,item_code,max_stack,quantity,inventory_slot)
        VALUES($1,$2,'THANH_PHONG_KIEM',1,1,8)`, [alternate, a.characterId]);
      await db.query("ALTER TABLE inventory_items ADD CONSTRAINT fixture_swap_fail CHECK (id <> '" + alternate +
        "' OR equipped_slot IS NULL) NOT VALID");
      await assert.rejects(inventory.act(a, action({ operation: 'equip', itemId: alternate }), authorization, signal), { code: '23514' });
      assert.equal((await inventory.load(a))?.items.find(item => item.equipped === 'WEAPON')?.id, sword.id);
      await db.query('ALTER TABLE inventory_items DROP CONSTRAINT fixture_swap_fail');
      const replace = await inventory.act(a, action({ operation: 'equip', itemId: alternate }), authorization, signal);
      assert('inventory' in replace);
      assert.equal(replace.inventory.items.find(item => item.id === sword.id)?.slot, 8);
      const removed = await inventory.act(a, action({ operation: 'unequip', itemId: alternate }), authorization, signal);
      assert('inventory' in removed && removed.inventory.items.every(item => item.equipped === null));
      const moved = await inventory.act(a, action({ operation: 'move', itemId: sword.id, to: 5 }), authorization, signal);
      assert('inventory' in moved && moved.inventory.items.some(item => item.id === sword.id && item.slot === 5));
      await inventory.act(a, action({ operation: 'equip', itemId: alternate }), authorization, signal);
    });

    await t.test('consumable rollback grants no effect and uncertain COMMIT settles the runtime operation once', async () => {
      const pill = (await inventory.load(a))!.items.find(item => item.code === 'HOI_LINH_DAN')!;
      const use = usedPill = action({ operation: 'use', itemId: pill.id });
      assert.deepEqual(await inventory.act(b, use, authorization, signal), { reason: 'DENIED' });
      assert.deepEqual(await inventory.act(a, use, { ...authorization, use: () => 'FULL_RESOURCE' }, signal), { reason: 'FULL_RESOURCE' });
      await db.query('ALTER TABLE character_inventory_operations ADD CONSTRAINT fixture_effect_fail CHECK (effect IS NULL)');
      await assert.rejects(inventory.act(a, use, authorization, signal), { code: '23514' });
      assert.equal((await inventory.load(a))!.items.find(item => item.id === pill.id)?.quantity, 1);
      await db.query('ALTER TABLE character_inventory_operations DROP CONSTRAINT fixture_effect_fail');
      let calls = 0;
      let applied = 0;
      const queue = createRewardQueue(characters.grantExperience, assert.fail);
      const runtime = createInventoryGameplay({ ...inventory, async act(...args) {
        const result = await inventory.act(...args);
        if (++calls === 1) throw new DatabaseError('INVENTORY_COMMIT_UNKNOWN');
        return result;
      } }, queue, {
        owner: () => ({ ...a, progress }), alive: () => true, starter: () => true, shopRange: () => true, pickup: () => true,
        prepareUse: () => () => { applied++; }, send() {}, equipped() {},
      });
      runtime.act('one', use, () => true);
      runtime.act('one', use, () => true);
      await queue.close(performance.now() + 4000);
      assert.equal(calls, 3);
      assert.equal(applied, 1);
      assert.equal((await inventory.load(a))!.items.some(item => item.id === pill.id), false);
    });

    await t.test('full inventory preserves a drop, quantity bounds hold and a new pool restores state', async () => {
      const before = (await inventory.load(a))!;
      await db.query(`INSERT INTO inventory_items(id,character_id,item_code,max_stack,quantity,inventory_slot)
        SELECT gen_random_uuid(),$1,'LINH_THAO',99,99,i FROM generate_series(0,29) AS i
        WHERE NOT EXISTS (SELECT 1 FROM inventory_items WHERE character_id = $1 AND inventory_slot = i)`, [a.characterId]);
      const harvest = (await inventory.load(a))!.drops.find(drop => drop.code === 'LINH_THAO')!;
      assert.deepEqual(await inventory.act(a, action({ operation: 'pickup', dropId: harvest.id }), authorization, signal), { reason: 'FULL' });
      assert((await inventory.load(a))!.drops.some(drop => drop.id === harvest.id));
      await assert.rejects(db.query("UPDATE inventory_items SET quantity = 100 WHERE character_id = $1 AND item_code = 'LINH_THAO'", [a.characterId]), { code: '23514' });
      await db.query("UPDATE inventory_items SET quantity = 98 WHERE id = (SELECT id FROM inventory_items WHERE character_id = $1 AND item_code = 'LINH_THAO' LIMIT 1)", [a.characterId]);
      const merged = await inventory.act(a, action({ operation: 'pickup', dropId: harvest.id }), authorization, signal);
      assert('inventory' in merged && merged.inventory.items.filter(item => item.slot !== null).length === 30);
      const expired = merged.inventory.drops[0];
      await db.query("UPDATE character_loot_drops SET expires_at = clock_timestamp() - INTERVAL '1 second' WHERE id = $1", [expired.id]);
      assert.deepEqual(await inventory.act(a, action({ operation: 'pickup', dropId: expired.id }), authorization, signal), { reason: 'DENIED' });
      const reopened = createDatabase(config, schema);
      try {
        const newRuntime = createInventoryRepository(reopened);
        const restored = await newRuntime.load(a);
        assert(restored?.drops.length && !restored.drops.some(drop => drop.id === expired.id));
        const replay = await newRuntime.act(a, usedPill, { ...authorization, use: assert.fail }, signal);
        assert('inventory' in replay && replay.replay && replay.effect === 'MP');
        assert.equal(restored?.balance, before.balance);
        assert.equal(restored?.items.find(item => item.equipped === 'WEAPON')?.id, before.items.find(item => item.equipped === 'WEAPON')?.id);
        const row = await characters.findByOwner(a.characterId, a.accountId);
        assert.deepEqual([row?.level, row?.experience, row?.version, row?.saved_x, row?.saved_y], [2, '5', 0, 330, 240]);
      } finally { await reopened.close(); }
    });

    await t.test('010 keeps existing weapons and gives a one-time compatible weapon to each advanced class', async () => {
      assert.deepEqual((await inventory.load(upgrade))?.items,
        [{ id: swordBeforeUpgrade, code: 'THANH_PHONG_KIEM', quantity: 1, slot: null, equipped: 'WEAPON' }]);
      const aBefore = (await inventory.load(a))!.items.find(item => item.equipped === 'WEAPON');
      assert.equal(aBefore?.code, 'THANH_PHONG_KIEM');
      for (const [classCode, weapon] of [['SPELL_CULTIVATOR', 'THANH_LINH_TRUONG'],
        ['FORMATION_MASTER', 'HUYEN_TRAN_BAN']] as const) {
        const name = 'fixture_' + classCode;
        const { rows: [klass] } = await db.query<{ id: number }>('SELECT id FROM character_classes WHERE code = $1', [classCode]);
        const account = await accounts.create({ username: name, email: name + '@example.test', passwordHash: 'fixture' });
        const { character } = await characters.create({ classId: klass.id, realmId: 1, accountId: account.id, name, mapId: arena.id,
          x: 330, y: 240, stats: { base_hp: 100, base_mp: 100, base_attack: 10, base_defense: 5, move_speed: 350 } });
        const scope = { characterId: character.id, accountId: account.id, mapId: arena.id };
        await db.query('INSERT INTO character_wallets(character_id,linh_thach) VALUES($1,5)', [character.id]);
        const receipt = action({ operation: 'starter' });
        const grant = await inventory.act(scope, receipt, authorization, signal);
        assert('inventory' in grant && grant.inventory.balance === '5');
        const own = grant.inventory.items.find(item => item.code === weapon)!;
        const armor = grant.inventory.items.find(item => item.code === 'THANH_MOC_Y')!;
        for (const item of [own, armor]) {
          const equipped = await inventory.act(scope, action({ operation: 'equip', itemId: item.id }), authorization, signal);
          assert('inventory' in equipped && equipped.inventory.items.some(row => row.id === item.id && row.equipped));
        }
        const foreign = randomUUID();
        await db.query(`INSERT INTO inventory_items(id,character_id,item_code,max_stack,quantity,inventory_slot)
          VALUES($1,$2,'THANH_PHONG_KIEM',1,1,15)`, [foreign, character.id]);
        assert.deepEqual(await inventory.act(scope, action({ operation: 'equip', itemId: foreign }), authorization, signal), { reason: 'DENIED' });
        assert.deepEqual(await inventory.act(scope, action({ operation: 'starter' }), authorization, signal), { reason: 'DENIED' });
        const replay = await inventory.act(scope, receipt, authorization, signal);
        assert('inventory' in replay && replay.replay && replay.inventory.items.filter(item => item.code === weapon).length === 1);
      }
      assert.deepEqual((await inventory.load(a))!.items.find(item => item.equipped === 'WEAPON'), aBefore);
    });
  } finally {
    await db.close();
    if (created) await admin.query('DROP SCHEMA ' + schemaIdentifier(schema) + ' CASCADE');
    await admin.close();
  }
});
