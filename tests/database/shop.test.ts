import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createInventoryGameplay } from '../../src/server/characters/inventoryGameplay.ts';
import { createRewardQueue } from '../../src/server/characters/rewards.ts';
import { readDatabaseConfig } from '../../src/server/db/config.ts';
import { createDatabase, DatabaseError, schemaIdentifier } from '../../src/server/db/database.ts';
import { createInventoryRepository } from '../../src/server/db/inventory.ts';
import { migrate } from '../../src/server/db/migrations.ts';
import { createAccountRepository, createCharacterRepository } from '../../src/server/db/repositories.ts';
import type { ItemCode } from '../../src/shared/items.ts';
import { MOC_LINH_SHOP as shop, type ShopServerMessage } from '../../src/shared/shopProtocol.ts';
import { JADE_FOREST } from '../../src/shared/worldMap.ts';

test('PostgreSQL shop settles wallet, inventory and durable receipts', { timeout: 20000 }, async t => {
  const config = readDatabaseConfig(process.env, true);
  const schema = 'ggd_shop_' + randomUUID().replaceAll('-', '');
  const admin = createDatabase(config);
  const db = createDatabase(config, schema);
  await admin.query('CREATE SCHEMA ' + schemaIdentifier(schema));
  try {
    await migrate(db);
    const characters = createCharacterRepository(db);
    const accounts = createAccountRepository(db);
    async function create(name: string) {
      const owner = await accounts.create({ username: name, email: name + '@example.test', passwordHash: 'fixture' });
      const { character } = await characters.create({ classId: 1, realmId: 1, accountId: owner.id, name,
        mapId: JADE_FOREST.id, x: 340, y: 385,
        stats: { base_hp: 100, base_mp: 100, base_attack: 10, base_defense: 5, move_speed: 350 } });
      return { characterId: character.id, accountId: owner.id, mapId: character.map_id };
    }
    const [a, b] = await Promise.all([create('shop_a'), create('shop_b')]);
    const repository = createInventoryRepository(db);
    const buy = (item: ItemCode = 'LINH_THAO', quantity = 1) =>
      ({ version: 1, type: 'shop_buy', requestId: randomUUID(), shop, item, quantity } as const);
    const deadline = () => AbortSignal.timeout(5000);
    const wallet = (balance: string) => db.query(`INSERT INTO character_wallets(character_id,linh_thach)
      VALUES ($1,$2) ON CONFLICT(character_id) DO UPDATE SET linh_thach = EXCLUDED.linh_thach`, [a.characterId, balance]);
    const count = async () => (await db.query<{ count: number }>(`SELECT count(*)::int FROM character_inventory_operations
      WHERE character_id = $1 AND fingerprint LIKE 'purchase:%'`, [a.characterId])).rows[0].count;
    const active = () => true;

    await t.test('scoped ownership, invalid product and quantity, funds, BIGINT and exact balance', async () => {
      assert.deepEqual(await repository.purchase({ ...a, accountId: b.accountId }, buy(), active, deadline()), { reason: 'DENIED' });
      assert.deepEqual(await repository.purchase(a, buy(), () => false, deadline()), { reason: 'DENIED' });
      assert.deepEqual(await repository.purchase(a, buy('LINH_THU_HACH'), active, deadline()), { reason: 'INVALID_PRODUCT' });
      assert.deepEqual(await repository.purchase(a, buy('THANH_MOC_Y', 2), active, deadline()), { reason: 'INVALID_QUANTITY' });
      assert.deepEqual(await repository.purchase(a, buy(), active, deadline()), { reason: 'FUNDS' });
      assert.equal(await count(), 0);
      await wallet('9223372036854775807');
      const large = await repository.purchase(a, buy('HOI_LINH_DAN', 2), active, deadline());
      assert('inventory' in large && !large.replay && large.total === '10');
      assert.equal(large.inventory.balance, '9223372036854775797');
      await wallet('3');
      const exact = await repository.purchase(a, buy(), active, deadline());
      assert('inventory' in exact && exact.inventory.balance === '0' && exact.total === '3');
    });

    await t.test('row locking serializes competing purchases, duplicate IDs and pickup', async () => {
      await wallet('5');
      const contenders = await Promise.all([buy('HOI_SINH_DAN'), buy('HOI_LINH_DAN')].map(order =>
        repository.purchase(a, order, active, deadline())));
      assert.equal(contenders.filter(r => 'total' in r).length, 1);
      assert.equal(contenders.filter(r => 'reason' in r && r.reason === 'FUNDS').length, 1);
      await wallet('20');
      const order = buy();
      const duplicate = await Promise.all([1, 2].map(() => repository.purchase(a, order, active, deadline())));
      assert.deepEqual(duplicate.map(result => 'replay' in result && result.replay).sort(), [false, true]);
      assert.deepEqual(await repository.purchase(a, { ...order, quantity: 2 }, active, deadline()), { reason: 'CONFLICT' });
      assert.deepEqual(await repository.purchase(a, { ...order, item: 'HOI_SINH_DAN' }, active, deadline()), { reason: 'CONFLICT' });
      assert.deepEqual(await repository.purchase(b, order, active, deadline(), true), { reason: 'NO_RECEIPT' });
      const before = (await repository.load(a))!;
      assert.equal(before.balance, '17');
      assert.deepEqual(before.items.filter(i => i.code === 'LINH_THAO').map(i => i.quantity), [2]);
      const dropId = randomUUID();
      const eventId = randomUUID();
      await db.query('INSERT INTO character_experience_rewards(event_id,character_id,experience_awarded) VALUES($1,$2,1)',
        [eventId, a.characterId]);
      await db.query(`INSERT INTO character_loot_drops(id,source_event_id,character_id,map_id,ordinal,quantity,x,y,expires_at)
        VALUES($1,$2,$3,$4,0,5,340,385,now() + INTERVAL '30 seconds')`, [dropId, eventId, a.characterId, a.mapId]);
      const results = await Promise.all([
        repository.purchase(a, buy('HOI_LINH_DAN'), active, deadline()),
        repository.act(a, { version: 1, type: 'inventory_action', requestId: randomUUID(), operation: 'pickup', dropId },
          { active, starter: active, pickup: active, use: () => undefined, useWritten() {} }, deadline()),
      ]);
      assert(results.every(r => 'inventory' in r));
      assert.equal((await repository.load(a))?.balance, '17');
    });

    await t.test('full bag and late controller revocation roll back all purchase writes', async () => {
      const before = (await repository.load(a))!;
      const receipts = await count();
      let checks = 0;
      await assert.rejects(repository.purchase(a, buy('THANH_MOC_Y'), () => ++checks < 3, deadline()),
        { code: 'SHOP_AUTHORITY_ENDED' });
      assert.deepEqual(await repository.load(a), before);
      await db.query(`INSERT INTO inventory_items(id,character_id,item_code,max_stack,quantity,inventory_slot)
        SELECT gen_random_uuid(),$1,'THANH_PHONG_KIEM',1,1,s FROM generate_series(0,29) s
        WHERE NOT EXISTS (SELECT 1 FROM inventory_items WHERE character_id = $1 AND inventory_slot = s)`, [a.characterId]);
      await db.query("UPDATE inventory_items SET quantity = 19 WHERE character_id = $1 AND item_code = 'HOI_LINH_DAN'", [a.characterId]);
      const full = (await repository.load(a))!;
      assert.deepEqual(await repository.purchase(a, buy('HOI_LINH_DAN', 2), active, deadline()), { reason: 'FULL' });
      assert.deepEqual(await repository.load(a), full);
      assert.equal(await count(), receipts);
    });

    await t.test('lost commit acknowledgement reconciles once and the old controller gets no callbacks', async () => {
      const queue = createRewardQueue(characters.grantExperience, assert.fail);
      const before = (await repository.load(a))!;
      const receipts = await count();
      const resultFrames: ShopServerMessage[] = [];
      let old = true;
      let range = false;
      const attempts: boolean[] = [];
      const runtime = createInventoryGameplay({ ...repository, async purchase(...args) {
        const result = await repository.purchase(...args);
        attempts.push(args[4] ?? false);
        if (attempts.length === 1) {
          assert('inventory' in result && !result.replay);
          old = false;
          runtime.closeShop('player');
          throw new DatabaseError('SHOP_COMMIT_UNKNOWN');
        }
        return result;
      } }, queue, {
        owner: () => ({ ...a, progress: { level: 1, experience: '0' } }),
        alive: active, starter: active, shopRange: () => range, pickup: active, prepareUse: () => 'DENIED', equipped: assert.fail,
        send(_id, frame) { if ('shop' in frame) resultFrames.push(frame); },
      });
      runtime.attach('player', before);
      runtime.shop('player', { version: 1, type: 'shop_open', shop }, () => old);
      assert.equal(resultFrames.pop()?.type, 'shop_closed');
      range = true;
      runtime.shop('player', { version: 1, type: 'shop_open', shop }, () => old);
      assert.equal(resultFrames.pop()?.type, 'shop_catalog');
      const order = buy();
      runtime.shop('player', order, () => old);
      await queue.close(performance.now() + 4000);
      assert.deepEqual(resultFrames, []);
      assert.deepEqual(attempts, [false, true]);
      assert.equal(runtime.readEconomy().reconciled, 1);
      assert.equal(runtime.readEconomy().spentCurrency, '3');
      assert.equal(await count(), receipts + 1);
      const reopened = createDatabase(config, schema);
      try {
        const fresh = createInventoryRepository(reopened);
        const recovered = await fresh.purchase(a, order, () => false, deadline(), true);
        assert('inventory' in recovered && recovered.replay);
        assert.equal(recovered.inventory.balance, '14');
        assert.equal(recovered.inventory.items.find(i => i.code === 'LINH_THAO')?.quantity, 3);
        assert.deepEqual(await fresh.load(a), recovered.inventory);
      } finally { await reopened.close(); }
    });

    await t.test('unknown outcome without a receipt needs an explicit retry with the original UUID', async () => {
      const queue = createRewardQueue(characters.grantExperience, assert.fail);
      const before = (await repository.load(a))!;
      const receipts = await count();
      const frames: ShopServerMessage[] = [];
      const order = buy();
      const runtime = createInventoryGameplay({ ...repository, purchase(...args) {
        if (!args[4]) throw new DatabaseError('SHOP_COMMIT_UNKNOWN');
        return repository.purchase(...args);
      } }, queue, {
        owner: () => ({ ...a, progress: { level: 1, experience: '0' } }),
        alive: active, starter: active, shopRange: active, pickup: active, prepareUse: () => 'DENIED',
        equipped: assert.fail, send(_id, frame) { if ('shop' in frame) frames.push(frame); },
      });
      runtime.shop('player', { version: 1, type: 'shop_open', shop }, active);
      runtime.shop('player', order, active);
      await queue.close(performance.now() + 4000);
      assert.deepEqual(frames.at(-1), { version: 1, type: 'shop_result', shop, requestId: order.requestId,
        status: 'rejected', reason: 'NO_RECEIPT' });
      assert.equal(runtime.readEconomy().reconciledWithoutReceipt, 1);
      assert.deepEqual(await repository.load(a), before);
      assert.equal(await count(), receipts);
      const retry = await repository.purchase(a, order, active, deadline());
      assert('inventory' in retry && !retry.replay && retry.inventory.balance === '11');
      assert.equal(await count(), receipts + 1);
    });
  } finally {
    await db.close();
    await admin.query('DROP SCHEMA ' + schemaIdentifier(schema) + ' CASCADE');
    await admin.close();
  }
});
