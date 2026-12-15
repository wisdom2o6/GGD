import { ITEMS, type ItemCode } from '../../shared/items.ts';
import { MOC_LINH_SHOP, type ShopProduct } from '../../shared/shopProtocol.ts';
import { JADE_FOREST } from '../../shared/worldMap.ts';

const prices = {
  HOI_SINH_DAN: 5n,
  HOI_LINH_DAN: 5n,
  LINH_THAO: 3n,
  THANH_PHONG_KIEM: 15n,
  THANH_MOC_Y: 12n,
  TU_LINH_NGOC: 18n,
} satisfies Partial<Record<ItemCode, bigint>>;

export const SHOP = {
  id: MOC_LINH_SHOP, npc: 'moc-linh', mapId: JADE_FOREST.id, available: true,
  products: Object.entries(prices).map(([key, price]): ShopProduct => {
    const item = key as keyof typeof prices;
    return { item, unitPrice: price.toString(), maxQuantity: ITEMS[item].stack === 1 ? 1 : 20, minLevel: ITEMS[item].level };
  }),
} as const;

export function purchaseTerms(item: ItemCode, quantity: number) {
  const product = SHOP.products.find(product => product.item === item);
  if (!product) return { reason: 'INVALID_PRODUCT' } as const;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > product.maxQuantity) {
    return { reason: 'INVALID_QUANTITY' } as const;
  }
  return { total: BigInt(product.unitPrice) * BigInt(quantity), minLevel: product.minLevel ?? 1 };
}
