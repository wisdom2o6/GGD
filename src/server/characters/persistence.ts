import { MAX_PLAYERS, PLAYER_RADIUS, WORLD_SIZE } from '../../shared/config.ts';
import type { InventoryView } from '../../shared/items.ts';
import type { CharacterProgress } from '../../shared/rpg.ts';
import { JADE_FOREST, validWorldPosition } from '../../shared/worldMap.ts';
import type { Vec2 } from '../../shared/math.ts';
import { DatabaseError } from '../db/database.ts';
import type { ServerMetrics } from '../metrics/ServerMetrics.ts';
import type { ReportSecurityEvent } from '../securityEvents.ts';

export function isArenaPosition(x: number, y: number) {
  return Number.isFinite(x) && Number.isFinite(y) &&
    x >= PLAYER_RADIUS && x <= WORLD_SIZE.width - PLAYER_RADIUS &&
    y >= PLAYER_RADIUS && y <= WORLD_SIZE.height - PLAYER_RADIUS;
}

export function validSavedPosition(mapId: string, x: number, y: number) {
  return mapId === JADE_FOREST.id ? validWorldPosition(JADE_FOREST, { x, y }) : isArenaPosition(x, y);
}

export interface CharacterLoad {
  readonly inventory?: InventoryView;
  readonly progress?: CharacterProgress;
  readonly worldVisit?: boolean;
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
  write: (input: PositionSave, signal: AbortSignal) => Promise<{ status: 'updated'; version: number } | { status: 'conflict' | 'invalid' }>;
  recover?: (input: PositionSave, signal: AbortSignal) => Promise<'equivalent' | 'different' | 'invalid'>;
  canWrite?: () => boolean;
  intervalMs?: number;
  stagger?: boolean;
  now?: () => number;
  finalizationMs?: number;
  onFinalFailure?: (outcome: Failure, evidence: Failure, code?: string) => void;
  securityEvent?: ReportSecurityEvent;
  trace?: (generation: number, event: string, value?: number | string) => void;
}

type Failure = 'conflict' | 'uncertain' | 'invalid' | 'busy' | 'connection' | 'statement_timeout' |
  'transaction' | 'retry_exhausted' | 'deadline' | 'shutdown_deadline' | 'recovery_different' | 'recovery_unavailable';
type Outcome = Failure | 'committed' | 'equivalent' | 'unchanged';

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
  committedDuringFinalization?: boolean;
  queuedAt?: number;
  retryAt?: number;
  operationDeadline?: number;
  attempts: number;
  coalesced: boolean;
  retired: boolean;
  failure?: Failure;
  evidence?: Failure;
  failureCode?: string;
  finalSince?: number;
  finalDeadline?: number;
  outcome?: Outcome;
  shutdownTracked?: boolean;
  abort?: AbortController;
  job?: Promise<void>;
}

