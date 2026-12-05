import { MAX_PLAYERS, PLAYER_RADIUS, WORLD_SIZE } from '../../shared/config.ts';
import type { Vec2 } from '../../shared/math.ts';
import { DatabaseError } from '../db/database.ts';
import type { ServerMetrics } from '../metrics/ServerMetrics.ts';

export function isArenaPosition(x: number, y: number) {
  return Number.isFinite(x) && Number.isFinite(y) &&
    x >= PLAYER_RADIUS && x <= WORLD_SIZE.width - PLAYER_RADIUS &&
    y >= PLAYER_RADIUS && y <= WORLD_SIZE.height - PLAYER_RADIUS;
}

export interface CharacterLoad {
  readonly id: string;
  readonly accountId: string;
  readonly mapId: string;
  readonly position?: Readonly<Vec2>;
  readonly version: number;
  readonly level: number;
  readonly experience: string;
  readonly realmId: number;
  readonly realmStage: number;
  readonly stats: Readonly<{
    base_hp: number; base_mp: number; base_attack: number; base_defense: number;
    critical_rate: string; critical_damage: string; move_speed: number;
  }>;
}

export type PositionSave = Readonly<{
  id: string;
  accountId: string;
  mapId: string;
  x: number;
  y: number;
  expectedVersion: number;
  revision: number;
  generation: number;
}>;

export interface PersistenceOptions {
  // The writer must distinguish an unconfirmed COMMIT from an error before COMMIT.
  write: (input: PositionSave) => Promise<{ status: 'updated'; version: number } | { status: 'conflict' }>;
  canWrite?: () => boolean;
  intervalMs?: number;
  stagger?: boolean;
  now?: () => number;
}

interface Owner {
  readonly id: string;
  readonly accountId: string;
  readonly mapId: string;
  readonly generation: number;
  readonly slot: number;
  x: number;
  y: number;
  committedX?: number;
  committedY?: number;
  version: number;
  revision: number;
  due: number;
  eligible: () => boolean;
  dirtySince?: number;
  changedDuringWrite?: number;
  lastSaved?: number;
  queuedAt?: number;
  retryAt?: number;
  attempts: number;
  coalesced: boolean;
  retired: boolean;
  quarantined: boolean;
  job?: Promise<void>;
}

