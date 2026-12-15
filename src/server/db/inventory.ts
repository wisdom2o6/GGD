import { randomUUID } from 'node:crypto';
import { INVENTORY_CAPACITY, ITEMS, LOOT_CAPACITY, type EquipmentSlot, type GroundDrop, type InventoryView,
  type ItemCode, type LootCode, type OwnedItem, type Resource } from '../../shared/items.ts';
import type { InventoryAction, InventoryFailure } from '../../shared/inventoryProtocol.ts';
import type { Purchase, ShopFailure } from '../../shared/shopProtocol.ts';
import { JADE_FOREST } from '../../shared/worldMap.ts';
import { LOOT_RULES, starterSupplies, type LootOutcome } from '../characters/loot.ts';
import { isClassCode } from '../../shared/classCombat.ts';
import { SHOP, purchaseTerms } from '../characters/shop.ts';
import { DatabaseError, type Database, type SqlExecutor } from './database.ts';
import { lockExperienceCharacter, scopeParameters, type CharacterScope } from './experience.ts';

interface ItemRow { id: string; item_code: ItemCode; quantity: number; inventory_slot: number | null; equipped_slot: EquipmentSlot | null }
interface DropRow { map_id: string; id: string; item_code: ItemCode | null; quantity: number; x: number; y: number; expires_at: Date }
interface Wallet { linh_thach: string; starter_claimed: boolean }
const toDrop = (row: DropRow): GroundDrop => ({ id: row.id, code: row.item_code ?? 'LINH_THACH', quantity: row.quantity,
  x: row.x, y: row.y, expiresAt: row.expires_at.getTime(),
  ...(row.map_id === JADE_FOREST.id ? {} : { mapId: row.map_id }) });

export async function readItems(sql: SqlExecutor, characterId: string) {
  const { rows } = await sql.query<ItemRow>(`SELECT id,item_code,quantity,inventory_slot,equipped_slot
    FROM inventory_items WHERE character_id = $1 ORDER BY inventory_slot NULLS LAST, equipped_slot`, [characterId]);
  return rows.map((row): OwnedItem => ({ id: row.id, code: row.item_code, quantity: row.quantity,
    slot: row.inventory_slot, equipped: row.equipped_slot }));
}

export async function debitWallet(sql: SqlExecutor, characterId: string, total: string) {
  const debit = await sql.query(`UPDATE character_wallets SET linh_thach = linh_thach - $2::bigint
    WHERE character_id = $1 AND linh_thach >= $2::bigint`, [characterId, total]);
  if (debit.rowCount !== 1) throw new DatabaseError('WALLET_CHANGED');
}

export async function readInventory(sql: SqlExecutor, characterId: string): Promise<InventoryView> {
  const items = await readItems(sql, characterId);
  const { rows: [wallet] } = await sql.query<Wallet>(
    'SELECT linh_thach,starter_claimed FROM character_wallets WHERE character_id = $1', [characterId]);
  const { rows } = await sql.query<DropRow>(`SELECT id,map_id,item_code,quantity,x,y,expires_at FROM character_loot_drops
    WHERE character_id = $1 AND claimed_at IS NULL AND expires_at > clock_timestamp()
    ORDER BY expires_at,id LIMIT $2`, [characterId, LOOT_CAPACITY]);
  return { items, balance: wallet?.linh_thach ?? '0', starterClaimed: wallet?.starter_claimed ?? false, drops: rows.map(toDrop) };
}

export async function insertDrops(sql: SqlExecutor, characterId: string, source: string, outcome: LootOutcome) {
  const { rows: [active] } = await sql.query<{ count: number }>(`SELECT count(*)::int AS count FROM character_loot_drops
    WHERE character_id = $1 AND claimed_at IS NULL AND expires_at > clock_timestamp()`, [characterId]);
  if (active.count + outcome.drops.length > LOOT_CAPACITY) return;
  const { x, y } = outcome.position;
  for (const [ordinal, drop] of outcome.drops.entries()) {
    await sql.query(`INSERT INTO character_loot_drops
      (id,source_event_id,character_id,map_id,ordinal,item_code,quantity,x,y,expires_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,clock_timestamp() + $10 * INTERVAL '1 millisecond')`,
    [drop.id, source, characterId, outcome.mapId ?? JADE_FOREST.id, ordinal, drop.code === 'LINH_THACH' ? null : drop.code,
      drop.quantity, x, y, LOOT_RULES.lifetimeMs]);
  }
}

