import { isCultivationPosition, type CultivationPosition } from '../../shared/cultivation.ts';
import { cultivationView, type CultivationClientMessage, type CultivationFailure,
  type CultivationServerMessage } from '../../shared/cultivationProtocol.ts';
import type { InventoryView } from '../../shared/items.ts';
import type { CharacterProgress } from '../../shared/rpg.ts';
import type { CultivationRepository } from '../db/cultivation.ts';
import { DatabaseError } from '../db/database.ts';
import type { CharacterScope } from '../db/experience.ts';
import type { createRewardQueue } from './rewards.ts';

interface Hooks {
  owner: (id: string) => (CharacterScope & { progress: CharacterProgress }) | undefined;
  inRange: (id: string) => boolean;
  safe: (id: string) => boolean;
  send: (id: string, frame: CultivationServerMessage) => void;
  apply: (id: string, position: CultivationPosition, name: string, inventory: InventoryView, notify: boolean) => void;
}

export function createCultivationGameplay(repository: CultivationRepository, queue: ReturnType<typeof createRewardQueue>, hooks: Hooks) {
  const visits = new Map<string, () => boolean>();

  function sync(id: string, opened?: true) {
    const progress = hooks.owner(id)?.progress;
    if (!progress) return;
    const current = { realm: progress.realmCode, stage: progress.realmStage };
    if (!isCultivationPosition(current)) return;
    hooks.send(id, { version: 1, type: 'cultivation_state', view: cultivationView(current), opened });
  }

  return {
    sync,
    close(id: string) { visits.delete(id); },
    closeOutOfRange() {
      for (const [id, active] of visits) {
        if (active() && hooks.inRange(id)) continue;
        visits.delete(id);
        if (active()) hooks.send(id, { version: 1, type: 'cultivation_closed' });
      }
    },
    act(id: string, action: CultivationClientMessage, ownsController: () => boolean) {
      const owner = hooks.owner(id);
      if (!owner || !ownsController()) return;
      if (action.type === 'cultivation_close') { visits.delete(id); return; }
      if (action.type === 'cultivation_open') {
        if (!hooks.inRange(id) || !owner.progress.realmCode) {
          visits.delete(id);
          hooks.send(id, { version: 1, type: 'cultivation_closed' });
          return;
        }
        visits.set(id, ownsController);
        sync(id, true);
        return;
      }
      const statusOnly = action.type === 'cultivation_status';
      const access = visits.get(id);
      const authorized = () => ownsController() && !!access && visits.get(id) === access && hooks.safe(id);
      const reject = (reason: CultivationFailure) => {
        if (ownsController()) hooks.send(id, { version: 1, type: 'cultivation_result', requestId: action.requestId,
          status: 'rejected', reason });
      };
      if (!statusOnly && !authorized()) { reject('DENIED'); return; }
      let uncertain = false;
      if (!queue.enqueueOperation(owner, { async run(_expected, signal) {
        if (!uncertain && !ownsController()) return;
        let result;
        try {
          result = await repository.advance(owner, action, authorized, signal, statusOnly || uncertain);
        } catch (error) {
          if (error instanceof DatabaseError) {
            if (error.code === 'CULTIVATION_AUTHORITY_ENDED') { reject('DENIED'); return; }
            if (error.code === 'CULTIVATION_COMMIT_UNKNOWN' && !statusOnly) uncertain = true;
          }
          throw error;
        }
        if ('reason' in result) { reject(result.reason); return; }
        // Admission is fenced by this queue. Update only the existing entity and
        // its cached bag if the requesting socket lost authority during COMMIT.
        if (hooks.owner(id)) hooks.apply(id, result.current, result.name, result.inventory, ownsController());
        if (ownsController()) {
          sync(id);
          hooks.send(id, { version: 1, type: 'cultivation_result', requestId: action.requestId,
            status: 'committed', destination: result.destination });
        }
      }, failed: () => reject('UNCONFIRMED') })) reject('BUSY');
    },
  };
}
