import type { InventoryAction, InventoryFailure, InventoryServerMessage } from '../../shared/inventoryProtocol.ts';
import type { GroundDrop, InventoryView, ItemCode, Resource } from '../../shared/items.ts';
import type { ShopClientMessage, ShopFailure, ShopServerMessage } from '../../shared/shopProtocol.ts';
import type { Progress } from '../../shared/rpg.ts';
import { DatabaseError } from '../db/database.ts';
import type { CharacterScope } from '../db/experience.ts';
import type { InventoryRepository } from '../db/inventory.ts';
import type { createRewardQueue } from './rewards.ts';
import { SHOP } from './shop.ts';

interface Hooks {
  owner: (id: string) => (CharacterScope & { progress: Progress }) | undefined;
  alive: (id: string) => boolean;
  starter: (id: string) => boolean;
  shopRange: (id: string) => boolean;
  pickup: (id: string, drop: GroundDrop) => boolean;
  prepareUse: (id: string, resource: Resource) => InventoryFailure | (() => void);
  send: (id: string, message: InventoryServerMessage | ShopServerMessage) => void;
  equipped: (id: string, inventory: InventoryView) => void;
}

export function createInventoryGameplay(repository: InventoryRepository, queue: ReturnType<typeof createRewardQueue>, hooks: Hooks) {
  const views = new Map<string, InventoryView>();
  const shops = new Map<string, { active: () => boolean }>();
  let lootCurrency = 0n;
  let spentCurrency = 0n;
  let duplicates = 0;
  let reconciled = 0;
  let reconciledWithoutReceipt = 0;
  const purchased: Partial<Record<ItemCode, number>> = {};
  const rejected: Partial<Record<ShopFailure, number>> = {};
  const shopMessage = { version: 1, shop: SHOP.id } as const;

  function closeOutOfRange() {
    for (const [id, access] of shops) {
      if (access.active() && hooks.shopRange(id)) continue;
      shops.delete(id);
      if (access.active()) hooks.send(id, { ...shopMessage, type: 'shop_closed', reason: 'DENIED' });
    }
  }

  function publish(id: string, inventory: InventoryView, notify = true) {
    if (!hooks.owner(id)) return;
    views.set(id, inventory);
    if (notify) hooks.send(id, { version: 1, type: 'inventory_state', inventory });
  }

  return {
    attach(id: string, inventory: InventoryView) { views.set(id, inventory); },
    sync(id: string) {
      const inventory = views.get(id);
      if (inventory) hooks.send(id, { version: 1, type: 'inventory_state', inventory });
    },
    remove(id: string) { views.delete(id); shops.delete(id); },
    closeShop(id: string) { shops.delete(id); },
    closeOutOfRange,
    readEconomy() {
      return { lootCurrency: lootCurrency.toString(), spentCurrency: spentCurrency.toString(), purchased: { ...purchased },
        rejected: { ...rejected }, duplicates, reconciled, reconciledWithoutReceipt };
    },
    publish,
    shop(id: string, action: ShopClientMessage, ownsController: () => boolean) {
      const owner = hooks.owner(id);
      if (!owner || !ownsController()) return;
      if (action.type === 'shop_close') { shops.delete(id); return; }
      if (action.type === 'shop_open') {
        if (!hooks.shopRange(id)) {
          shops.delete(id);
          hooks.send(id, { ...shopMessage, type: 'shop_closed', reason: 'DENIED' });
        } else {
          if (SHOP.available) shops.set(id, { active: ownsController });
          hooks.send(id, { ...shopMessage, type: 'shop_catalog', available: SHOP.available, products: SHOP.products });
        }
        return;
      }
      if (action.type !== 'shop_buy' && action.type !== 'shop_status') return;
      const statusOnly = action.type === 'shop_status';
      const access = shops.get(id);
      const canBuy = () => ownsController() && !!access && shops.get(id) === access && hooks.shopRange(id);
      const reject = (reason: ShopFailure) => {
        rejected[reason] = (rejected[reason] ?? 0) + 1;
        if (ownsController()) hooks.send(id, { ...shopMessage, type: 'shop_result',
          status: 'rejected', requestId: action.requestId, reason });
      };
      if (!statusOnly && !canBuy()) { reject('DENIED'); return; }
      let uncertain = false;
      if (!queue.enqueueOperation(owner, { async run(_expected, signal) {
        if (!uncertain && !ownsController()) return;
        let result;
        try {
          result = await repository.purchase(owner, action, canBuy, signal, statusOnly || uncertain);
        } catch (error) {
          if (error instanceof DatabaseError) {
            if (error.code === 'SHOP_AUTHORITY_ENDED') { reject('DENIED'); return; }
            if (error.code === 'SHOP_COMMIT_UNKNOWN' && !statusOnly) uncertain = true;
          }
          throw error;
        }
        if ('reason' in result) {
          if (uncertain && result.reason === 'NO_RECEIPT') reconciledWithoutReceipt++;
          reject(result.reason);
          return;
        }
        if (uncertain) reconciled++;
        else if (result.replay && !statusOnly) duplicates++;
        if (!result.replay || uncertain) {
          spentCurrency += BigInt(result.total);
          purchased[action.item] = (purchased[action.item] ?? 0) + action.quantity;
        }
        // Admission waits for this queue. Keep the detached entity's cached view
        // current, and send responses only to the controller that requested them.
        if (views.has(id)) views.set(id, result.inventory);
        if (ownsController()) {
          hooks.send(id, { version: 1, type: 'inventory_state', inventory: result.inventory });
          hooks.send(id, { ...shopMessage, type: 'shop_result', status: 'committed', requestId: action.requestId,
            item: action.item, quantity: action.quantity, total: result.total });
        }
      }, failed: () => reject('UNCONFIRMED') })) reject('BUSY');
    },
    act(id: string, action: InventoryAction, ownsController: () => boolean) {
      const owner = hooks.owner(id);
      const active = () => ownsController() && hooks.alive(id);
      const reject = (reason: InventoryFailure) => {
        if (ownsController()) hooks.send(id, { version: 1, type: 'inventory_rejected', requestId: action.requestId, reason });
      };
      if (!owner || !ownsController()) return;
      let apply: (() => void) | undefined;
      let wroteUse = false;
      let uncertain = false;
      if (!queue.enqueueOperation(owner, { async run(_expected, signal) {
        let result;
        try {
          result = await repository.act(owner, action, {
            active, pickup: drop => active() && hooks.pickup(id, drop),
            starter: () => active() && hooks.starter(id),
            use(resource) {
              if (!active()) return 'DENIED';
              const prepared = hooks.prepareUse(id, resource);
              if (typeof prepared === 'string') return prepared;
              apply = prepared;
            },
            useWritten() { wroteUse = true; },
          }, signal);
        } catch (error) {
          if (error instanceof DatabaseError && error.code === 'INVENTORY_COMMIT_UNKNOWN' && wroteUse) uncertain = true;
          if (error instanceof DatabaseError && error.code === 'LOOT_EXPIRED') { reject('DENIED'); return; }
          throw error;
        }
        if ('reason' in result) { reject(result.reason); return; }
        if (!result.replay && result.acquired?.code === 'LINH_THACH') lootCurrency += BigInt(result.acquired.quantity);
        if (result.effect && (!result.replay || uncertain)) apply?.();
        if (hooks.owner(id)) {
          const previous = views.get(id)?.items.filter(item => item.equipped).map(item => item.id);
          const equipped = result.inventory.items.filter(item => item.equipped).map(item => item.id);
          if (JSON.stringify(previous) !== JSON.stringify(equipped)) hooks.equipped(id, result.inventory);
          views.set(id, result.inventory);
        }
        if (ownsController()) hooks.send(id, { version: 1, type: 'inventory_state', inventory: result.inventory,
          requestId: action.requestId, acquired: result.acquired });
      }, failed: () => reject('UNAVAILABLE') })) reject('BUSY');
    },
  };
}
