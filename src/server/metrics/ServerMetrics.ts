import { monitorEventLoopDelay, performance } from 'node:perf_hooks';

export class Samples {
  private values: Float64Array;
  private count = 0;
  private sum = 0;
  private min = Infinity;
  private max = -Infinity;

  constructor(capacity = 8192) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) throw new RangeError('Sample capacity must be a positive integer');
    this.values = new Float64Array(capacity);
  }

  add(value: number) {
    this.values[this.count % this.values.length] = value;
    this.count++;
    this.sum += value;
    this.min = Math.min(this.min, value);
    this.max = Math.max(this.max, value);
  }

  summary() {
    const retained = Math.min(this.count, this.values.length);
    const sorted = this.values.slice(0, retained).sort();
    const percentile = (p: number) => retained ? sorted[Math.ceil(p * retained) - 1] : null;
    return {
      count: this.count, retained, min: retained ? this.min : null, max: retained ? this.max : null,
      mean: retained ? this.sum / this.count : null, p50: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99),
    };
  }
}

function counters() {
  return {
    ticks: 0, snapshots: 0, tickOverruns: 0, callbackOverruns: 0, catchUpSteps: 0,
    discardedScheduleMs: 0, coalescedSnapshots: 0,
    connectionAttempts: 0, connectionsJoined: 0, connectionsRejected: 0, connectionsClosed: 0,
    inboundMessages: 0, inboundBytes: 0, outboundMessages: 0, outboundBytes: 0,
    validationFailures: 0, rateLimited: 0, sendErrors: 0, socketErrors: 0,
    heartbeatTerminations: 0, backlogTerminations: 0, snapshotMessages: 0, snapshotBytes: 0,
    upgradeRejections: 0, serverFullRejections: 0, joinTimeouts: 0, incompatibleJoins: 0,
    slotsReleased: 0, reapedClosingSessions: 0, projectedBacklogTerminations: 0,
    transportOnlyReleases: 0, ownerProjectilesRemoved: 0,
    actionsAccepted: 0, actionsRejected: 0, actionsExpired: 0, actionsDropped: 0,
    meleeHits: 0, parries: 0, projectileHits: 0, eventsDelivered: 0, eventOverflows: 0,
    projectileCapRejections: 0, playerDefeats: 0, playerRespawns: 0,
    authQueries: 0, authRevalidations: 0, authBusy: 0, authDbBusy: 0, authRecheckFailures: 0,
    positionFallbacks: 0, saveScheduled: 0, saveSkipped: 0, saveStarted: 0, saveCompleted: 0,
    saveCoalesced: 0, saveRetries: 0, saveConflicts: 0, saveFailed: 0, saveUncertain: 0, saveDbBusy: 0,
    savePoolDeferred: 0,
    finalSaveRequested: 0, finalSaveSkipped: 0, finalSaveCommitted: 0, finalSaveEquivalent: 0, finalSaveFailed: 0,
    saveAdmissionBlocked: 0, saveInvalidScope: 0, saveRecoveryAttempts: 0, saveRecoveryRead: 0, saveRecoveryFailed: 0,
    saveRetryExhausted: 0,
    retentionStarts: 0, retentionExpiries: 0, retentionBudgetExhausted: 0,
    retainedDamageContacts: 0, controllerGenerations: 0,
    duplicateControllers: 0, entityCapacityRejections: 0, resumeReservations: 0, resumeCompleted: 0,
    freshAdmissions: 0, preSyncInputsBlocked: 0,
  };
}

