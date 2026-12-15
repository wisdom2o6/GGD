import { HUYEN_CO_RUINS } from './worldMap.ts';
import { EQUIPMENT_SLOTS, INVENTORY_CAPACITY, LOOT_CAPACITY, ITEMS, isItemCode, type InventoryView, type LootCode } from './items.ts';
import { validExperience } from './rpg.ts';

export const AUTH_INVENTORY_PROTOCOL = 'ggd-auth-character-v1-compact-inventory-1';
export const AUTH_CLASSES_PROTOCOL = 'ggd-auth-character-v1-compact-classes-1';
export const AUTH_WORLD_PROTOCOL = 'ggd-auth-character-v1-compact-world-1';
export const isInventoryProtocol = (protocol: string) => protocol === AUTH_INVENTORY_PROTOCOL || protocol === AUTH_CLASSES_PROTOCOL || protocol === AUTH_WORLD_PROTOCOL;
export type InventoryOperation =
  | { operation: 'pickup'; dropId: string }
  | { operation: 'use' | 'equip' | 'unequip'; itemId: string }
  | { operation: 'move'; itemId: string; to: number }
  | { operation: 'starter' };
export type InventoryAction = { version: 1; type: 'inventory_action'; requestId: string } & InventoryOperation;
export type InventoryFailure = 'DENIED' | 'FULL' | 'COOLDOWN' | 'FULL_RESOURCE' | 'BUSY' | 'UNAVAILABLE';
export type InventoryServerMessage = { version: 1; requestId?: string } & (
  { type: 'inventory_state'; inventory: InventoryView; acquired?: { code: LootCode; quantity: number } } |
  { type: 'inventory_rejected'; reason: InventoryFailure }
);
export function inventoryUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value);
}
const slot = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < INVENTORY_CAPACITY;
const lootCode = (code: unknown): code is LootCode => code === 'LINH_THACH' || isItemCode(code);
const lootQuantity = (quantity: unknown): quantity is number =>
  typeof quantity === 'number' && Number.isInteger(quantity) && quantity > 0 && quantity <= 99;

export function parseInventoryAction(value: Record<string, unknown> | undefined): InventoryAction | null | undefined {
  if (value?.type !== 'inventory_action') return;
  if (value.version !== 1 || !inventoryUuid(value.requestId)) return null;
  const { operation, itemId, dropId, to, requestId } = value;
  const keyCount = Object.keys(value).length;
  const base = { version: 1, type: 'inventory_action', requestId } as const;
  if (operation === 'starter' && keyCount === 4) return { ...base, operation };
  if (operation === 'pickup' && keyCount === 5 && inventoryUuid(dropId)) return { ...base, operation, dropId };
  if (!inventoryUuid(itemId)) return null;
  if ((operation === 'use' || operation === 'equip' || operation === 'unequip') && keyCount === 5) return { ...base, operation, itemId };
  if (operation === 'move' && keyCount === 6 && slot(to)) return { ...base, operation, itemId, to };
  return null;
}

export function parseInventoryState(value: Record<string, unknown> | undefined): InventoryServerMessage | undefined {
  if (value?.version !== 1 || (value.requestId !== undefined && !inventoryUuid(value.requestId))) return;
  const { requestId } = value;
  const base = { version: 1, requestId } as const;
  if (value.type === 'inventory_rejected') {
    const reason = value.reason as InventoryFailure;
    if (['DENIED', 'FULL', 'COOLDOWN', 'FULL_RESOURCE', 'BUSY', 'UNAVAILABLE'].includes(reason)) {
      return { ...base, type: value.type, reason };
    }
  }
  if (value.type !== 'inventory_state' || !value.inventory || typeof value.inventory !== 'object') return;
  const inventory = value.inventory as InventoryView;
  if (!validExperience(inventory.balance) || typeof inventory.starterClaimed !== 'boolean' ||
      !Array.isArray(inventory.items) || inventory.items.length > INVENTORY_CAPACITY + EQUIPMENT_SLOTS.length ||
      !Array.isArray(inventory.drops) || inventory.drops.length > LOOT_CAPACITY) return;
  const ids = new Set<string>();
  const slots = new Set<number | string>();
  for (const item of inventory.items) {
    if (!item || !inventoryUuid(item.id) || ids.has(item.id) || !isItemCode(item.code) ||
        !lootQuantity(item.quantity) || item.quantity > ITEMS[item.code].stack) return;
    const location = item.equipped ?? item.slot;
    if (location === null || slots.has(location)) return;
    if (item.equipped === null ? !slot(item.slot) :
      item.slot !== null || !EQUIPMENT_SLOTS.includes(item.equipped) || ITEMS[item.code].slot !== item.equipped || item.quantity !== 1) return;
    slots.add(location);
    ids.add(item.id);
  }
  for (const drop of inventory.drops) {
    if (!drop || !inventoryUuid(drop.id) || ids.has(drop.id) || !lootCode(drop.code) || !lootQuantity(drop.quantity) ||
        (drop.mapId !== undefined && drop.mapId !== HUYEN_CO_RUINS.id) || !Number.isFinite(drop.x) || drop.x < 0 || drop.x > (drop.mapId ? HUYEN_CO_RUINS.width : 2400) ||
        !Number.isFinite(drop.y) || drop.y < 0 || drop.y > (drop.mapId ? HUYEN_CO_RUINS.height : 2400) ||
        !Number.isSafeInteger(drop.expiresAt) || drop.expiresAt <= 0) return;
    ids.add(drop.id);
  }
  const acquired = value.acquired as { code: LootCode; quantity: number } | undefined;
  if (acquired !== undefined && (!acquired || !lootCode(acquired.code) || !lootQuantity(acquired.quantity))) return;
  return { ...base, type: value.type, inventory, acquired };
}
