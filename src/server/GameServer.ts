import { randomUUID } from 'node:crypto';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { DEFAULT_SERVER_PORT, MAX_PLAYERS, SIMULATION_HZ, SNAPSHOT_HZ, WORLD_SIZE, type CombatMode } from '../shared/config.ts';
import { MAX_CLIENT_MESSAGE_BYTES, parseClientMessage, PROTOCOL_VERSION, PVP_SUBPROTOCOL, type ServerMessage } from '../shared/protocol.ts';
import { GameWorld } from './GameWorld.ts';
import type { ServerMetrics } from './metrics/ServerMetrics.ts';

interface ClientSession {
  playerId?: string;
  joinedTick?: number;
  alive: boolean;
  tokens: number;
  lastRefill: number;
  joinTimeout: NodeJS.Timeout;
}

interface ServerOptions {
  host?: string;
  port?: number;
  tickRate?: number;
  snapshotRate?: number;
  combatMode?: CombatMode;
  log?: (message: string) => void;
  metrics?: ServerMetrics;
}

const MESSAGES_PER_SECOND = 60;
const MESSAGE_BURST = 90;
const MAX_BACKLOG = 64 * 1024;

export async function startGameServer({
  host = '127.0.0.1',
  port = DEFAULT_SERVER_PORT,
  tickRate = SIMULATION_HZ,
  snapshotRate = SNAPSHOT_HZ,
  combatMode = 'PVE',
  log = console.log,
  metrics,
}: ServerOptions = {}) {
  if (!Number.isSafeInteger(tickRate) || !Number.isSafeInteger(snapshotRate) ||
    snapshotRate < 1 || tickRate < snapshotRate || tickRate > 1000) {
    throw new RangeError('Expected 1 <= snapshotRate <= tickRate <= 1000');
  }

  const world = new GameWorld(combatMode, metrics);
  const sessions = new Map<WebSocket, ClientSession>();
  const webSocketOptions = {
    host,
    port,
    maxPayload: MAX_CLIENT_MESSAGE_BYTES,
    perMessageDeflate: false,
    closeTimeout: 2000,
  };
  const server = new WebSocketServer(webSocketOptions);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.once('listening', () => {
      server.off('error', reject);
      resolve();
    });
  });
  server.on('error', (error) => log(`WebSocket server error: ${error.message}`));

  function send(socket: WebSocket, message: string, bytes?: number) {
    if (socket.readyState !== WebSocket.OPEN) return false;
    const queued = socket.bufferedAmount;
    metrics?.sendQueue(queued);
    if (queued > MAX_BACKLOG) {
      if (metrics) metrics.counts.backlogTerminations++;
      socket.terminate();
      return false;
    }
    if (metrics) {
      metrics.counts.outboundMessages++;
      metrics.counts.outboundBytes += bytes ?? Buffer.byteLength(message, 'utf8');
      socket.send(message, (error) => { if (error) metrics.counts.sendErrors++; });
      metrics.sendQueue(socket.bufferedAmount);
    } else socket.send(message);
    return true;
  }

  function reply(socket: WebSocket, message: ServerMessage) {
    send(socket, JSON.stringify(message));
  }

  function rejectMessage(socket: WebSocket, code: string) {
    if (metrics) {
      if (code === 'RATE_LIMITED') metrics.counts.rateLimited++;
      else if (code === 'SERVER_FULL' || code === 'JOIN_TIMEOUT' || code === 'PVP_CLIENT_REQUIRED') {
        metrics.counts.connectionsRejected++;
      } else metrics.counts.validationFailures++;
    }
    reply(socket, { version: PROTOCOL_VERSION, type: 'error', code });
  }

  function handleMessage(socket: WebSocket, session: ClientSession, data: RawData, binary: boolean) {
    if (metrics) {
      metrics.counts.inboundMessages++;
      metrics.counts.inboundBytes += Array.isArray(data) ?
        data.reduce((bytes, chunk) => bytes + chunk.byteLength, 0) : data.byteLength;
    }
    if (socket.readyState !== WebSocket.OPEN) return;
    const now = performance.now();
    session.tokens = Math.min(MESSAGE_BURST, session.tokens + (now - session.lastRefill) * MESSAGES_PER_SECOND / 1000);
    session.lastRefill = now;
    if (session.tokens < 1) {
      rejectMessage(socket, 'RATE_LIMITED');
      socket.close(1008, 'Rate limit exceeded');
      return;
    }
    session.tokens--;
    if (binary) {
      rejectMessage(socket, 'INVALID_MESSAGE');
      return;
    }
    const parsed = parseClientMessage(data.toString());
    if ('error' in parsed) {
      rejectMessage(socket, parsed.error);
      return;
    }
    const { message } = parsed;
    if (message.type === 'join') {
      if (session.playerId) {
        rejectMessage(socket, 'ALREADY_JOINED');
        return;
      }
      if (combatMode === 'PVP' && socket.protocol !== PVP_SUBPROTOCOL) {
        rejectMessage(socket, 'PVP_CLIENT_REQUIRED');
        socket.close(1008, 'PvP client required');
        return;
      }
      const playerId = randomUUID();
      if (!world.spawn(playerId)) {
        rejectMessage(socket, 'SERVER_FULL');
        socket.close(1013, 'World is full');
        return;
      }
      session.playerId = playerId;
      if (metrics) metrics.counts.connectionsJoined++;
      session.joinedTick = world.currentTick;
      clearTimeout(session.joinTimeout);
      reply(socket, {
        version: PROTOCOL_VERSION, type: 'welcome', playerId, world: WORLD_SIZE, tickRate, snapshotRate, combatMode,
        movementAbilities: true, meleeCombat: true, meleeParry: true, projectileCombat: true,
      });
      log(`Player joined: ${playerId}`);
      return;
    }
    if (!session.playerId) {
      rejectMessage(socket, 'JOIN_REQUIRED');
      return;
    }
    if (message.type === 'input') world.setInput(session.playerId, message, now);
    else reply(socket, { version: PROTOCOL_VERSION, type: 'pong', nonce: message.nonce, serverTime: Date.now() });
  }

  server.on('connection', (socket, request) => {
    if (metrics) metrics.counts.connectionAttempts++;
    socket.on('error', (error) => {
      if (metrics) metrics.counts.socketErrors++;
      log(`Client socket error: ${error.message}`);
    });
    socket.on('close', () => { if (metrics) metrics.counts.connectionsClosed++; });
    if (sessions.size >= MAX_PLAYERS) {
      rejectMessage(socket, 'SERVER_FULL');
      socket.close(1013, 'Server is full');
      return;
    }
    const joinTimeout = setTimeout(() => {
      rejectMessage(socket, 'JOIN_TIMEOUT');
      socket.close(1008, 'Join timeout');
    }, 5000);
    const session: ClientSession = {
      alive: true,
      tokens: MESSAGE_BURST,
      lastRefill: performance.now(),
      joinTimeout,
    };
    sessions.set(socket, session);
    log(`Client connected: ${request.socket.remoteAddress}`);
    socket.on('message', (data, binary) => handleMessage(socket, session, data, binary));
    socket.on('pong', () => { session.alive = true; });
    socket.on('close', (code) => {
      clearTimeout(session.joinTimeout);
      sessions.delete(socket);
      if (session.playerId) world.despawn(session.playerId);
      log(`Client disconnected: ${session.playerId ?? 'before join'} (${code})`);
    });
  });

  const stepMs = 1000 / tickRate;
  let previous = performance.now();
  let accumulatedMs = 0;
  let snapshotPhase = 0;
  const simulation = setInterval(() => {
    const now = performance.now();
    const elapsed = now - previous;
    const admitted = Math.min(elapsed, stepMs * 5);
    accumulatedMs += admitted;
    previous = now;
    let broadcast = false;
    let stepStarted = now;
    let steps = 0;
    function recordFullTick() {
      if (!metrics) return;
      const duration = performance.now() - stepStarted;
      metrics.observe('fullTickMs', duration);
      if (duration > stepMs) metrics.counts.tickOverruns++;
    }
    if (metrics) metrics.counts.discardedScheduleMs += elapsed - admitted;
    while (accumulatedMs >= stepMs) {
      if (metrics) {
        if (steps) recordFullTick();
        stepStarted = performance.now();
        metrics.observe('schedulingDelayMs', accumulatedMs - stepMs + (elapsed - admitted) + (stepStarted - now));
      }
      world.step(stepMs / 1000, now);
      if (metrics) metrics.observe('simulationMs', performance.now() - stepStarted);
      steps++;
      accumulatedMs -= stepMs;
      snapshotPhase += snapshotRate;
      if (snapshotPhase >= tickRate) {
        snapshotPhase -= tickRate;
        if (metrics && broadcast) metrics.counts.coalescedSnapshots++;
        broadcast = true;
      }
    }
    if (metrics) {
      metrics.counts.ticks += steps;
      metrics.counts.catchUpSteps += Math.max(0, steps - 1);
    }
    if (broadcast) {
      const started = metrics ? performance.now() : 0;
      const snapshot = world.snapshot(Date.now());
      if (metrics) {
        metrics.counts.snapshots++;
        metrics.observe('snapshotCreateMs', performance.now() - started);
        const state = world.getResourceCounts();
        metrics.observe('players', state.players);
        metrics.observe('livingDummies', state.livingDummies);
        metrics.observe('projectiles', state.projectiles);
        metrics.observe('pendingActions', state.pendingActions);
        metrics.observe('bufferedActions', state.bufferedActions);
        metrics.observe('queuedEvents', state.queuedEvents);
      }
      const events = world.drainCombatEvents();
      function encode(joinedTick: number) {
        const encodeStart = metrics ? performance.now() : 0;
        const visible = events.filter((event) => event.tick > joinedTick);
        const combatEvents = visible.filter((event) => event.type === 'MELEE_HIT' && event.attackerId !== snapshot.dummy?.id);
        const counterattackEvents = visible.filter((event) => event.type === 'MELEE_HIT' && event.attackerId === snapshot.dummy?.id);
        const parryEvents = visible.filter((event) => event.type === 'PARRY_SUCCESS');
        const projectileEvents = visible.filter((event) => event.type === 'PROJECTILE_HIT');
        const message = JSON.stringify({
          ...snapshot,
          combatEvents: combatEvents.length ? combatEvents : undefined,
          counterattackEvents: counterattackEvents.length ? counterattackEvents : undefined,
          parryEvents: parryEvents.length ? parryEvents : undefined,
          projectileEvents: projectileEvents.length ? projectileEvents : undefined,
        });
        if (!metrics) return { message, bytes: undefined, eventCount: visible.length };
        const bytes = Buffer.byteLength(message, 'utf8');
        metrics.observe('serializationMs', performance.now() - encodeStart);
        metrics.observe('encodedSnapshotBytes', bytes);
        return { message, bytes, eventCount: visible.length };
      }
      const common = encode(-1);
      const fanoutStart = metrics ? performance.now() : 0;
      let recipients = 0;
      for (const [socket, session] of sessions) {
        if (session.joinedTick === undefined) continue;
        const joinedTick = session.joinedTick;
        const { message, bytes, eventCount } = events.length && events[0].tick <= joinedTick ? encode(joinedTick) : common;
        if (send(socket, message, bytes) && metrics) {
          recipients++;
          metrics.counts.snapshotMessages++;
          metrics.counts.snapshotBytes += bytes!;
          metrics.counts.eventsDelivered += eventCount;
        }
      }
      if (metrics) {
        metrics.observe('recipientsPerSnapshot', recipients);
        metrics.observe('broadcastFanoutMs', performance.now() - fanoutStart);
        metrics.observe('snapshotPipelineMs', performance.now() - started);
      }
    }
    if (metrics) {
      if (steps) recordFullTick();
      const cost = performance.now() - now;
      metrics.observe('schedulerCallbackMs', cost);
      if (cost > stepMs) metrics.counts.callbackOverruns++;
    }
  }, Math.max(1, Math.floor(stepMs / 2)));

  const heartbeat = setInterval(() => {
    for (const [socket, session] of sessions) {
      if (!session.alive) {
        if (metrics) metrics.counts.heartbeatTerminations++;
        socket.terminate();
      }
      else if (socket.readyState === WebSocket.OPEN) {
        session.alive = false;
        socket.ping();
      }
    }
  }, 15000);

  let closing: Promise<void> | undefined;
  return {
    port: (server.address() as { port: number }).port,
    readResources() {
      let sendQueueBytes = 0;
      let maxSocketQueueBytes = 0;
      for (const socket of server.clients) {
        sendQueueBytes += socket.bufferedAmount;
        maxSocketQueueBytes = Math.max(maxSocketQueueBytes, socket.bufferedAmount);
      }
      return {
        ...world.getResourceCounts(), activeConnections: server.clients.size, sessionCount: sessions.size,
        tick: world.currentTick, sendQueueBytes, maxSocketQueueBytes,
      };
    },
    close() {
      closing ??= new Promise<void>((resolve, reject) => {
        clearInterval(simulation);
        clearInterval(heartbeat);
        const sockets = [...server.clients];
        const socketsClosed = Promise.all(sockets.map((socket) => new Promise<void>((done) => {
          socket.once('close', () => done());
        })));
        const deadline = setTimeout(() => {
          for (const socket of server.clients) socket.terminate();
        }, 1000);
        server.close((error) => {
          void socketsClosed.then(() => {
            clearTimeout(deadline);
            if (error) reject(error);
            else resolve();
          });
        });
        for (const socket of sockets) socket.close(1001, 'Server shutting down');
      });
      return closing;
    },
  };
}