export class ServerMetrics {
  counts = counters();
  private samples = new Map<
    'fullTickMs' | 'simulationMs' | 'schedulingDelayMs' | 'schedulerCallbackMs' | 'snapshotCreateMs' |
    'snapshotEncodeMs' | 'snapshotStringifyMs' | 'serializationMs' | 'encodedSnapshotBytes' | 'recipientsPerSnapshot' | 'broadcastFanoutMs' |
    'snapshotPipelineMs' | 'projectileStepMs' | 'players' | 'livingDummies' | 'projectiles' |
    'projectilesAtSpawn' | 'pendingActions' | 'bufferedActions' | 'queuedEvents' |
    'joinAdmissionMs' | 'slotReleaseMs' | 'sessionCleanupMs' | 'closeToTransportMs' | 'trackedSockets' |
    'reservedSessions' | 'pendingHandshakes' | 'pendingAtFull' | 'queueAtTerminationBytes' |
    'authJobs' | 'authAdmissionMs' | 'authRenewMs' | 'authRevalidationMs' | 'authRecheckIntervalMs' |
    'authRevocationCleanupMs' | 'authSyncMs' | 'characterLookupMs' |
    'saveQueueWaitMs' | 'saveDurationMs' | 'saveQueueDepth' | 'saveUnsavedAgeMs' | 'saveDirtyCharacters' |
    'finalSaveQueueWaitMs' | 'finalSaveDurationMs' | 'finalizationMs' | 'shutdownDrainMs' |
    'retentionDurationMs' | 'retentionExpiryLagMs' | 'resumeSyncMs', Samples
  >();
  private readonly capacity: number;
  private lag = monitorEventLoopDelay({ resolution: 10 });
  private started = performance.now();
  private cpu = process.cpuUsage();
  private elu = performance.eventLoopUtilization();
  private active = false;
  private maxSendQueueBytes = 0;
  private abnormal: Record<string, number>[] = [];

  constructor(capacity = 8192) {
    this.capacity = capacity;
  }

  reset() {
    this.counts = counters();
    this.samples.clear();
    this.maxSendQueueBytes = 0;
    this.abnormal.length = 0;
    this.started = performance.now();
    this.cpu = process.cpuUsage();
    this.elu = performance.eventLoopUtilization();
    this.lag.reset();
    this.lag.enable();
    this.active = true;
  }

  stop() {
    this.lag.disable();
    this.active = false;
  }

  observe(name: Parameters<typeof this.samples.set>[0], value: number) {
    if (!this.active) return;
    let sample = this.samples.get(name);
    if (!sample) {
      sample = new Samples(this.capacity);
      this.samples.set(name, sample);
    }
    sample.add(value);
  }

  sendQueue(bytes: number) {
    if (this.active) this.maxSendQueueBytes = Math.max(bytes, this.maxSendQueueBytes);
  }

  recordAbnormal(sample: Record<string, number>) {
    if (!this.active) return;
    if (this.abnormal.length === 32) this.abnormal.shift();
    this.abnormal.push(sample);
  }

  report() {
    const elapsedSeconds = (performance.now() - this.started) / 1000;
    const cpu = process.cpuUsage(this.cpu);
    const memory = process.memoryUsage();
    const ms = (ns: number) => this.lag.count ? ns / 1e6 : null;
    return {
      elapsedSeconds,
      counters: { ...this.counts },
      samples: Object.fromEntries(Array.from(this.samples, ([name, sample]) => [name, sample.summary()])),
      gauges: { maxSendQueueBytes: this.maxSendQueueBytes },
      abnormalCallbacks: [...this.abnormal],
      runtime: {
        cpuUserMs: cpu.user / 1000, cpuSystemMs: cpu.system / 1000,
        cpuOneCorePercent: (cpu.user + cpu.system) / (elapsedSeconds * 10_000),
        rssBytes: memory.rss, heapUsedBytes: memory.heapUsed, heapTotalBytes: memory.heapTotal,
        eventLoopUtilization: performance.eventLoopUtilization(this.elu).utilization,
        eventLoopDelayMs: {
          mean: ms(this.lag.mean), p50: ms(this.lag.percentile(50)), p95: ms(this.lag.percentile(95)),
          p99: ms(this.lag.percentile(99)), max: ms(this.lag.max),
        },
      },
    };
  }
}