export const SHUTDOWN_DRAIN_MS = 10_000;
const retryDelays = [1000, 2000, 4000];
const SAVE_ATTEMPT_MS = 10_000;
const SAVE_CAMPAIGN_MS = 4 * SAVE_ATTEMPT_MS + retryDelays.reduce((sum, delay) => sum + delay, 0);
const transientCodes = new Set(['DB_BUSY', 'DATABASE_IO', 'ROLLBACK_FAILED', 'TRANSACTION_ABORTED', '57014',
  '57P01', '57P02', '57P03', '40001', '40P01', '55P03', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE']);
const MAX_ACTIVE_SAVES = 2;

function classify(code: string): Failure {
  if (code === 'DB_BUSY') return 'busy';
  if (code === 'POSITION_COMMIT_UNKNOWN') return 'uncertain';
  if (code === '57014') return 'statement_timeout';
  if (code === 'POSITION_DEADLINE') return 'deadline';
  if (code.startsWith('INVALID_')) return 'invalid';
  if (code.startsWith('08') || ['DB_CLOSED', 'DATABASE_IO', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE'].includes(code)) {
    return 'connection';
  }
  return 'transaction';
}

export function createPositionPersistence(options: PersistenceOptions,
  readPosition: (playerId: string) => Readonly<Vec2> | undefined, metrics?: ServerMetrics) {
  const now = options.now ?? (() => performance.now());
  const interval = options.intervalMs ?? 30_000;
  if (!Number.isSafeInteger(interval) || interval < 20 || interval > 2_147_483_647) throw new RangeError('Invalid autosave interval');
  const finalizationMs = options.finalizationMs ?? SHUTDOWN_DRAIN_MS;
  if (!Number.isSafeInteger(finalizationMs) || finalizationMs < 1 || finalizationMs > SHUTDOWN_DRAIN_MS) {
    throw new RangeError('Invalid finalization deadline');
  }
  const byPlayer = new Map<string, Owner>();
  const byCharacter = new Map<string, Owner>();
  const queued = new Set<Owner>();
  const jobs = new Set<Promise<void>>();
  let generation = 0;
  let timer: NodeJS.Timeout | undefined;
  let shutdownDeadline = Infinity;
  let closing: Promise<void> | undefined;
  let notifyDrain: (() => void) | undefined;
  const shutdown = { dirty: 0, confirmed: 0, equivalent: 0, unresolved: 0 };

  function forget(owner: Owner) {
    if (byCharacter.get(owner.id) === owner) {
      byCharacter.delete(owner.id);
      options.trace?.(owner.generation, 'owner-released');
    }
    if (!byCharacter.size) notifyDrain?.();
  }

  function finish(owner: Owner, outcome: Outcome) {
    if (owner.outcome) return;
    owner.outcome = outcome;
    options.trace?.(owner.generation, 'final-outcome', outcome);
    queued.delete(owner);
    metrics?.observe('finalizationMs', now() - owner.finalSince!);
    if (outcome === 'unchanged') {
      if (metrics) metrics.counts.finalSaveSkipped++;
    } else if (outcome === 'committed') {
      if (metrics) metrics.counts.finalSaveCommitted++;
    } else if (outcome === 'equivalent') {
      if (metrics) metrics.counts.finalSaveEquivalent++;
    } else {
      if (metrics) metrics.counts.finalSaveFailed++;
      options.onFinalFailure?.(outcome, owner.evidence ?? outcome, owner.failureCode);
    }
    if (owner.shutdownTracked) {
      if (outcome === 'equivalent') shutdown.equivalent++;
      else if (outcome === 'committed' || outcome === 'unchanged') shutdown.confirmed++;
      else shutdown.unresolved++;
    }
    if (!owner.job) forget(owner);
  }

  function remove(playerId: string) {
    const owner = byPlayer.get(playerId);
    if (!owner) return;
    options.trace?.(owner.generation, 'final-request', Number(Boolean(owner.job)));
    capture(playerId, owner);
    options.trace?.(owner.generation, 'final-capture', owner.revision);
    byPlayer.delete(playerId);
    owner.retired = true;
    owner.finalSince = now();
    owner.finalDeadline = Math.min(owner.finalSince + finalizationMs, shutdownDeadline);
    if (metrics) metrics.counts.finalSaveRequested++;
    if (Number.isFinite(shutdownDeadline)) trackShutdown(owner);
    if (!Number.isFinite(owner.due)) finish(owner, 'unchanged'); // Fresh admission never ACKed.
    else if (!owner.job) queueFinal(owner, owner.finalSince);
  }

  function capture(playerId: string, owner: Owner) {
    if (!Number.isFinite(owner.due)) return;
    const position = readPosition(playerId);
    if (!position || (owner.x === position.x && owner.y === position.y)) return;
    owner.x = position.x;
    owner.y = position.y;
    owner.revision++;
    const at = now();
    owner.dirtySince ??= at;
    if (owner.job) owner.changedDuringWrite ??= at;
    if ((owner.queuedAt !== undefined || owner.job || owner.retryAt !== undefined) && !owner.coalesced) {
      owner.coalesced = true;
      if (metrics) metrics.counts.saveCoalesced++;
    }
  }

  function observe() {
    for (const [playerId, owner] of byPlayer) capture(playerId, owner);
  }

  function matchesCommitted(owner: Owner) {
    return owner.x === owner.committedX && owner.y === owner.committedY;
  }

  function queueFinal(owner: Owner, at: number) {
    if (owner.outcome || owner.job) return;
    if (at >= owner.finalDeadline!) {
      finish(owner, at >= shutdownDeadline ? 'shutdown_deadline' : 'deadline');
    } else if (owner.failure && (owner.failure !== 'uncertain' || !options.recover)) {
      finish(owner, owner.failure);
    } else if (!owner.failure && matchesCommitted(owner)) {
      finish(owner, owner.committedDuringFinalization ? 'committed' : 'unchanged');
    } else if (!validSavedPosition(owner.mapId, owner.x, owner.y)) {
      finish(owner, 'invalid');
    } else if (at >= (owner.retryAt ?? -Infinity)) {
      if (owner.queuedAt === undefined) {
        owner.queuedAt = at;
        options.trace?.(owner.generation, 'final-enqueue', owner.retryAt === undefined ? undefined : at - owner.retryAt);
      }
      queued.add(owner);
    }
  }

  function dispatch(owner: Owner, started: number) {
    const projection = Object.freeze({
      id: owner.id, accountId: owner.accountId, mapId: owner.mapId, x: owner.x, y: owner.y,
      expectedVersion: owner.version, revision: owner.revision, generation: owner.generation,
    });
    const queuedAt = owner.queuedAt!;
    const retryReadyAt = owner.retryAt;
    owner.queuedAt = undefined;
    owner.retryAt = undefined;
    owner.changedDuringWrite = undefined;
    owner.coalesced = false;
    const recovering = owner.failure === 'uncertain';
    const final = owner.retired;
    options.trace?.(owner.generation, recovering ? 'recovery-dispatch' : final ? 'final-dispatch' : 'autosave-dispatch',
      started - queuedAt);
    const abort = owner.abort = new AbortController();
    owner.operationDeadline ??= started + SAVE_CAMPAIGN_MS;
    const deadline = Math.min(owner.finalDeadline ?? Infinity, started + SAVE_ATTEMPT_MS,
      recovering ? Infinity : owner.operationDeadline);
    const timeout = setTimeout(() => abort.abort(), Math.max(0, deadline - started));
    if (metrics) {
      if (recovering) metrics.counts.saveRecoveryAttempts++;
      else metrics.counts.saveStarted++;
    }
    metrics?.observe(final ? 'finalSaveQueueWaitMs' : 'saveQueueWaitMs', started - queuedAt);
    async function run() {
      if (recovering) {
        const result = await options.recover!(projection, abort.signal);
        if (owner.outcome) return;
        if (metrics) metrics.counts.saveRecoveryRead++;
        finish(owner, result === 'equivalent' ? 'equivalent' : result === 'invalid' ? 'invalid' : 'recovery_different');
        return;
      }
      const result = await options.write(projection, abort.signal);
      if (result.status !== 'updated') {
        if (result.status === 'conflict') options.securityEvent?.('persistence_conflict', 'POSITION_CONFLICT');
        if (metrics) {
          if (result.status === 'conflict') metrics.counts.saveConflicts++;
          else metrics.counts.saveInvalidScope++;
        }
        owner.evidence = owner.failure = result.status;
        owner.failureCode = undefined;
        return;
      }
      if (metrics) metrics.counts.saveCompleted++;
      if (owner.outcome || byCharacter.get(owner.id) !== owner) return;
      owner.version = result.version;
      owner.lastSaved = now();
      owner.committedDuringFinalization = owner.retired;
      owner.committedX = projection.x;
      owner.committedY = projection.y;
      owner.attempts = 0;
      owner.evidence = undefined;
      owner.failureCode = undefined;
      owner.operationDeadline = undefined;
      owner.dirtySince = owner.revision === projection.revision ? undefined : owner.changedDuringWrite;
    }
    const job = run().catch(error => {
      const code = error instanceof DatabaseError ? error.code : '';
      if (code === 'POSITION_COMMIT_UNKNOWN') options.securityEvent?.('transaction_uncertain', code);
      options.trace?.(owner.generation, 'attempt-error', code);
      if (recovering) {
        if (metrics) metrics.counts.saveRecoveryFailed++;
        if (!owner.outcome) finish(owner, 'recovery_unavailable');
        return;
      }
      if (metrics) {
        metrics.counts.saveFailed++;
        if (code === 'DB_BUSY') metrics.counts.saveDbBusy++;
        if (code === 'POSITION_COMMIT_UNKNOWN') metrics.counts.saveUncertain++;
      }
      if (owner.outcome || byCharacter.get(owner.id) !== owner) return;
      const evidence = classify(code);
      const deferredRetryMs = owner.retired && code === '57P03' && owner.failureCode === code && retryReadyAt !== undefined
        ? Math.max(0, started - retryReadyAt) : 0;
      owner.evidence = evidence;
      const cause = error instanceof DatabaseError && error.cause instanceof DatabaseError ? error.cause.code : code;
      owner.failureCode = /^[A-Z0-9_]{5,32}$/.test(cause) ? cause : undefined;
      const delay = retryDelays[owner.attempts];
      // An eligible retry delayed by foreground traffic has already spent some
      // of the following backoff. Keep at least a second between unavailable
      // probes, with the same attempt count and absolute deadline.
      const wait = delay === undefined ? undefined : Math.max(retryDelays[0], delay - deferredRetryMs);
      const retryable = transientCodes.has(code) || code.startsWith('08');
      if (wait !== undefined && retryable && now() + wait < Math.min(owner.operationDeadline!, owner.finalDeadline ?? Infinity)) {
        owner.attempts++;
        owner.retryAt = now() + wait;
        options.trace?.(owner.generation, 'retry-scheduled', wait);
        if (metrics) metrics.counts.saveRetries++;
      } else {
        owner.failure = retryable ? 'retry_exhausted' : evidence;
        if (retryable && metrics) metrics.counts.saveRetryExhausted++;
      }
    }).finally(() => {
      clearTimeout(timeout);
      metrics?.observe(final ? 'finalSaveDurationMs' : 'saveDurationMs', now() - started);
      owner.job = undefined;
      owner.abort = undefined;
      jobs.delete(job);
      options.trace?.(owner.generation, 'job-settled', now() - started);
      if (owner.outcome) forget(owner);
      else if (owner.retired) queueFinal(owner, now());
      // Reuse the free slot for either class. Waiting for the periodic poll
      // here capped autosave throughput at two starts per poll under backlog.
      if (queued.size) dispatchQueued(now());
    });
    owner.job = job;
    jobs.add(job);
  }

  function resources(at = now()) {
    let dirty = 0;
    let unsavedAge = 0;
    let lastSaveAge = 0;
    let quarantined = 0;
    for (const owner of byCharacter.values()) {
      if (owner.dirtySince !== undefined) {
        dirty++;
        unsavedAge = Math.max(unsavedAge, at - owner.dirtySince);
      }
      if (owner.lastSaved !== undefined) lastSaveAge = Math.max(lastSaveAge, at - owner.lastSaved);
      if (owner.failure) quarantined++;
    }
    return {
      persistenceOwners: byPlayer.size, persistenceDirty: dirty, persistenceQueue: queued.size,
      persistenceActive: jobs.size, persistenceFinalizing: byCharacter.size - byPlayer.size,
      persistenceQuarantined: quarantined, persistenceUnsavedAgeMs: unsavedAge, persistenceLastSaveAgeMs: lastSaveAge,
    };
  }

  function poll() {
    const at = now();
    for (const owner of byCharacter.values()) {
      if (!owner.retired || owner.outcome) continue;
      if (at >= owner.finalDeadline!) {
        finish(owner, at >= shutdownDeadline ? 'shutdown_deadline' : 'deadline');
        owner.abort?.abort();
      } else queueFinal(owner, at);
    }
    for (const owner of byPlayer.values()) {
      if (owner.failure || owner.job || owner.queuedAt !== undefined || at < (owner.retryAt ?? owner.due)) continue;
      if (owner.retryAt === undefined) owner.due += (Math.floor((at - owner.due) / interval) + 1) * interval;
      if (owner.dirtySince === undefined || matchesCommitted(owner)) {
        owner.dirtySince = undefined;
        owner.retryAt = undefined;
        owner.attempts = 0;
        owner.evidence = undefined;
        owner.failureCode = undefined;
        owner.operationDeadline = undefined;
        if (metrics) metrics.counts.saveSkipped++;
        continue;
      }
      owner.queuedAt = at;
      queued.add(owner);
      options.trace?.(owner.generation, 'autosave-enqueue', owner.retryAt === undefined ? undefined : at - owner.retryAt);
      if (metrics) metrics.counts.saveScheduled++;
    }
    if (metrics) {
      const state = resources(at);
      metrics.observe('saveQueueDepth', state.persistenceQueue);
      metrics.observe('saveUnsavedAgeMs', state.persistenceUnsavedAgeMs);
      metrics.observe('saveDirtyCharacters', state.persistenceDirty);
    }
    dispatchQueued(at);
  }

  function dispatchQueued(at: number) {
    // Both classes share the same queue, pool admission, and job budget.
    for (const final of [true, false]) {
      for (const owner of queued) {
        if (owner.retired !== final) continue;
        if (jobs.size >= MAX_ACTIVE_SAVES) return;
        if (final && at >= owner.finalDeadline!) {
          finish(owner, at >= shutdownDeadline ? 'shutdown_deadline' : 'deadline');
          continue;
        }
        if (options.canWrite && !options.canWrite()) {
          if (metrics) metrics.counts.savePoolDeferred++;
          options.trace?.(owner.generation, 'foreground-deferred');
          if (final) owner.evidence ??= 'busy';
          return;
        }
        queued.delete(owner);
        if (!final && !owner.eligible()) {
          owner.queuedAt = undefined;
          continue;
        }
        if (!validSavedPosition(owner.mapId, owner.x, owner.y)) {
          owner.queuedAt = undefined;
          owner.failure = 'invalid';
          if (metrics) metrics.counts.saveFailed++;
          continue;
        }
        if (owner.failure !== 'uncertain' && at >= (owner.operationDeadline ?? Infinity)) {
          owner.failure = 'retry_exhausted';
          if (metrics) metrics.counts.saveRetryExhausted++;
          if (final) finish(owner, owner.failure);
          continue;
        }
        dispatch(owner, at);
      }
    }
  }

  function trackShutdown(owner: Owner) {
    if (owner.shutdownTracked || owner.outcome || !Number.isFinite(owner.due) ||
        (!owner.job && !owner.failure && matchesCommitted(owner))) return;
    owner.shutdownTracked = true;
    shutdown.dirty++;
  }

  function prepareShutdown(deadline: number) {
    shutdownDeadline = Math.min(shutdownDeadline, deadline);
    for (const owner of byCharacter.values()) {
      if (!owner.retired) continue;
      trackShutdown(owner);
      owner.finalDeadline = Math.min(owner.finalDeadline!, deadline);
    }
  }

  return {
    attach(playerId: string, data: CharacterLoad, slot: number, position: Readonly<Vec2>, eligible: () => boolean) {
      if (Number.isFinite(shutdownDeadline) || byCharacter.size >= MAX_PLAYERS || byCharacter.has(data.id)) return false;
      const owner: Owner = {
        id: data.id, accountId: data.accountId, mapId: data.mapId, generation: ++generation, slot,
        version: data.version, x: position.x, y: position.y, committedX: data.position?.x, committedY: data.position?.y,
        due: Infinity, revision: 0, eligible, attempts: 0, coalesced: false, retired: false,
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
      const blocked = owner?.retired === true && owner.accountId === accountId;
      if (blocked && metrics) metrics.counts.saveAdmissionBlocked++;
      return blocked;
    },
    hasCapacity() {
      const available = byCharacter.size < MAX_PLAYERS;
      if (!available && metrics) metrics.counts.saveAdmissionBlocked++;
      return available;
    },
    observe, poll, remove, resources, prepareShutdown,
    getShutdownSummary: () => ({ ...shutdown }),
    start() {
      if (!Number.isFinite(shutdownDeadline)) timer ??= setInterval(poll, Math.min(100, interval / 2));
    },
    close() {
      if (closing) return closing;
      const started = now();
      prepareShutdown(started + SHUTDOWN_DRAIN_MS);
      clearInterval(timer);
      timer = undefined;
      for (const id of byPlayer.keys()) remove(id);
      let returnCleanup!: () => void;
      closing = new Promise<void>(resolve => {
        notifyDrain = resolve;
        if (!byCharacter.size) resolve();
        const drain = setInterval(poll, 25);
        const deadlineTimer = setTimeout(() => {
          for (const owner of byCharacter.values()) {
            finish(owner, 'shutdown_deadline');
            owner.abort?.abort();
          }
          resolve();
        }, Math.max(0, shutdownDeadline - now()));
        void Promise.resolve().then(poll);
        returnCleanup = () => {
          clearInterval(drain);
          clearTimeout(deadlineTimer);
          notifyDrain = undefined;
          metrics?.observe('shutdownDrainMs', now() - started);
        };
      }).finally(() => returnCleanup());
      return closing;
    },
  };
}
