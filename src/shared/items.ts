import type { EffectiveStats } from './rpg.ts';
import type { Vec2 } from './math.ts';
import type { ClassCode } from './classCombat.ts';

export const INVENTORY_CAPACITY = 30;
export const LOOT_CAPACITY = 48;
export const PICKUP_RADIUS = 90;
export const EQUIPMENT_SLOTS = ['WEAPON', 'ARMOR', 'ACCESSORY'] as const;
export type EquipmentSlot = typeof EQUIPMENT_SLOTS[number];
export type Resource = 'HP' | 'MP';
export type ItemRarity = 'COMMON' | 'UNCOMMON' | 'RARE' | 'EPIC';
export type ItemCode = 'LINH_THAO' | 'LINH_THU_HACH' | 'HOI_SINH_DAN' | 'HOI_LINH_DAN' |
  'THANH_PHONG_KIEM' | 'THANH_MOC_Y' | 'TU_LINH_NGOC' | 'THANH_LINH_TRUONG' | 'HUYEN_TRAN_BAN';
export type LootCode = ItemCode | 'LINH_THACH';
interface ItemDefinition {
  name: string; description: string; rarity: ItemRarity; stack: number; icon: string;
  category: 'MATERIAL' | 'EQUIPMENT' | 'CONSUMABLE';
  slot?: EquipmentSlot; level?: number; allowedClass?: ClassCode;
  modifiers?: Partial<EffectiveStats>; effect?: { resource: Resource; amount: number };
}
export const ITEMS: Record<ItemCode, ItemDefinition> = {
  LINH_THAO: { name: 'Linh Thảo', description: 'Dược thảo thu hái tại Bích Lâm.', category: 'MATERIAL',
    rarity: 'COMMON', stack: 99, icon: 'herb' },
  LINH_THU_HACH: { name: 'Linh Thú Hạch', description: 'Tinh hạch từ Linh Thú Bích Lâm.', category: 'MATERIAL',
    rarity: 'UNCOMMON', stack: 99, icon: 'gem' },
  HOI_SINH_DAN: { name: 'Hồi Sinh Đan', description: 'Hồi tối đa 30 sinh lực khi còn sống.', category: 'CONSUMABLE',
    rarity: 'COMMON', stack: 20, icon: 'hp', effect: { resource: 'HP', amount: 30 } },
  HOI_LINH_DAN: { name: 'Hồi Linh Đan', description: 'Hồi tối đa 30 linh lực.', category: 'CONSUMABLE',
    rarity: 'COMMON', stack: 20, icon: 'mp', effect: { resource: 'MP', amount: 30 } },
  THANH_PHONG_KIEM: { name: 'Thanh Phong Kiếm', description: 'Kiếm Kiếm Tu, tăng 5 công.', category: 'EQUIPMENT',
    rarity: 'UNCOMMON', stack: 1, icon: 'sword', slot: 'WEAPON', level: 1, allowedClass: 'SWORD_CULTIVATOR', modifiers: { attack: 5 } },
  THANH_MOC_Y: { name: 'Thanh Mộc Y', description: 'Áo dùng chung, tăng 3 thủ.', category: 'EQUIPMENT',
    rarity: 'UNCOMMON', stack: 1, icon: 'armor', slot: 'ARMOR', level: 1, modifiers: { defense: 3 } },
  TU_LINH_NGOC: { name: 'Tụ Linh Ngọc', description: 'Ngọc dùng chung, tăng 20 linh lực tối đa.', category: 'EQUIPMENT',
    rarity: 'UNCOMMON', stack: 1, icon: 'gem', slot: 'ACCESSORY', level: 1, modifiers: { maxMp: 20 } },
  THANH_LINH_TRUONG: { name: 'Thanh Linh Trượng', description: 'Trượng Pháp Tu, tăng 5 công.', category: 'EQUIPMENT',
    rarity: 'UNCOMMON', stack: 1, icon: 'staff', slot: 'WEAPON', level: 1, allowedClass: 'SPELL_CULTIVATOR', modifiers: { attack: 5 } },
  HUYEN_TRAN_BAN: { name: 'Huyền Trận Bàn', description: 'Trận bàn của Trận Sư, tăng 5 công.', category: 'EQUIPMENT',
    rarity: 'UNCOMMON', stack: 1, icon: 'formation', slot: 'WEAPON', level: 1, allowedClass: 'FORMATION_MASTER', modifiers: { attack: 5 } },
};
export const isItemCode = (code: unknown): code is ItemCode => typeof code === 'string' && Object.hasOwn(ITEMS, code);
export const lootName = (code: LootCode) => code === 'LINH_THACH' ? 'Linh Thạch' : ITEMS[code].name;
export const itemIcon = (code: LootCode) => '/icons/inventory.svg#' + (code === 'LINH_THACH' ? 'coin' : ITEMS[code].icon);

export interface OwnedItem { id: string; code: ItemCode; quantity: number; slot: number | null; equipped: EquipmentSlot | null }
export interface GroundDrop extends Vec2 { id: string; code: LootCode; quantity: number; expiresAt: number; mapId?: string }
export interface InventoryView { items: OwnedItem[]; balance: string; drops: GroundDrop[]; starterClaimed: boolean }

export function equipmentBonuses(items: readonly OwnedItem[]) {
  const bonuses = { attack: 0, defense: 0, maxHp: 0, maxMp: 0 };
  for (const item of items) {
    const mods = item.equipped ? ITEMS[item.code].modifiers : undefined;
    if (!mods) continue;
    for (const key of ['attack', 'defense', 'maxHp', 'maxMp'] as const) bonuses[key] += mods[key] ?? 0;
  }
  return bonuses;
}
