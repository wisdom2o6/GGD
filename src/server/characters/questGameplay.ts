import { PROTOCOL_VERSION as version } from '../../shared/protocol.ts';
import type { QuestClientMessage, QuestServerMessage } from '../../shared/questProtocol.ts';
import type { QuestId, QuestJournal, TargetId } from '../../shared/quests.ts';
import { rollEnemyLoot } from './loot.ts';
import type { InventoryView } from '../../shared/items.ts';
import type { Vec2 } from '../../shared/math.ts';
import type { Progress } from '../../shared/rpg.ts';
import { type RegionCode, type EnemyDefinitionId } from '../../shared/worldMap.ts';
import { DatabaseError } from '../db/database.ts';
import type { CharacterScope } from '../db/experience.ts';
import type { QuestRepository } from '../db/quests.ts';
import { creditedAmount, type createRewardQueue } from './rewards.ts';

interface Hooks {
  owner: (id: string) => (CharacterScope & { progress: Progress }) | undefined;
  canInteract: (id: string, target: TargetId) => boolean;
  send: (id: string, message: QuestServerMessage) => void;
  publishProgress: (id: string, progress: Progress, gained?: string) => void;
  log: (message: string) => void;
  publishInventory?: (id: string, inventory: InventoryView) => void;
}

export function createQuestGameplay(repository: QuestRepository, queue: ReturnType<typeof createRewardQueue>, hooks: Hooks) {
  const journals = new Map<string, QuestJournal>();
  function publish(id: string, journal: QuestJournal, target?: TargetId) {
    if (!hooks.owner(id)) return;
    const previous = journals.get(id);
    journals.set(id, journal);
    // Kill and sync callers choose whether to send. Journal size is limited by definitions.
    if (target || JSON.stringify(previous) !== JSON.stringify(journal)) {
      hooks.send(id, { version, type: 'quest_state', journal, target });
    }
  }

  return {
    completed(id: string, quest: QuestId) {
      return journals.get(id)?.some(entry => entry.id === quest && entry.state === 'COMPLETED') === true;
    },
    remove(id: string) { journals.delete(id); },
    sync(id: string) {
      const owner = hooks.owner(id);
      if (!owner) return;
      const unavailable = () => hooks.send(id, { version, type: 'quest_rejected', reason: 'UNAVAILABLE' });
      if (!queue.enqueueOperation(owner, { async run(_expected, signal) {
        const journal = await repository.load(owner, signal);
        if (!journal || !hooks.owner(id)) { unavailable(); return; }
        journals.set(id, journal);
        hooks.send(id, { version, type: 'quest_state', journal });
      }, failed: unavailable })) unavailable();
    },
    act(id: string, action: QuestClientMessage, ownsController: () => boolean) {
      const owner = hooks.owner(id);
      const authorized = () => ownsController() && hooks.canInteract(id, action.target);
      const reject = (reason: 'DENIED' | 'BUSY' | 'UNAVAILABLE') => {
        if (ownsController()) hooks.send(id, { version, type: 'quest_rejected', reason, requestId: action.requestId });
      };
      if (!owner || !authorized()) { reject('DENIED'); return; }
      let reconcile = false;
      if (!queue.enqueueOperation(owner, { async run(expected, signal) {
        let result;
        try {
          result = await repository.act(owner, expected, action, authorized, signal, reconcile);
        } catch (error) {
          if (error instanceof DatabaseError && error.code === 'QUEST_COMMIT_UNKNOWN') reconcile = true;
          throw error;
        }
        if (!result) { reject('DENIED'); return; }
        if (ownsController()) {
          journals.set(id, result.journal);
          hooks.send(id, { version, type: 'quest_state', journal: result.journal, requestId: action.requestId,
            ...(action.operation === 'interact' && authorized() ? { target: action.target } : {}) });
        }
        if (result.progress) hooks.publishProgress(id, result.progress,
          result.amount ? creditedAmount(expected, result.progress, result.amount) : undefined);
        return result.progress;
      }, failed: () => reject('UNAVAILABLE') })) reject('BUSY');
    },
    defeat(id: string, eventId: string, amount: bigint, enemy: EnemyDefinitionId, map: RegionCode, position?: Vec2) {
      const owner = hooks.owner(id);
      if (!owner) return;
      const loot = hooks.publishInventory && position ? rollEnemyLoot(enemy, eventId, position) : undefined;
      const accepted = journals.get(id)?.filter(entry => entry.state === 'ACTIVE').map(entry => entry.id) ?? [];
      if (!queue.enqueueOperation(owner, { key: eventId, async run(expected, signal) {
        const result = await repository.rewardDefeat({ ...owner, expected, eventId, amount },
          { accepted, enemy, map }, signal, loot);
        if (!result?.progress) { hooks.log('Monster reward canceled after projection conflict'); return; }
        publish(id, result.journal);
        if (result.inventory) hooks.publishInventory?.(id, result.inventory);
        hooks.publishProgress(id, result.progress, creditedAmount(expected, result.progress, amount));
        return result.progress;
      } })) hooks.log('Monster reward queue at capacity');
    },
  };
}
