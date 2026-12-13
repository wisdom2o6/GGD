import { experienceDifference, type Progress } from '../../shared/rpg.ts';
import { DatabaseError } from '../db/database.ts';
import type { ExperienceReward } from '../db/repositories.ts';

type Grant = (reward: ExperienceReward, signal: AbortSignal) => Promise<Progress | null>;
type Reward = Pick<ExperienceReward, 'eventId' | 'amount'>;
interface Owner {
  characterId: string;
  accountId: string;
  mapId: string;
  progress: Progress;
  pending: Reward[];
  committed: (progress: Progress, amount: string) => void;
}

const MAX_JOBS = 2;
const MAX_OWNERS = 64;
const MAX_PER_OWNER = 4;

export function createRewardQueue(grant: Grant, log: (message: string) => void) {
  const owners = new Map<string, Owner>();
  const running = new Set<Promise<void>>();
  const abort = new AbortController();
  let closed = false;
  let scheduled = false;

  async function deliver(owner: Owner) {
    const reward = owner.pending[0];
    for (let attempt = 0; attempt < 4 && !abort.signal.aborted; attempt++) {
      try {
        const { characterId, accountId, mapId, progress: expected } = owner;
        const result = await grant({ ...reward, characterId, accountId, mapId, expected },
          AbortSignal.any([abort.signal, AbortSignal.timeout(3000)]));
        if (result) {
          owner.progress = result;
          const gained = experienceDifference(expected, result);
          owner.committed(result, (gained <= 0n ? 0n : gained < reward.amount ? gained : reward.amount).toString());
        } else log('Experience reward canceled after character projection conflict');
        return;
      } catch (error) {
        const code = error instanceof DatabaseError ? error.code : 'REWARD_IO';
        if (attempt === 3 || abort.signal.aborted) {
          log('Experience reward unconfirmed after retries (' + code + ')');
          return;
        }
        await new Promise<void>(resolve => {
          const timer = setTimeout(done, 120 * 2 ** attempt);
          function done() {
            clearTimeout(timer);
            abort.signal.removeEventListener('abort', done);
            resolve();
          }
          abort.signal.addEventListener('abort', done, { once: true });
        });
      }
    }
  }

  const busy = new Set<Owner>();
  function pump() {
    scheduled = false;
    if (abort.signal.aborted) return;
    for (const owner of owners.values()) {
      if (running.size >= MAX_JOBS) break;
      if (busy.has(owner)) continue;
      busy.add(owner);
      const job = deliver(owner).finally(() => {
        running.delete(job);
        busy.delete(owner);
        owner.pending.shift();
        owners.delete(owner.characterId);
        if (owner.pending.length) owners.set(owner.characterId, owner);
        pump();
      });
      running.add(job);
    }
  }

  return {
    enqueue(input: Omit<Owner, 'pending'>, reward: Reward) {
      if (closed) return;
      let owner = owners.get(input.characterId);
      if (!owner) {
        if (owners.size >= MAX_OWNERS) {
          log('Experience reward queue at capacity');
          return;
        }
        owner = { ...input, pending: [] };
        owners.set(input.characterId, owner);
      }
      if (owner.pending.some(item => item.eventId === reward.eventId)) return;
      if (owner.pending.length >= MAX_PER_OWNER) {
        log('Experience reward queue at character capacity');
        return;
      }
      owner.pending.push(reward);
      if (!scheduled) {
        scheduled = true;
        queueMicrotask(pump);
      }
    },
    blocks(characterId: string, accountId: string) { return owners.get(characterId)?.accountId === accountId; },
    get size() { return owners.size; },
    async close(deadline: number) {
      closed = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const expired = new Promise<void>(resolve => {
        timer = setTimeout(() => {
          abort.abort();
          resolve();
        }, Math.max(0, deadline - performance.now()));
      });
      try {
        pump();
        while (running.size && !abort.signal.aborted) {
          await Promise.race([expired, ...running]);
        }
        if (owners.size) log('Shutdown ended with unconfirmed experience rewards');
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