const retryDelays = [1000, 2000, 4000];
const transientCodes = new Set(['DB_BUSY', 'DATABASE_IO', 'ROLLBACK_FAILED', 'TRANSACTION_ABORTED', '57014',
  '57P01', '57P02', '57P03', '40001', '40P01', '55P03', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE']);
const MAX_ACTIVE_SAVES = 2;

export function createPositionPersistence(options: PersistenceOptions,
  readPosition: (playerId: string) => Readonly<Vec2> | undefined, metrics?: ServerMetrics) {
  const now = options.now ?? (() => performance.now());
  const interval = options.intervalMs ?? 30_000;
  if (!Number.isSafeInteger(interval) || interval < 20 || interval > 2_147_483_647) throw new RangeError('Invalid autosave interval');
  const byPlayer = new Map<string, Owner>();
  const byCharacter = new Map<string, Owner>();
  const queued = new Set<Owner>();
  const jobs = new Set<Promise<void>>();
  let generation = 0;
  let timer: NodeJS.Timeout | undefined;
  let stopping = false;

  function forget(owner: Owner) {
    if (byCharacter.get(owner.id) === owner) byCharacter.delete(owner.id);
  }

  function remove(playerId: string) {
    const owner = byPlayer.get(playerId);
    if (!owner) return;
    byPlayer.delete(playerId);
    queued.delete(owner);
    owner.retired = true;
    if (!owner.job) forget(owner);
  }

  function observe() {
    let at: number | undefined;
    for (const [playerId, owner] of byPlayer) {
      if (!Number.isFinite(owner.due) || owner.quarantined) continue;
      const position = readPosition(playerId);
      if (!position || (owner.x === position.x && owner.y === position.y)) continue;
      owner.x = position.x;
      owner.y = position.y;
      owner.revision++;
      at ??= now();
      owner.dirtySince ??= at;
      if (owner.job) owner.changedDuringWrite ??= at;
      if ((owner.queuedAt !== undefined || owner.job || owner.retryAt !== undefined) && !owner.coalesced) {
        owner.coalesced = true;
        if (metrics) metrics.counts.saveCoalesced++;
      }
    }
  }

  function dispatch(owner: Owner, started: number) {
    const projection = Object.freeze({
      id: owner.id, accountId: owner.accountId, mapId: owner.mapId, x: owner.x, y: owner.y,
      expectedVersion: owner.version, revision: owner.revision, generation: owner.generation,
    });
    const queuedAt = owner.queuedAt!;
    owner.queuedAt = undefined;
    owner.retryAt = undefined;
    owner.changedDuringWrite = undefined;
    owner.coalesced = false;
    if (metrics) metrics.counts.saveStarted++;
    metrics?.observe('saveQueueWaitMs', started - queuedAt);
    // Start pool admission before checking capacity for the next queued owner.
    const write = async () => options.write(projection);
    const job = write().then(result => {
      if (result.status === 'conflict') {
        if (metrics) metrics.counts.saveConflicts++;
        owner.quarantined = true;
        return;
      }
      if (metrics) metrics.counts.saveCompleted++;
      if (owner.retired || byCharacter.get(owner.id) !== owner) return;
      owner.version = result.version;
      owner.lastSaved = now();
      owner.committedX = projection.x;
      owner.committedY = projection.y;
      owner.attempts = 0;
      owner.dirtySince = owner.revision === projection.revision ? undefined : owner.changedDuringWrite;
    }, error => {
      const code = error instanceof DatabaseError ? error.code : '';
      if (metrics) {
        metrics.counts.saveFailed++;
        if (code === 'DB_BUSY') metrics.counts.saveDbBusy++;
        if (code === 'POSITION_COMMIT_UNKNOWN') metrics.counts.saveUncertain++;
      }
      if (owner.retired || stopping || byCharacter.get(owner.id) !== owner) return;
      const wait = retryDelays[owner.attempts];
      if (wait !== undefined && (transientCodes.has(code) || code.startsWith('08'))) {
        owner.attempts++;
        owner.retryAt = now() + wait;
        if (metrics) metrics.counts.saveRetries++;
      } else {
        owner.quarantined = true;
      }
    }).finally(() => {
      metrics?.observe('saveDurationMs', now() - started);
      owner.job = undefined;
      jobs.delete(job);
      if (owner.retired) forget(owner);
    });
    owner.job = job;
    jobs.add(job);
  }

  function resources(at = now()) {
    let dirty = 0;
    let unsavedAge = 0;
    let lastSaveAge = 0;
    let quarantined = 0;
    for (const owner of byPlayer.values()) {
      if (owner.dirtySince !== undefined) {
        dirty++;
        unsavedAge = Math.max(unsavedAge, at - owner.dirtySince);
      }
      if (owner.lastSaved !== undefined) lastSaveAge = Math.max(lastSaveAge, at - owner.lastSaved);
      if (owner.quarantined) quarantined++;
    }
    return {
      persistenceOwners: byPlayer.size, persistenceDirty: dirty, persistenceQueue: queued.size,
      persistenceActive: jobs.size, persistenceFinalizing: byCharacter.size - byPlayer.size,
      persistenceQuarantined: quarantined, persistenceUnsavedAgeMs: unsavedAge, persistenceLastSaveAgeMs: lastSaveAge,
    };
  }

  function poll() {
    if (stopping) return;
    const at = now();
    for (const owner of byPlayer.values()) {
      if (owner.quarantined || owner.job || owner.queuedAt !== undefined || at < (owner.retryAt ?? owner.due)) continue;
      if (owner.retryAt === undefined) owner.due += (Math.floor((at - owner.due) / interval) + 1) * interval;
      if (owner.dirtySince === undefined || (owner.x === owner.committedX && owner.y === owner.committedY)) {
        owner.dirtySince = undefined;
        owner.retryAt = undefined;
        owner.attempts = 0;
        if (metrics) metrics.counts.saveSkipped++;
        continue;
      }
      owner.queuedAt = at;
      queued.add(owner);
      if (metrics) metrics.counts.saveScheduled++;
    }
    if (metrics) {
      const state = resources(at);
      metrics.observe('saveQueueDepth', state.persistenceQueue);
      metrics.observe('saveUnsavedAgeMs', state.persistenceUnsavedAgeMs);
      metrics.observe('saveDirtyCharacters', state.persistenceDirty);
    }
    for (const owner of queued) {
      if (jobs.size >= MAX_ACTIVE_SAVES) break;
      if (options.canWrite && !options.canWrite()) {
        if (metrics) metrics.counts.savePoolDeferred++;
        break;
      }
      queued.delete(owner);
      if (!owner.eligible() || owner.retired) {
        owner.queuedAt = undefined;
        continue;
      }
      if (!isArenaPosition(owner.x, owner.y)) {
        owner.queuedAt = undefined;
        owner.quarantined = true;
        if (metrics) metrics.counts.saveFailed++;
        continue;
      }
      dispatch(owner, at);
    }
  }

  return {
    attach(playerId: string, data: CharacterLoad, slot: number, position: Readonly<Vec2>, eligible: () => boolean) {
      if (stopping || byPlayer.size >= MAX_PLAYERS || byCharacter.has(data.id)) return false;
      const owner: Owner = {
        id: data.id, accountId: data.accountId, mapId: data.mapId, generation: ++generation, slot,
        version: data.version, x: position.x, y: position.y, committedX: data.position?.x, committedY: data.position?.y,
        due: Infinity, revision: 0, eligible, attempts: 0, coalesced: false, retired: false, quarantined: false,
      };
      byPlayer.set(playerId, owner);
      byCharacter.set(data.id, owner);
      return true;
    },
    activate(playerId: string) {
      const owner = byPlayer.get(playerId);
      if (!owner || Number.isFinite(owner.due)) return;
      const at = now();
      const spread = 0.5 + owner.slot / (2 * (MAX_PLAYERS - 1));
      owner.due = options.stagger === false ? (Math.floor(at / interval) + 1) * interval : at + interval * spread;
      if (owner.committedX === undefined) owner.dirtySince = at;
      observe();
    },
    blocksLoad(id: string, accountId: string) {
      const owner = byCharacter.get(id);
      return owner?.retired === true && owner.accountId === accountId;
    },
    observe, poll, remove, resources,
    start() {
      if (!stopping) timer ??= setInterval(poll, Math.min(100, interval / 2));
    },
    close() {
      stopping = true;
      clearInterval(timer);
      timer = undefined;
      for (const id of byPlayer.keys()) remove(id);
      return Promise.all(jobs).then(() => undefined);
    },
  };
}
