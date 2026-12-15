import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { MOC_LINH_SHOP, parseShopClient, parseShopServer } from '../src/shared/shopProtocol.ts';
import { purchaseTerms, SHOP } from '../src/server/characters/shop.ts';

test('the shop computes bounded totals from the server catalog', () => {
  assert.deepEqual(SHOP.products.map(p => [p.item, p.unitPrice, p.maxQuantity]), [
    ['HOI_SINH_DAN', '5', 20], ['HOI_LINH_DAN', '5', 20], ['LINH_THAO', '3', 20],
    ['THANH_PHONG_KIEM', '15', 1], ['THANH_MOC_Y', '12', 1], ['TU_LINH_NGOC', '18', 1],
  ]);
  assert.deepEqual(purchaseTerms('HOI_LINH_DAN', 20), { total: 100n, minLevel: 1 });
  assert.deepEqual(purchaseTerms('LINH_THU_HACH', 1), { reason: 'INVALID_PRODUCT' });
  for (const quantity of [-1, 0, 1.1, 21, Number.MAX_SAFE_INTEGER]) {
    assert.deepEqual(purchaseTerms('LINH_THAO', quantity), { reason: 'INVALID_QUANTITY' });
  }
  assert.deepEqual(purchaseTerms('THANH_PHONG_KIEM', 2), { reason: 'INVALID_QUANTITY' });
});

test('shop frames reject extra fields, invalid identities and malformed authoritative prices', () => {
  const buy = { version: 1, type: 'shop_buy', shop: MOC_LINH_SHOP, requestId: randomUUID(), item: 'LINH_THAO', quantity: 1 };
  assert.deepEqual(parseShopClient(buy), buy);
  for (const extra of [{ unitPrice: '1' }, { characterId: randomUUID() }, { balance: '10' }, { x: 340, y: 385 },
    { quantity: 1.5 }, { quantity: Number.MAX_VALUE }, { item: '__proto__' }, { shop: 'other' }, { requestId: '1' }]) {
    assert.equal(parseShopClient({ ...buy, ...extra }), null);
  }
  const catalog = { version: 1, type: 'shop_catalog', shop: MOC_LINH_SHOP, available: true, products: SHOP.products };
  assert.deepEqual(parseShopServer(catalog), catalog);
  assert.equal(parseShopServer({ ...catalog, products: [{ ...SHOP.products[0], unitPrice: '0' }] }), undefined);
  assert.equal(parseShopServer({ ...catalog, products: [SHOP.products[0], SHOP.products[0]] }), undefined);
});
