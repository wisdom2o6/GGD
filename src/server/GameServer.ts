import { randomUUID } from 'node:crypto';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { DEFAULT_SERVER_PORT, MAX_PLAYERS, SIMULATION_HZ, SNAPSHOT_HZ, WORLD_SIZE, type CombatMode } from '../shared/config.ts';
import { MAX_CLIENT_MESSAGE_BYTES, parseClientMessage, PROTOCOL_VERSION, PVP_SUBPROTOCOL, type ServerMessage } from '../shared/protocol.ts';
import { GameWorld } from './GameWorld.ts';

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
}: ServerOptions = {}) {
  if (!Number.isSafeInteger(tickRate) || !Number.isSafeInteger(snapshotRate) ||
    snapshotRate < 1 || tickRate < snapshotRate || tickRate > 1000) {
    throw new RangeError('Expected 1 <= snapshotRate <= tickRate <= 1000');
  }

  const world = new GameWorld(combatMode);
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

  function send(socket: WebSocket, message: string) {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > MAX_BACKLOG) {
      socket.terminate();
      return;
    }
    socket.send(message);
  }

  function reply(socket: WebSocket, message: ServerMessage) {
    send(socket, JSON.stringify(message));
  }

  function rejectMessage(socket: WebSocket, code: string) {
    reply(socket, { version: PROTOCOL_VERSION, type: 'error', code });
  }

  function handleMessage(socket: WebSocket, session: ClientSession, data: RawData, binary: boolean) {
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
    socket.on('error', (error) => log(`Client socket error: ${error.message}`));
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
    accumulatedMs += Math.min(now - previous, stepMs * 5);
    previous = now;
    let broadcast = false;
    while (accumulatedMs >= stepMs) {
      world.step(stepMs / 1000, now);
      accumulatedMs -= stepMs;
      snapshotPhase += snapshotRate;
      if (snapshotPhase >= tickRate) {
        snapshotPhase -= tickRate;
        broadcast = true;
      }
    }
    if (broadcast) {
      const snapshot = world.snapshot(Date.now());
      const events = world.drainCombatEvents();
      function encode(joinedTick: number) {
        const visible = events.filter((event) => event.tick > joinedTick);
        const combatEvents = visible.filter((event) => event.type === 'MELEE_HIT' && event.attackerId !== snapshot.dummy?.id);
        const counterattackEvents = visible.filter((event) => event.type === 'MELEE_HIT' && event.attackerId === snapshot.dummy?.id);
        const parryEvents = visible.filter((event) => event.type === 'PARRY_SUCCESS');
        const projectileEvents = visible.filter((event) => event.type === 'PROJECTILE_HIT');
        return JSON.stringify({
          ...snapshot,
          combatEvents: combatEvents.length ? combatEvents : undefined,
          counterattackEvents: counterattackEvents.length ? counterattackEvents : undefined,
          parryEvents: parryEvents.length ? parryEvents : undefined,
          projectileEvents: projectileEvents.length ? projectileEvents : undefined,
        });
      }
      const payload = encode(-1);
      for (const [socket, session] of sessions) {
        if (session.joinedTick === undefined) continue;
        const joinedTick = session.joinedTick;
        if (events.length && events[0].tick <= joinedTick) {
          send(socket, encode(joinedTick));
        } else {
          send(socket, payload);
        }
      }
    }
  }, Math.max(1, Math.floor(stepMs / 2)));

  const heartbeat = setInterval(() => {
    for (const [socket, session] of sessions) {
      if (!session.alive) socket.terminate();
      else if (socket.readyState === WebSocket.OPEN) {
        session.alive = false;
        socket.ping();
      }
    }
  }, 15000);

  let closing: Promise<void> | undefined;
  return {
    port: (server.address() as { port: number }).port,
    close() {
      closing ??= new Promise<void>((resolve, reject) => {
        clearInterval(simulation);
        clearInterval(heartbeat);
        const deadline = setTimeout(() => {
          for (const socket of server.clients) socket.terminate();
        }, 1000);
        server.close((error) => {
          clearTimeout(deadline);
          if (error) reject(error);
          else resolve();
        });
        for (const socket of server.clients) socket.close(1001, 'Server shutting down');
      });
      return closing;
    },
  };
}
