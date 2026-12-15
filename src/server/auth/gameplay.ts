import { randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';
import { type AuthClientMessage, type AuthServerMessage, AUTH_TERMINAL_CLOSE } from '../../shared/authProtocol.ts';
import { PROTOCOL_VERSION } from '../../shared/protocol.ts';
import { MAX_PLAYERS } from '../../shared/config.ts';
import type { TrustedProxy } from './proxy.ts';
import { DatabaseError } from '../db/database.ts';
import type { ServerMetrics } from '../metrics/ServerMetrics.ts';
import { AuthError, RateLimiter } from './policy.ts';
import type { AccessIdentity, SessionAuthorization } from './service.ts';
import type { CharacterResumeAuthorization, CharacterSelection } from '../characters/service.ts';
import type { CharacterLoad } from '../characters/persistence.ts';

const MAX_JOBS = 4;
const MAX_AUTH_ATTEMPTS = 96;
const JOB_TIMEOUT_MS = 5000;
const RENEW_INTERVAL_MS = 1000;
type Phase = 'CONNECTED' | 'AUTH_PENDING' | 'AUTHENTICATED' | 'JOIN_PENDING' | 'INITIAL_SYNC' | 'IN_WORLD';

interface Controller {
  socket: WebSocket;
  entity: Entity;
  activeSince?: number;
  resumed: boolean;
  reservedAt: number;
}

interface Entity {
  accountId: string;
  characterId: string;
  playerId: string;
  mapId: string;
  worldVisitRequested: boolean;
  controller?: Controller;
  lostAt?: number;
  lastDamageAt?: number;
}

interface Context extends AccessIdentity {
  sessionExpiresAt: number;
  sessionDeadline: number;
  tokenDeadline: number;
  leaseDeadline: number;
  nextCheck: number;
}
interface Connection {
  phase: Phase;
  admissionDeadline: number;
  pending?: AccessIdentity;
  context?: Context;
  jobDeadline?: number;
  nextRenew: number;
  traveling?: boolean;
  sync?: { syncId: string; tick: number };
  controller?: Controller;
}

export interface GameplayAuthOptions {
  origin: string;
  trustedProxy?: TrustedProxy;
  service: SessionAuthorization;
  selectCharacter: CharacterSelection;
  verifyResume: CharacterResumeAuthorization;
  retention?: false | { graceMs?: number; hardLimitMs?: number; quietMs?: number; now?: () => number };
  recheckMs?: number;
  leaseMs?: number;
}

export function createGameplayAuth(options: GameplayAuthOptions, hooks: {
  reply: (socket: WebSocket, message: AuthServerMessage) => boolean;
  error: (socket: WebSocket, code: string) => void;
  close: (socket: WebSocket, code: number, reason: string) => void;
  controllerEnded?: (socket: WebSocket, reason: string) => void;
  join: (socket: WebSocket, playerId: string, character?: CharacterLoad) => void;
  neutralize: (playerId: string) => void;
  despawn: (playerId: string) => void;
  blocksLoad: (characterId: string, accountId: string) => boolean;
  hasPersistenceCapacity?: () => boolean;
}, metrics?: ServerMetrics) {
  const connections = new Map<WebSocket, Connection>();
  const accounts = new Map<string, Entity>();
  const characters = new Map<string, Entity>();
  const players = new Map<string, Entity>();
  const retaining = new Set<Entity>();
  const pendingAdmissions = new Map<string, { count: number; generation: number }>();
  const attempts = new RateLimiter(1);
  const recheckMs = options.recheckMs ?? 5000;
  const leaseMs = options.leaseMs ?? 10_000;
  if (!Number.isSafeInteger(recheckMs) || !Number.isSafeInteger(leaseMs) || recheckMs < 50 || leaseMs <= recheckMs) {
    throw new RangeError('Invalid WebSocket authorization intervals');
  }
  let jobs = 0;
  let checking = false;
  let stopping = false;
  const retention = options.retention || {};
  const graceMs = retention.graceMs ?? 15_000;
  const hardLimitMs = retention.hardLimitMs ?? 30_000;
  const quietMs = retention.quietMs ?? 5000;
  const retentionNow = retention.now ?? (() => performance.now());
  if (![graceMs, hardLimitMs, quietMs].every(value => Number.isSafeInteger(value) && value > 0) ||
      graceMs > hardLimitMs || quietMs > hardLimitMs || hardLimitMs > 60_000) throw new RangeError('Invalid retention intervals');

  function retentionDeadline(entity: Entity) {
    const lostAt = entity.lostAt!;
    return Math.min(lostAt + hardLimitMs, Math.max(lostAt + graceMs, (entity.lastDamageAt ?? -Infinity) + quietMs));
  }

  function destroy(entity: Entity, expiredAt?: number) {
    if (characters.get(entity.characterId) !== entity) return;
    accounts.delete(entity.accountId);
    characters.delete(entity.characterId);
    players.delete(entity.playerId);
    retaining.delete(entity);
    if (entity.controller) hooks.neutralize(entity.playerId);
    entity.controller = undefined;
    hooks.despawn(entity.playerId);
    if (expiredAt !== undefined) {
      if (metrics) metrics.counts.retentionExpiries++;
      metrics?.observe('retentionDurationMs', expiredAt - entity.lostAt!);
      metrics?.observe('retentionExpiryLagMs', expiredAt - retentionDeadline(entity));
    }
  }

  function remove(socket: WebSocket) {
    const controller = connections.get(socket)?.controller;
    connections.delete(socket);
    if (!controller || controller.entity.controller !== controller) return;
    const { entity, activeSince } = controller;
    entity.controller = undefined;
    hooks.neutralize(entity.playerId);
    if (stopping || options.retention === false || (activeSince === undefined && entity.lostAt === undefined)) {
      destroy(entity);
      return;
    }
    const at = retentionNow();
    // An abandoned rebind never rearms grace. A successful controller must
    // remain active continuously for at least a full basic grace to rearm it.
    if (activeSince !== undefined && (entity.lostAt === undefined || at - activeSince >= graceMs)) {
      entity.lostAt = at;
      if (metrics) metrics.counts.retentionStarts++;
    }
    if (at >= retentionDeadline(entity)) {
      if (activeSince !== undefined) {
        if (metrics) metrics.counts.retentionBudgetExhausted++;
        destroy(entity);
      } else destroy(entity, at);
    } else retaining.add(entity);
  }
  function end(socket: WebSocket, reason: string, notice?: 'auth_expired' | 'auth_revoked', temporary = false) {
    const started = performance.now();
    if (connections.get(socket)?.controller) hooks.controllerEnded?.(socket, reason);
    remove(socket);
    if (notice) hooks.reply(socket, { version: PROTOCOL_VERSION, type: notice });
    else hooks.error(socket, reason);
    hooks.close(socket, temporary ? 1013 : AUTH_TERMINAL_CLOSE, reason);
    if (notice === 'auth_revoked') metrics?.observe('authRevocationCleanupMs', performance.now() - started);
  }
  function isCurrent(socket: WebSocket, connection: Connection) {
    return connections.get(socket) === connection && socket.readyState === socket.OPEN;
  }
  function enforce(socket: WebSocket, connection: Connection, now: number, wall: number) {
    if (stopping || !isCurrent(socket, connection)) return false;
    const { context, phase, admissionDeadline, jobDeadline } = connection;
    if (context && (now >= context.tokenDeadline || now >= context.sessionDeadline ||
        wall >= context.accessExpiresAt || wall >= context.sessionExpiresAt)) {
      end(socket, 'AUTH_EXPIRED', 'auth_expired');
    } else if (context && now >= context.leaseDeadline) {
      end(socket, 'AUTH_UNAVAILABLE', undefined, true);
    } else if (!connection.traveling && connection.controller?.resumed && phase === 'INITIAL_SYNC' &&
        retentionNow() >= retentionDeadline(connection.controller.entity)) {
      end(socket, 'CHARACTER_RETENTION_EXPIRED', undefined, true);
    } else if (phase !== 'IN_WORLD' && now >= admissionDeadline) {
      end(socket, 'AUTH_TIMEOUT');
    } else if (jobDeadline !== undefined && now >= jobDeadline) {
      end(socket, 'AUTH_UNAVAILABLE', undefined, true);
    } else return true;
    return false;
  }

  function expireRetention() {
    if (!retaining.size) return;
    const at = retentionNow();
    for (const entity of retaining) {
      if (at < retentionDeadline(entity)) continue;
      if (entity.controller) end(entity.controller.socket, 'CHARACTER_RETENTION_EXPIRED', undefined, true);
      else destroy(entity, at);
    }
  }

  function markChecked(context: Context, now: number) {
    // Each successful database read is credited from its start, not from a delayed completion.
    context.leaseDeadline = now + leaseMs;
    context.nextCheck = now + recheckMs * (0.8 + 0.2 * Math.random());
  }

  async function authorize(socket: WebSocket, connection: Connection, token: string, renew: boolean) {
    const now = performance.now();
    const wall = Date.now();
    if (!enforce(socket, connection, now, wall)) return;
    if (connection.jobDeadline !== undefined) {
      hooks.error(socket, 'AUTH_PENDING');
      return;
    }
    if (renew ? connection.phase !== 'IN_WORLD' && !connection.traveling : connection.phase !== 'CONNECTED') {
      hooks.error(socket, 'AUTH_STATE');
      return;
    }
    if (renew && now < connection.nextRenew) {
      hooks.error(socket, 'AUTH_RATE_LIMITED');
      return;
    }
    if (!renew) {
      try {
        attempts.hit('auth', MAX_AUTH_ATTEMPTS, 1000);
      } catch {
        end(socket, 'AUTH_RATE_LIMITED', undefined, true);
        return;
      }
    }
    if (jobs >= MAX_JOBS) {
      metrics && metrics.counts.authBusy++;
      if (renew) hooks.error(socket, 'AUTH_BUSY');
      else end(socket, 'AUTH_BUSY', undefined, true);
      return;
    }
    if (!renew) connection.phase = 'AUTH_PENDING';
    if (renew) connection.nextRenew = now + RENEW_INTERVAL_MS;
    connection.jobDeadline = now + JOB_TIMEOUT_MS;
    jobs++;
    metrics?.observe('authJobs', jobs);
    try {
      const identity = await options.service.identify(`Bearer ${token}`);
      token = '';
      if (!enforce(socket, connection, performance.now(), Date.now())) return;
      const existing = connection.context;
      if (!identity || (existing && (existing.sessionId !== identity.sessionId || existing.accountId !== identity.accountId))) {
        end(socket, 'AUTH_INVALID');
        return;
      }
      // A logout before this assignment is visible to the upcoming SQL read. A later
      // logout invalidates the pending connection even if that read returns old data.
      connection.pending = identity;
      const checkedAt = performance.now();
      if (metrics) metrics.counts.authQueries++;
      const active = await options.service.validate(identity);
      const finished = performance.now();
      const currentWall = Date.now();
      if (!enforce(socket, connection, finished, currentWall)) return;
      if (existing && identity.accessExpiresAt <= existing.accessExpiresAt) {
        hooks.error(socket, 'AUTH_STALE');
        return;
      }
      const sessionExpiresAt = Math.min(active.expiresAt.getTime(), existing?.sessionExpiresAt ?? Infinity);
      const sessionDeadline = Math.min(finished + sessionExpiresAt - currentWall, existing?.sessionDeadline ?? Infinity);
      const expiresInMs = Math.floor(Math.min(identity.accessExpiresAt - currentWall, sessionDeadline - finished));
      if (expiresInMs <= 0) {
        end(socket, 'AUTH_EXPIRED', 'auth_expired');
        return;
      }
      if (finished >= checkedAt + leaseMs) {
        end(socket, 'AUTH_UNAVAILABLE', undefined, true);
        return;
      }
      const context: Context = {
        ...identity, sessionExpiresAt, sessionDeadline, tokenDeadline: finished + expiresInMs, leaseDeadline: 0, nextCheck: 0,
      };
      markChecked(context, checkedAt);
      connection.context = context;
      if (!renew) connection.phase = 'AUTHENTICATED';
      hooks.reply(socket, { version: PROTOCOL_VERSION, type: renew ? 'auth_renew_result' : 'auth_result', expiresInMs });
    } catch (error) {
      if (!isCurrent(socket, connection)) return;
      if (error instanceof AuthError && error.status === 401) end(socket, 'AUTH_INVALID');
      else {
        if (error instanceof DatabaseError && error.code === 'DB_BUSY' && metrics) metrics.counts.authDbBusy++;
        if (renew) hooks.error(socket, 'AUTH_UNAVAILABLE');
        else end(socket, 'AUTH_UNAVAILABLE', undefined, true);
      }
    } finally {
      jobs--;
      connection.pending = undefined;
      connection.jobDeadline = undefined;
      metrics?.observe(renew ? 'authRenewMs' : 'authAdmissionMs', performance.now() - now);
    }
  }

  async function revalidate() {
    if (checking || jobs >= MAX_JOBS) return;
    const now = performance.now();
    const wall = Date.now();
    const due: [WebSocket, Connection, Context][] = [];
    for (const [socket, connection] of connections) {
      if (connection.context && connection.context.nextCheck <= now && enforce(socket, connection, now, wall)) {
        due.push([socket, connection, connection.context]);
      }
    }
    if (!due.length) return;
    checking = true;
    jobs++;
    metrics?.observe('authJobs', jobs);
    try {
      if (metrics) metrics.counts.authRevalidations++;
      const active = await options.service.batch(due.map(item => item[2]));
      const finished = performance.now();
      const currentWall = Date.now();
      for (const [socket, connection, context] of due) {
        if (connection.context !== context || !enforce(socket, connection, finished, currentWall)) continue;
        const expiry = active.get(context.sessionId);
        if (!expiry) end(socket, 'AUTH_REVOKED', 'auth_revoked');
        else {
          context.sessionExpiresAt = Math.min(context.sessionExpiresAt, expiry.getTime());
          context.sessionDeadline = Math.min(context.sessionDeadline, finished + context.sessionExpiresAt - currentWall);
          if (enforce(socket, connection, finished, currentWall)) {
            metrics?.observe('authRecheckIntervalMs', now - (context.leaseDeadline - leaseMs));
            markChecked(context, now);
          }
        }
      }
    } catch (error) {
      // Leave the existing lease unchanged. The next bounded batch may retry.
      if (metrics) {
        metrics.counts.authRecheckFailures++;
        if (error instanceof DatabaseError && error.code === 'DB_BUSY') metrics.counts.authDbBusy++;
      }
    } finally {
      checking = false;
      jobs--;
      metrics?.observe('authRevalidationMs', performance.now() - now);
    }
  }

  async function claim(socket: WebSocket, characterId: string, worldVisit = false) {
    const connection = connections.get(socket);
    const context = connection?.context;
    const started = performance.now();
    if (!connection || !enforce(socket, connection, started, Date.now())) return;
    if (connection.phase === 'JOIN_PENDING') return hooks.error(socket, 'JOIN_PENDING');
    if (connection.controller) return hooks.error(socket, 'ALREADY_JOINED');
    if (connection.phase !== 'AUTHENTICATED' || !context) return hooks.error(socket, 'AUTH_REQUIRED');
    expireRetention();
    if (hooks.blocksLoad(characterId, context.accountId)) {
      end(socket, 'CHARACTER_SAVE_PENDING', undefined, true);
      return;
    }

    connection.phase = 'JOIN_PENDING';
    connection.jobDeadline = started + JOB_TIMEOUT_MS;
    const pending = pendingAdmissions.get(characterId) ?? { count: 0, generation: 0 };
    pendingAdmissions.set(characterId, pending);
    pending.count++;
    const generation = pending.generation;
    const observed = characters.get(characterId);
    const candidate = options.retention !== false && observed?.accountId === context.accountId ? observed : undefined;
    const hadController = !!observed?.controller;
    try {
      let character: CharacterLoad | undefined;
      if (candidate) {
        await options.verifyResume(context, characterId, candidate.mapId);
        if (candidate.worldVisitRequested !== worldVisit) {
          end(socket, 'CHARACTER_SAVE_PENDING', undefined, true);
          return;
        }
      } else character = await options.selectCharacter(context, characterId, worldVisit);
      if (connection.context !== context || !enforce(socket, connection, performance.now(), Date.now())) return;
      expireRetention();
      if (candidate && characters.get(characterId) !== candidate) {
        end(socket, 'CHARACTER_RETENTION_EXPIRED', undefined, true);
        return;
      }
      if (hooks.blocksLoad(characterId, context.accountId)) {
        end(socket, 'CHARACTER_SAVE_PENDING', undefined, true);
        return;
      }
      const accountEntity = accounts.get(context.accountId);
      if (hadController || generation !== pending.generation || (accountEntity && accountEntity !== candidate) ||
          candidate?.controller || (!candidate && characters.has(characterId))) {
        if (metrics) metrics.counts.duplicateControllers++;
        end(socket, 'CONTROLLER_EXISTS', undefined, true);
        return;
      }
      if (!candidate && characters.size >= MAX_PLAYERS) {
        if (metrics) metrics.counts.entityCapacityRejections++;
        end(socket, 'SERVER_FULL', undefined, true);
        return;
      }
      if (!candidate && hooks.hasPersistenceCapacity?.() === false) {
        end(socket, 'CHARACTER_SAVE_PENDING', undefined, true);
        return;
      }
      const entity: Entity = candidate ?? { accountId: context.accountId, characterId, playerId: randomUUID(), mapId: character!.mapId, worldVisitRequested: worldVisit };
      const controller = { socket, entity, resumed: !!candidate, reservedAt: performance.now() };
      connection.controller = entity.controller = controller;
      if (!candidate) {
        accounts.set(entity.accountId, entity);
        characters.set(entity.characterId, entity);
        players.set(entity.playerId, entity);
      }
      if (metrics) {
        metrics.counts.controllerGenerations++;
        if (candidate) metrics.counts.resumeReservations++;
      }
      pending.generation++;
      connection.phase = 'INITIAL_SYNC';
      hooks.join(socket, entity.playerId, character);
    } catch (error) {
      if (connection.context !== context || !enforce(socket, connection, performance.now(), Date.now())) return;
      if (error instanceof AuthError) {
        if (error.status === 401) end(socket, 'AUTH_REVOKED', 'auth_revoked');
        else {
          connection.phase = 'AUTHENTICATED';
          hooks.error(socket, error.code);
        }
      } else {
        end(socket, error instanceof DatabaseError && error.code === 'DB_BUSY' ? 'DB_BUSY' : 'CHARACTER_DB_UNAVAILABLE',
          undefined, true);
      }
    } finally {
      if (--pending.count === 0) pendingAdmissions.delete(characterId);
      connection.jobDeadline = undefined;
      metrics?.observe('characterLookupMs', performance.now() - started);
    }
  }

  let scheduler: NodeJS.Timeout | undefined;
  return {
    start() { scheduler ??= setInterval(() => { void revalidate(); }, Math.min(250, recheckMs)); },
    add(socket: WebSocket, admissionDeadline: number) {
      connections.set(socket, { phase: 'CONNECTED', admissionDeadline, nextRenew: 0 });
    },
    remove,
    stop() {
      stopping = true;
      clearInterval(scheduler);
      for (const entity of characters.values()) destroy(entity);
    },
    expire() {
      const now = performance.now();
      const wall = Date.now();
      for (const [socket, connection] of connections) enforce(socket, connection, now, wall);
      expireRetention();
    },
    alive(socket: WebSocket) {
      const connection = connections.get(socket);
      return !!connection && enforce(socket, connection, performance.now(), Date.now());
    },
    inWorld(socket: WebSocket) { return connections.get(socket)?.phase === 'IN_WORLD'; },
    hasActiveController(playerId: string) {
      const controller = players.get(playerId)?.controller;
      if (!controller) return false;
      const connection = connections.get(controller.socket);
      const context = connection?.context;
      if (!context || connection.phase !== 'IN_WORLD' || connection.controller !== controller ||
          controller.socket.readyState !== controller.socket.OPEN) return false;
      const now = performance.now();
      const wall = Date.now();
      return now < context.tokenDeadline && now < context.sessionDeadline && now < context.leaseDeadline &&
        wall < context.accessExpiresAt && wall < context.sessionExpiresAt;
    },
    canSave(playerId: string) {
      const entity = players.get(playerId);
      return !!entity && (!retaining.has(entity) || retentionNow() < retentionDeadline(entity));
    },
    damaged(attackerId: string, targetId: string) {
      if (options.retention === false) return;
      const at = retentionNow();
      const attacker = players.get(attackerId);
      const target = players.get(targetId);
      if (attacker && (!retaining.has(attacker) || at < retentionDeadline(attacker))) attacker.lastDamageAt = at;
      if (target) {
        const retained = retaining.has(target);
        if (!retained || at < retentionDeadline(target)) target.lastDamageAt = at;
        if (metrics && retained) metrics.counts.retainedDamageContacts++;
      }
    },
    claim,
    beginTravel(socket: WebSocket, timeoutMs: number) {
      const connection = connections.get(socket)!;
      connection.phase = 'INITIAL_SYNC';
      connection.traveling = true;
      connection.admissionDeadline = performance.now() + timeoutMs;
      connection.sync = undefined;
    },
    sentSnapshot(socket: WebSocket, tick: number) {
      const connection = connections.get(socket);
      if (connection?.phase !== 'INITIAL_SYNC' || connection.sync) return;
      const syncId = randomUUID();
      connection.sync = { syncId, tick };
      hooks.reply(socket, { version: PROTOCOL_VERSION, type: 'initial_sync', tick, syncId });
    },
    handle(socket: WebSocket, message: AuthClientMessage) {
      const connection = connections.get(socket);
      if (!connection) return false;
      if (message.type === 'leave_world') {
        if (connection.phase !== 'IN_WORLD' || !connection.controller?.entity.worldVisitRequested ||
            !enforce(socket, connection, performance.now(), Date.now())) return false;
        destroy(connection.controller.entity);
        connections.delete(socket);
        hooks.close(socket, 1000, 'Left world');
        return false;
      }
      if (message.type === 'sync_ack') {
        if (connection.phase !== 'INITIAL_SYNC' || connection.sync?.syncId !== message.syncId ||
            connection.sync.tick !== message.tick) {
          hooks.error(socket, 'INVALID_SYNC');
          return false;
        }
        const controller = connection.controller!;
        if (!connection.traveling) controller.activeSince = retentionNow();
        retaining.delete(controller.entity);
        if (!connection.traveling && controller.resumed) {
          if (metrics) metrics.counts.resumeCompleted++;
          metrics?.observe('resumeSyncMs', performance.now() - controller.reservedAt);
        } else if (!connection.traveling && metrics) metrics.counts.freshAdmissions++;
        connection.sync = undefined;
        connection.phase = 'IN_WORLD';
        connection.traveling = false;
        return true;
      }
      void authorize(socket, connection, message.accessToken, message.type === 'auth_renew');
      return false;
    },
    revoke(sessionId: string) {
      for (const [socket, connection] of connections) {
        if (connection.pending?.sessionId === sessionId || connection.context?.sessionId === sessionId) {
          end(socket, 'AUTH_REVOKED', 'auth_revoked');
        }
      }
    },
    resources() {
      let controllers = 0;
      let activeControllers = 0;
      let rebinding = 0;
      for (const entity of characters.values()) {
        if (entity.controller) controllers++;
        if (entity.controller?.activeSince !== undefined) activeControllers++;
      }
      for (const entity of retaining) if (entity.controller) rebinding++;
      return { authConnections: connections.size, authControllers: controllers, activeControllers,
        characterControllers: controllers, authJobs: jobs,
        retainedEntities: retaining.size - rebinding, rebindingEntities: rebinding, characterEntities: characters.size };
    },
  };
}
