import { inventoryUuid } from './inventoryProtocol.ts';
import { isItemCode, type ItemCode } from './items.ts';
import { validExperience } from './rpg.ts';

export const MOC_LINH_SHOP = 'moc-linh-supplies';
export interface ShopProduct { item: ItemCode; unitPrice: string; maxQuantity: number; minLevel?: number }
export interface Purchase { requestId: string; shop: typeof MOC_LINH_SHOP; item: ItemCode; quantity: number }
export type ShopAction =
  | { type: 'shop_open' | 'shop_close'; shop: typeof MOC_LINH_SHOP }
  | ({ type: 'shop_buy' | 'shop_status' } & Purchase);
export type ShopClientMessage = { version: 1 } & ShopAction;

const failures = ['DENIED', 'INVALID_PRODUCT', 'INVALID_QUANTITY', 'LEVEL_REQUIRED', 'FUNDS', 'FULL',
  'CONFLICT', 'BUSY', 'UNCONFIRMED', 'NO_RECEIPT'] as const;
export type ShopFailure = typeof failures[number];
export type ShopServerMessage = { version: 1; shop: typeof MOC_LINH_SHOP } & (
  { type: 'shop_catalog'; available: boolean; products: ShopProduct[] } |
  { type: 'shop_closed'; reason: 'DENIED' | 'UNAVAILABLE' } |
  { type: 'shop_result'; requestId: string } & (
    { status: 'committed'; item: ItemCode; quantity: number; total: string } |
    { status: 'rejected'; reason: ShopFailure }
  )
);

export function parseShopClient(value: Record<string, unknown> | undefined): ShopClientMessage | null | undefined {
  const type = value?.type;
  if (type !== 'shop_open' && type !== 'shop_close' && type !== 'shop_buy' && type !== 'shop_status') return;
  if (value?.version !== 1 || value.shop !== MOC_LINH_SHOP) return null;
  const count = Object.keys(value).length;
  if (type === 'shop_open' || type === 'shop_close') return count === 3 ? { version: 1, type, shop: value.shop } : null;
  const { item, quantity, requestId } = value;
  if (count !== 6 || !inventoryUuid(requestId) || !isItemCode(item) ||
      typeof quantity !== 'number' || !Number.isSafeInteger(quantity)) return null;
  return { version: 1, type, shop: value.shop, requestId, item, quantity };
}

export function parseShopServer(value: Record<string, unknown> | undefined): ShopServerMessage | undefined {
  if (value?.version !== 1 || value.shop !== MOC_LINH_SHOP) return;
  const base = { version: 1, shop: value.shop } as const;
  switch (value.type) {
    case 'shop_catalog': {
      const { available, products } = value;
      if (typeof available !== 'boolean' || !Array.isArray(products) || products.length > 20) return;
      const seen = new Set<ItemCode>();
      for (const p of products) {
        if (!p || !isItemCode(p.item) || seen.has(p.item) || !validExperience(p.unitPrice) || p.unitPrice === '0' ||
            !Number.isInteger(p.maxQuantity) || p.maxQuantity < 1 || p.maxQuantity > 20 ||
            (p.minLevel !== undefined && (!Number.isSafeInteger(p.minLevel) || p.minLevel < 1))) return;
        seen.add(p.item);
      }
      return { ...base, type: value.type, available, products };
    }
    case 'shop_closed':
      if (value.reason === 'DENIED' || value.reason === 'UNAVAILABLE') return { ...base, type: value.type, reason: value.reason };
      return;
    case 'shop_result': {
      const { requestId, status, reason, item, quantity, total } = value;
      if (!inventoryUuid(requestId)) return;
      if (status === 'rejected' && failures.includes(reason as ShopFailure)) {
        return { ...base, type: value.type, status, requestId, reason: reason as ShopFailure };
      }
      if (status === 'committed' && isItemCode(item) && typeof quantity === 'number' &&
          Number.isInteger(quantity) && quantity > 0 && quantity <= 20 && validExperience(total) && total !== '0') {
        return { ...base, type: value.type, status, requestId, item, quantity, total };
      }
    }
  }
}