function freeSlot(items: OwnedItem[]) {
  const occupied = new Set(items.map(item => item.slot));
  for (let slot = 0; slot < INVENTORY_CAPACITY; slot++) if (!occupied.has(slot)) return slot;
}

async function addItems(sql: SqlExecutor, characterId: string, current: OwnedItem[],
  additions: readonly { code: ItemCode; quantity: number }[]) {
  const plan = current.map(item => ({ ...item }));
  for (const { code, quantity } of additions) {
    let remaining = quantity;
    const max = ITEMS[code].stack;
    for (const item of plan) {
      if (item.code !== code || item.slot === null) continue;
      const added = Math.min(max - item.quantity, remaining);
      item.quantity += added;
      remaining -= added;
      if (!remaining) break;
    }
    while (remaining > 0) {
      const slot = freeSlot(plan);
      if (slot === undefined) return false;
      const amount = Math.min(remaining, max);
      plan.push({ id: randomUUID(), code, quantity: amount, slot, equipped: null });
      remaining -= amount;
    }
  }
  const existing = new Map(current.map(item => [item.id, item.quantity]));
  for (const item of plan) {
    const quantity = existing.get(item.id);
    if (quantity === undefined) {
      await sql.query(`INSERT INTO inventory_items(id,character_id,item_code,max_stack,quantity,inventory_slot)
        VALUES($1,$2,$3,$4,$5,$6)`, [item.id, characterId, item.code, ITEMS[item.code].stack, item.quantity, item.slot]);
    } else if (quantity !== item.quantity) {
      await sql.query('UPDATE inventory_items SET quantity = $3 WHERE id = $1 AND character_id = $2',
        [item.id, characterId, item.quantity]);
    }
  }
  return true;
}

type ActResult = { inventory: InventoryView; replay: boolean; effect?: Resource; acquired?: { code: LootCode; quantity: number } } |
  { reason: InventoryFailure };
type PurchaseResult = { inventory: InventoryView; replay: boolean; total: string } | { reason: ShopFailure };

interface Authorization {
  active: () => boolean;
  starter: () => boolean;
  pickup: (drop: GroundDrop) => boolean;
  use: (resource: Resource) => InventoryFailure | undefined;
  useWritten: () => void;
}

function fingerprint(action: InventoryAction) {
  if (action.operation === 'starter') return 'starter';
  if (action.operation === 'pickup') return 'pickup:' + action.dropId;
  return [action.operation, action.itemId, action.operation === 'move' ? action.to : ''].join(':');
}

