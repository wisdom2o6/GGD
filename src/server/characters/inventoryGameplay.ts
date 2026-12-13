import type { InventoryAction, InventoryFailure, InventoryServerMessage } from '../../shared/inventoryProtocol.ts';
import type { GroundDrop, InventoryView, Resource } from '../../shared/items.ts';
import type { Progress } from '../../shared/rpg.ts';
import { DatabaseError } from '../db/database.ts';
import type { CharacterScope } from '../db/experience.ts';
import type { InventoryRepository } from '../db/inventory.ts';
import type { createRewardQueue } from './rewards.ts';

interface Hooks {
  owner: (id: string) => (CharacterScope & { progress: Progress }) | undefined;
  alive: (id: string) => boolean;
  starter: (id: string) => boolean;
  pickup: (id: string, drop: GroundDrop) => boolean;
  prepareUse: (id: string, resource: Resource) => InventoryFailure | (() => void);
  send: (id: string, message: InventoryServerMessage) => void;
  equipped: (id: string, inventory: InventoryView) => void;
}

export function createInventoryGameplay(repository: InventoryRepository, queue: ReturnType<typeof createRewardQueue>, hooks: Hooks) {
  const views = new Map<string, InventoryView>();

  function publish(id: string, inventory: InventoryView) {
    if (!hooks.owner(id)) return;
    views.set(id, inventory);
    hooks.send(id, { version: 1, type: 'inventory_state', inventory });
  }

  return {
    attach(id: string, inventory: InventoryView) { views.set(id, inventory); },
    sync(id: string) {
      const inventory = views.get(id);
      if (inventory) hooks.send(id, { version: 1, type: 'inventory_state', inventory });
    },
    remove(id: string) { views.delete(id); },
    publish,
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
