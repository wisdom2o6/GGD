import { experienceDifference, type Progress } from '../../shared/rpg.ts';
import { DatabaseError } from '../db/database.ts';
import type { CharacterScope, ExperienceReward } from '../db/experience.ts';

type Grant = (reward: ExperienceReward, signal: AbortSignal) => Promise<Progress | null>;
type Reward = Pick<ExperienceReward, 'eventId' | 'amount'>;
interface OwnerProjection extends CharacterScope { progress: Progress }
interface Job {
  key?: string;
  run: (expected: Progress, signal: AbortSignal) => Promise<Progress | undefined>;
  failed?: () => void;
}
interface Owner extends OwnerProjection { pending: Job[] }

export function creditedAmount(before: Progress, after: Progress, amount: bigint) {
  const gained = experienceDifference(before, after);
  return (gained <= 0n ? 0n : gained < amount ? gained : amount).toString();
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
    const job = owner.pending[0];
    for (let attempt = 0; attempt < 4 && !abort.signal.aborted; attempt++) {
      try {
        const result = await job.run(owner.progress, AbortSignal.any([abort.signal, AbortSignal.timeout(3000)]));
        if (result) owner.progress = result;
        return;
      } catch (error) {
        const code = error instanceof DatabaseError ? error.code : 'REWARD_IO';
        if (attempt === 3 || abort.signal.aborted) {
          log('Character operation unconfirmed after retries (' + code + ')');
          job.failed?.();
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

  function enqueueOperation(input: OwnerProjection, job: Job) {
    if (closed) return false;
    let owner = owners.get(input.characterId);
    if (!owner) {
      if (owners.size >= MAX_OWNERS) return false;
      owner = { ...input, pending: [] };
      owners.set(input.characterId, owner);
    }
    if (job.key && owner.pending.some(item => item.key === job.key)) return true;
    if (owner.pending.length >= MAX_PER_OWNER) return false;
    owner.pending.push(job);
    if (!scheduled) {
      scheduled = true;
      queueMicrotask(pump);
    }
    return true;
  }

  return {
    enqueueOperation,
    enqueue(input: OwnerProjection & { committed: (progress: Progress, amount: string) => void }, reward: Reward) {
      const { characterId, accountId, mapId } = input;
      if (!enqueueOperation(input, { key: reward.eventId, async run(expected, signal) {
        const result = await grant({ ...reward, characterId, accountId, mapId, expected }, signal);
        if (!result) {
          log('Experience reward canceled after character projection conflict');
          return;
        }
        input.committed(result, creditedAmount(expected, result, reward.amount));
        return result;
      } })) log('Experience reward queue at capacity');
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