export function createInventoryRepository(db: Database) {
  return {
    load(scope: CharacterScope, signal?: AbortSignal) {
      return db.transaction(async sql => {
        const { rowCount } = await sql.query('SELECT 1 FROM characters WHERE id = $1 AND account_id = $2 AND map_id = $3',
          scopeParameters(scope));
        return rowCount ? readInventory(sql, scope.characterId) : undefined;
      }, { background: true, signal });
    },

    purchase(scope: CharacterScope, purchase: Purchase, authorized: () => boolean, signal: AbortSignal, receiptOnly = false) {
      return db.transaction(async (sql): Promise<PurchaseResult> => {
        if (purchase.shop !== SHOP.id) return { reason: 'DENIED' };
        // The same scoped row lock serializes all inventory and reward mutations.
        const progress = await lockExperienceCharacter(sql, scope);
        if (!progress) return { reason: 'DENIED' };
        const id = scope.characterId;
        const key = ['purchase', purchase.shop, purchase.item, purchase.quantity, ''].join(':');
        const { rows: [receipt] } = await sql.query<{ fingerprint: string }>(
          'SELECT fingerprint FROM character_inventory_operations WHERE character_id = $1 AND request_id = $2',
          [id, purchase.requestId]);
        if (receipt) {
          if (!receipt.fingerprint.startsWith(key)) return { reason: 'CONFLICT' };
          return { inventory: await readInventory(sql, id), replay: true, total: receipt.fingerprint.slice(key.length) };
        }
        if (receiptOnly) return { reason: 'NO_RECEIPT' };
        if (!SHOP.available || !authorized()) return { reason: 'DENIED' };
        const terms = purchaseTerms(purchase.item, purchase.quantity);
        if (terms.reason) return { reason: terms.reason };
        if (progress.level < terms.minLevel) return { reason: 'LEVEL_REQUIRED' };
        const { rows: [wallet] } = await sql.query<Wallet>(
          'SELECT linh_thach,starter_claimed FROM character_wallets WHERE character_id = $1', [id]);
        if (!wallet || BigInt(wallet.linh_thach) < terms.total) return { reason: 'FUNDS' };
        const items = await readItems(sql, id);
        if (!authorized()) return { reason: 'DENIED' };
        if (!await addItems(sql, id, items, [{ code: purchase.item, quantity: purchase.quantity }])) return { reason: 'FULL' };
        const total = terms.total.toString();
        await debitWallet(sql, id, total);
        await sql.query(`INSERT INTO character_inventory_operations(character_id,request_id,fingerprint)
          VALUES($1,$2,$3)`, [id, purchase.requestId, key + total]);
        const inventory = await readInventory(sql, id);
        if (!authorized()) throw new DatabaseError('SHOP_AUTHORITY_ENDED');
        return { inventory, replay: false, total };
      }, { signal, background: true, uncertainCommitCode: 'SHOP_COMMIT_UNKNOWN' });
    },

    act(scope: CharacterScope, action: InventoryAction, auth: Authorization, signal: AbortSignal) {
      return db.transaction(async (sql): Promise<ActResult> => {
        const progress = await lockExperienceCharacter(sql, scope);
        if (!progress) return { reason: 'DENIED' };
        const id = scope.characterId;
        const key = fingerprint(action);
        const { rows: [receipt] } = await sql.query<{ fingerprint: string; effect: Resource | null }>(
          'SELECT fingerprint,effect FROM character_inventory_operations WHERE character_id = $1 AND request_id = $2',
          [id, action.requestId]);
        if (receipt) return receipt.fingerprint === key ?
          { inventory: await readInventory(sql, id), effect: receipt.effect ?? undefined, replay: true } : { reason: 'DENIED' };
        if (!auth.active()) return { reason: 'DENIED' };

        const items = await readItems(sql, id);
        if (!auth.active()) return { reason: 'DENIED' };
        let acquired: { code: LootCode; quantity: number } | undefined;
        let effect: Resource | undefined;

        if (action.operation === 'pickup') {
          const { rows: [row] } = await sql.query<DropRow>(`SELECT id,map_id,item_code,quantity,x,y,expires_at
            FROM character_loot_drops WHERE id = $1 AND character_id = $2
            AND claimed_at IS NULL AND expires_at > clock_timestamp()`, [action.dropId, id]);
          if (!row || !auth.pickup(toDrop(row))) return { reason: 'DENIED' };
          if (row.item_code) {
            if (!await addItems(sql, id, items, [{ code: row.item_code, quantity: row.quantity }])) return { reason: 'FULL' };
          } else {
            await sql.query(`INSERT INTO character_wallets(character_id,linh_thach) VALUES ($1,$2)
              ON CONFLICT(character_id) DO UPDATE SET linh_thach = character_wallets.linh_thach + EXCLUDED.linh_thach`, [id, row.quantity]);
          }
          const claim = await sql.query(`UPDATE character_loot_drops SET claimed_at = clock_timestamp()
            WHERE id = $1 AND claimed_at IS NULL AND expires_at > clock_timestamp()`, [row.id]);
          if (claim.rowCount !== 1) throw new DatabaseError('LOOT_EXPIRED');
          acquired = { code: row.item_code ?? 'LINH_THACH', quantity: row.quantity };
        } else if (action.operation === 'starter') {
          const { rows: [wallet] } = await sql.query<Wallet>(
            'SELECT linh_thach,starter_claimed FROM character_wallets WHERE character_id = $1', [id]);
          if (!wallet || wallet.starter_claimed || BigInt(wallet.linh_thach) < BigInt(LOOT_RULES.stone) || !auth.starter()) {
            return { reason: 'DENIED' };
          }
          const { rows: [character] } = await sql.query<{ code: string }>(`SELECT cl.code FROM characters c
            JOIN character_classes cl ON cl.id = c.class_id WHERE c.id = $1`, [id]);
          if (!isClassCode(character?.code) || !auth.starter()) return { reason: 'DENIED' };
          if (!await addItems(sql, id, items, starterSupplies(character.code))) return { reason: 'FULL' };
          await sql.query('UPDATE character_wallets SET starter_claimed = TRUE WHERE character_id = $1', [id]);
        } else {
          const item = items.find(item => item.id === action.itemId);
          if (!item) return { reason: 'DENIED' };
          const definition = ITEMS[item.code];
          if (action.operation === 'use') {
            if (item.slot === null || !definition.effect) return { reason: 'DENIED' };
            effect = definition.effect.resource;
            const rejected = auth.use(effect);
            if (rejected) return { reason: rejected };
            if (item.quantity === 1) await sql.query('DELETE FROM inventory_items WHERE id = $1 AND character_id = $2', [item.id, id]);
            else await sql.query('UPDATE inventory_items SET quantity = quantity - 1 WHERE id = $1 AND character_id = $2', [item.id, id]);
          } else if (action.operation === 'equip') {
            if (item.slot === null || !definition.slot || progress.level < (definition.level ?? 1)) return { reason: 'DENIED' };
            const { rows: [character] } = await sql.query<{ code: string }>(`SELECT cl.code FROM characters c
              JOIN character_classes cl ON cl.id = c.class_id WHERE c.id = $1`, [id]);
            if (!auth.active() || (definition.allowedClass && character?.code !== definition.allowedClass)) return { reason: 'DENIED' };
            const previous = items.find(other => other.equipped === definition.slot);
            if (previous) await sql.query('UPDATE inventory_items SET inventory_slot = $2, equipped_slot = NULL WHERE id = $1',
              [previous.id, item.slot]);
            await sql.query('UPDATE inventory_items SET inventory_slot = NULL, equipped_slot = $2 WHERE id = $1', [item.id, definition.slot]);
          } else if (action.operation === 'unequip') {
            if (!item.equipped) return { reason: 'DENIED' };
            const slot = freeSlot(items);
            if (slot === undefined) return { reason: 'FULL' };
            await sql.query('UPDATE inventory_items SET inventory_slot = $2, equipped_slot = NULL WHERE id = $1', [item.id, slot]);
          } else if (action.operation === 'move') {
            if (item.slot === null || item.slot === action.to) return { reason: 'DENIED' };
            const other = items.find(row => row.slot === action.to);
            if (other) await sql.query('UPDATE inventory_items SET inventory_slot = $2 WHERE id = $1', [other.id, item.slot]);
            await sql.query('UPDATE inventory_items SET inventory_slot = $2 WHERE id = $1', [item.id, action.to]);
          }
        }
        await sql.query(`INSERT INTO character_inventory_operations(character_id,request_id,fingerprint,effect)
          VALUES($1,$2,$3,$4)`, [id, action.requestId, key, effect ?? null]);
        if (effect) auth.useWritten();
        return { inventory: await readInventory(sql, id), replay: false, effect, acquired };
      }, { signal, background: true, uncertainCommitCode: 'INVENTORY_COMMIT_UNKNOWN' });
    },
  };
}
export type InventoryRepository = ReturnType<typeof createInventoryRepository>;
