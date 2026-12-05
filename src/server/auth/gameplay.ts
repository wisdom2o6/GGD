import { randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';
import { type AuthClientMessage, type AuthServerMessage, AUTH_TERMINAL_CLOSE } from '../../shared/authProtocol.ts';
import { PROTOCOL_VERSION } from '../../shared/protocol.ts';
import { DatabaseError } from '../db/database.ts';
import type { ServerMetrics } from '../metrics/ServerMetrics.ts';
import { AuthError, RateLimiter } from './policy.ts';
import type { AccessIdentity, SessionAuthorization } from './service.ts';

const MAX_JOBS = 4;
const MAX_AUTH_ATTEMPTS = 96;
const JOB_TIMEOUT_MS = 5000;
const RENEW_INTERVAL_MS = 1000;
type Phase = 'CONNECTED' | 'AUTH_PENDING' | 'AUTHENTICATED' | 'INITIAL_SYNC' | 'IN_WORLD';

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
  sync?: { syncId: string; tick: number };
}

export interface GameplayAuthOptions {
  origin: string;
  service: SessionAuthorization;
  recheckMs?: number;
  leaseMs?: number;
}

export function createGameplayAuth(options: GameplayAuthOptions, hooks: {
  reply: (socket: WebSocket, message: AuthServerMessage) => boolean;
  error: (socket: WebSocket, code: string) => void;
  close: (socket: WebSocket, code: number, reason: string) => void;
}, metrics?: ServerMetrics) {
  const connections = new Map<WebSocket, Connection>();
  const owners = new Map<string, WebSocket>();
  const attempts = new RateLimiter(1);
  const recheckMs = options.recheckMs ?? 5000;
  const leaseMs = options.leaseMs ?? 10_000;
  if (!Number.isSafeInteger(recheckMs) || !Number.isSafeInteger(leaseMs) || recheckMs < 50 || leaseMs <= recheckMs) {
    throw new RangeError('Invalid WebSocket authorization intervals');
  }
  let jobs = 0;
  let checking = false;

  function remove(socket: WebSocket) {
    const account = connections.get(socket)?.context?.accountId;
    if (account && owners.get(account) === socket) owners.delete(account);
    connections.delete(socket);
  }
  function end(socket: WebSocket, reason: string, notice?: 'auth_expired' | 'auth_revoked', temporary = false) {
    const started = performance.now();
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
    if (!isCurrent(socket, connection)) return false;
    const { context, phase, admissionDeadline, jobDeadline } = connection;
    if (context && (now >= context.tokenDeadline || now >= context.sessionDeadline ||
        wall >= context.accessExpiresAt || wall >= context.sessionExpiresAt)) {
      end(socket, 'AUTH_EXPIRED', 'auth_expired');
    } else if (context && now >= context.leaseDeadline) {
      end(socket, 'AUTH_UNAVAILABLE', undefined, true);
    } else if (phase !== 'IN_WORLD' && now >= admissionDeadline) {
      end(socket, 'AUTH_TIMEOUT');
    } else if (jobDeadline !== undefined && now >= jobDeadline) {
      end(socket, 'AUTH_UNAVAILABLE', undefined, true);
    } else return true;
    return false;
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
    if (renew ? connection.phase !== 'IN_WORLD' : connection.phase !== 'CONNECTED') {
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

  let scheduler: NodeJS.Timeout | undefined;
  return {
    start() { scheduler ??= setInterval(() => { void revalidate(); }, Math.min(250, recheckMs)); },
    add(socket: WebSocket, admissionDeadline: number) {
      connections.set(socket, { phase: 'CONNECTED', admissionDeadline, nextRenew: 0 });
    },
    remove,
    stop() { clearInterval(scheduler); },
    expire() {
      const now = performance.now();
      const wall = Date.now();
      for (const [socket, connection] of connections) enforce(socket, connection, now, wall);
    },
    alive(socket: WebSocket) {
      const connection = connections.get(socket);
      return !!connection && enforce(socket, connection, performance.now(), Date.now());
    },
    inWorld(socket: WebSocket) { return connections.get(socket)?.phase === 'IN_WORLD'; },
    claim(socket: WebSocket) {
      const connection = connections.get(socket);
      const context = connection?.context;
      if (!connection || connection.phase !== 'AUTHENTICATED' || !context) return 'AUTH_REQUIRED';
      if (owners.has(context.accountId)) return 'CONTROLLER_EXISTS';
      owners.set(context.accountId, socket);
      connection.phase = 'INITIAL_SYNC';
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
      if (message.type === 'sync_ack') {
        if (connection.phase !== 'INITIAL_SYNC' || connection.sync?.syncId !== message.syncId ||
            connection.sync.tick !== message.tick) {
          hooks.error(socket, 'INVALID_SYNC');
          return false;
        }
        connection.sync = undefined;
        connection.phase = 'IN_WORLD';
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
      return { authConnections: connections.size, authControllers: owners.size, authJobs: jobs };
    },
  };
}
