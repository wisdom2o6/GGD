import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { GameWorld } from '../src/server/GameWorld.ts';
import { rollBeastLoot } from '../src/server/characters/loot.ts';
import { equipmentBonuses, type OwnedItem } from '../src/shared/items.ts';
import { parseInventoryAction, parseInventoryState } from '../src/shared/inventoryProtocol.ts';
import { effectiveStats } from '../src/shared/rpg.ts';

const base = { baseHp: 100, baseMp: 100, baseAttack: 10, baseDefense: 5, criticalRate: 0, criticalDamage: 1.5, moveSpeed: 350 };
const progress = { name: 'Kiếm Lâm', realm: 'Luyện Khí', realmStage: 1, experience: '0', level: 1, nextLevelExp: '40',
  base, effective: effectiveStats(base, 1) };
const sword: OwnedItem = { id: randomUUID(), code: 'THANH_PHONG_KIEM', quantity: 1, slot: null, equipped: 'WEAPON' };
const stone = { id: randomUUID(), code: 'LINH_THACH' as const, quantity: 5, x: 350, y: 450, expiresAt: Date.now() + 30000 };

test('private loot identity and provisional rolls are scoped and stable by enemy life', () => {
  const source = randomUUID();
  const drop = rollBeastLoot(source, { x: 700, y: 460 }, () => 1);
  assert.deepEqual(drop.drops.map(entry => [entry.code, entry.quantity]), [
    ['LINH_THACH', 5], ['LINH_THAO', 1], ['LINH_THU_HACH', 1], ['HOI_SINH_DAN', 1],
  ]);
  assert.equal(new Set(drop.drops.map(entry => entry.id)).size, 4);
  assert.deepEqual(drop, rollBeastLoot(source, drop.position, () => 1));
  assert.notEqual(drop.drops[0].id, rollBeastLoot(randomUUID(), drop.position, () => 999).drops[0].id);
  const world = new GameWorld('PVE', undefined, undefined, undefined, { forest: true });
  world.spawn('near', { x: 340, y: 460 });
  world.spawn('far', { x: 600, y: 460 });
  assert(world.canPickup('near', stone));
  assert(!world.canPickup('far', stone));
});

test('inventory protocol bounds DTOs and rejects forged quantities, owner, position and equipped values', () => {
  const action = { version: 1, type: 'inventory_action', requestId: randomUUID(), operation: 'pickup', dropId: stone.id };
  assert.deepEqual(parseInventoryAction(action), action);
  for (const extra of [{ quantity: 400 }, { x: 330 }, { characterId: randomUUID() }, { operation: 'give' }]) {
    assert.equal(parseInventoryAction({ ...action, ...extra }), null);
  }
  const inventory = { balance: '9007199254740993', starterClaimed: true, items: [sword], drops: [stone] };
  const frame = { version: 1, type: 'inventory_state', inventory };
  assert.equal(parseInventoryState(frame)?.type, 'inventory_state');
  assert.equal(parseInventoryState({ ...frame, inventory: { ...inventory, balance: '-1' } }), undefined);
  assert.equal(parseInventoryState({ ...frame, inventory: { ...inventory, items: [sword, sword] } }), undefined);
  assert.equal(parseInventoryState({ ...frame, inventory: { ...inventory, items: [{ ...sword, equipped: 'ARMOR' }] } }), undefined);
});

test('Forest equipment changes real damage, persists through levels, and max-resource toggles do not heal', () => {
  const simulate = (equip: boolean, armor = false) => {
    const world = new GameWorld('PVE', undefined, undefined, undefined, { forest: true });
    const items = equip ? [sword] : [];
    if (armor) items.push({ ...sword, code: 'THANH_MOC_Y', equipped: 'ARMOR' });
    world.spawn('one', { x: 665, y: 460 }, progress, equipmentBonuses(items));
    world.setInput('one', { version: 1, type: 'input', seq: 0, move: { x: 0, y: 0 },
      aim: { x: 1, y: 460 / 2400 }, action: { id: 0, type: 'ATTACK' } }, 0);
    for (let i = 0; i < 50; i++) world.step(1 / 60, i * 1000 / 60);
    return world;
  };
  const plain = simulate(false).snapshot(1000);
  const geared = simulate(true, true);
  const snapshot = geared.snapshot(1000);
  assert.equal(plain.enemies![0].hp - snapshot.enemies![0].hp, 5);
  assert.equal(snapshot.players[0].hp! - plain.players[0].hp!, 3);
  assert.equal(geared.updateProgress('one', { level: 2, experience: '0' })?.effective.attack, 17);
  geared.updateEquipment('one', { maxMp: 20 });
  assert.equal(geared.snapshot(1000).players[0].rpg?.maxMp, 124);
  assert.equal(geared.snapshot(1000).players[0].rpg?.mp, 100);
  const use = geared.prepareConsumable('one', 'MP');
  assert.equal(typeof use, 'function');
  geared.revokeController('one');
  if (typeof use === 'function') use();
  assert.equal(geared.snapshot(1000).players[0].rpg?.mp, 124);
  assert.equal(geared.prepareConsumable('one', 'HP'), 'COOLDOWN');
  geared.updateEquipment('one', {});
  geared.updateEquipment('one', { maxMp: 20 });
  assert.equal(geared.snapshot(1000).players[0].rpg?.mp, 104);
  const arena = new GameWorld();
  arena.spawn('one', undefined, progress, equipmentBonuses([sword]));
  assert.equal(arena.progression('one')?.effective.attack, 10);

  const replaced = simulate(false);
  const effect = replaced.prepareConsumable('one', 'HP');
  assert.equal(typeof effect, 'function');
  replaced.despawn('one');
  replaced.spawn('one', undefined, progress);
  if (typeof effect === 'function') effect();
  assert.equal(replaced.prepareConsumable('one', 'HP'), 'FULL_RESOURCE');
});
