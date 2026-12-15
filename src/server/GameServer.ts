import { WORLD_SCOPED_MESSAGES, type TravelFailure, type WorldControl } from '../shared/worldProtocol.ts';
import { parseCultivationClient, type CultivationServerMessage } from '../shared/cultivationProtocol.ts';
import { createCultivationGameplay } from './characters/cultivationGameplay.ts';
import type { CultivationRepository } from './db/cultivation.ts';
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type RequestListener } from 'node:http';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { DEFAULT_SERVER_PORT, MAX_PLAYERS, SIMULATION_HZ, SNAPSHOT_HZ, type CombatMode } from '../shared/config.ts';
import { requestClientAddress } from './auth/proxy.ts';
import {
  MAX_CLIENT_MESSAGE_BYTES, parseClientObject, readObject, PROTOCOL_VERSION, PVP_SUBPROTOCOL,
  type CombatHit, type ParrySuccess, type ProjectileHit, type ServerMessage,
} from '../shared/protocol.ts';
import { COMPACT_SUBPROTOCOL, packSnapshot } from '../shared/snapshotCodec.ts';
import {
  AUTH_COMPACT_PROTOCOL, AUTH_LEGACY_PROTOCOL, AUTH_PATH, MAX_AUTH_MESSAGE_BYTES, parseAuthClient, parseCharacterJoin,
  type AuthServerMessage,
} from '../shared/authProtocol.ts';
import { AUTH_CLASSES_PROTOCOL, AUTH_INVENTORY_PROTOCOL, AUTH_WORLD_PROTOCOL, isInventoryProtocol, parseInventoryAction, type InventoryServerMessage } from '../shared/inventoryProtocol.ts';
import { equipmentBonuses } from '../shared/items.ts';
import { DatabaseError } from './db/database.ts';
import type { InventoryRepository } from './db/inventory.ts';
import { createInventoryGameplay } from './characters/inventoryGameplay.ts';
import { SHOP } from './characters/shop.ts';
import { parseShopClient, type ShopServerMessage } from '../shared/shopProtocol.ts';
import { JADE_FOREST, REGIONS, PORTALS, PORTAL_RADIUS, ARENA, canEnterRuins, type PortalId, type WorldMap } from '../shared/worldMap.ts';
import type { Progress } from '../shared/rpg.ts';
import type { ExperienceReward } from './db/repositories.ts';
import { AUTH_QUEST_PROTOCOL, parseQuestClient, type QuestServerMessage } from '../shared/questProtocol.ts';
import { createQuestGameplay } from './characters/questGameplay.ts';
import type { QuestRepository } from './db/quests.ts';
import { createRewardQueue } from './characters/rewards.ts';
import { GameWorld, type DepartedCooldowns } from './GameWorld.ts';
import { createGameplayAuth, type GameplayAuthOptions } from './auth/gameplay.ts';
import { isLoopback } from './auth/config.ts';
import type { ServerMetrics } from './metrics/ServerMetrics.ts';
import type { LatencyTrace } from './metrics/LatencyTrace.ts';
import type { ReportSecurityEvent, SecurityEventCategory } from './securityEvents.ts';
import { createPositionPersistence, SHUTDOWN_DRAIN_MS, type CharacterLoad, type PersistenceOptions } from './characters/persistence.ts';

interface ClientSession {
  world?: GameWorld;
  playerId?: string;
  mapGeneration?: number;
  joinedTick?: number;
  alive: boolean;
  tokens: number;
  connectedAt: number;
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
  joinTimeoutMs?: number;
  heartbeatIntervalMs?: number;
  compression?: boolean;
  trace?: LatencyTrace;
  httpListener?: RequestListener;
  authenticated?: GameplayAuthOptions;
  persistence?: PersistenceOptions;
  questRepository?: QuestRepository;
  inventoryRepository?: InventoryRepository;
  cultivationRepository?: CultivationRepository;
  grantExperience?: (input: ExperienceReward, signal: AbortSignal) => Promise<Progress | null>;
  persistenceMetrics?: ServerMetrics;
  securityEvent?: ReportSecurityEvent;
}

const MESSAGES_PER_SECOND = 60;
const MESSAGE_BURST = 90;
export const MAX_BACKLOG = 64 * 1024;
export const MAX_TRACKED_SOCKETS = MAX_PLAYERS + 8;
const MAX_FRAME_HEADER_BYTES = 10;

export function exceedsSendBudget(queued: number, payloadBytes: number) {
  // A full snapshot can itself exceed the budget. Allow a single frame on an empty queue.
  return queued > 0 && queued + payloadBytes + MAX_FRAME_HEADER_BYTES > MAX_BACKLOG;
}

export async function startGameServer({
  host = '127.0.0.1',
  port = DEFAULT_SERVER_PORT,
  tickRate = SIMULATION_HZ,
  snapshotRate = SNAPSHOT_HZ,
  combatMode = 'PVE',
  log = console.log,
  metrics,
  joinTimeoutMs = 5000,
  heartbeatIntervalMs = 15000,
  compression = false,
  trace,
  httpListener,
  authenticated,
  persistence,
  persistenceMetrics,
  grantExperience,
  questRepository,
  inventoryRepository,
  cultivationRepository,
  securityEvent,
}: ServerOptions = {}) {
  if (!Number.isSafeInteger(tickRate) || !Number.isSafeInteger(snapshotRate) ||
    snapshotRate < 1 || tickRate < snapshotRate || tickRate > 1000) {
    throw new RangeError('Expected 1 <= snapshotRate <= tickRate <= 1000');
  }
  if (![joinTimeoutMs, heartbeatIntervalMs].every((value) => Number.isInteger(value) && value >= 1 && value <= 2 ** 31 - 1)) {
    throw new RangeError('Expected positive millisecond timer intervals');
  }
  if (authenticated && !isLoopback(host)) throw new Error('Authenticated WebSocket requires a loopback backend');

  let auth: ReturnType<typeof createGameplayAuth> | undefined;
  const world = new GameWorld(combatMode, metrics, trace, authenticated
    ? (attacker, target) => auth?.damaged(attacker, target) : undefined, { sharedProjectiles: () =>
      worlds.reduce((total, item) => total + item.projectileCount, 0) });
  const activeSockets = new Map<string, WebSocket>();
  const forestOwners = new Map<string, CharacterLoad>();
  const playerWorlds = new Map<string, GameWorld>();
  const previousForestPositions = new Map<string, Readonly<{ x: number; y: number }>>();
  const worlds = [world];
  const rewards = authenticated && grantExperience && createRewardQueue(grantExperience, log);
  const departedCooldowns = new Map<string, DepartedCooldowns>();
  function createRegion(map: WorldMap) {
    const region = new GameWorld('PVE', metrics, undefined, (attacker, target) => auth?.damaged(attacker, target), {
      map,
      cooldowns: departedCooldowns,
      sharedPlayers: () => playerWorlds.size,
      sharedProjectiles: () => worlds.reduce((total, item) => total + item.projectileCount, 0),
      onDefeat(playerId, eventId, amount, definition, position) {
        const scope = forestOwners.get(playerId);
        const socket = activeSockets.get(playerId);
        const progress = region.progression(playerId);
        if (!scope || !socket || !auth?.hasActiveController(playerId) || !progress) return;
        if (quests) {
          quests.defeat(playerId, eventId, amount, definition, map.code, position);
          return;
        }
        if (rewards) rewards.enqueue({
          characterId: scope.id, accountId: scope.accountId, mapId: scope.mapId, progress,
          committed: (result, gained) => publishProgress(playerId, result, gained),
        }, { eventId, amount });
      },
      onInsufficientMp(playerId) {
        const socket = activeSockets.get(playerId);
        if (!socket) return;
        queueMicrotask(() => {
          if (activeSockets.get(playerId) === socket && auth?.hasActiveController(playerId)) {
            reply(socket, { version: PROTOCOL_VERSION, type: 'skill_rejected', reason: 'INSUFFICIENT_MP' });
          }
        });
      },
    });
    worlds.push(region);
    return region;
  }
  const forest = rewards ? createRegion(JADE_FOREST) : undefined;
  const city = rewards && inventoryRepository && questRepository ? createRegion(REGIONS.THIEN_CO_CITY) : undefined;
  const ruins = city ? createRegion(REGIONS.HUYEN_CO_RUINS) : undefined;
  function regionOf(id: string) { return playerWorlds.get(id); }

  function publishProgress(id: string, result: Progress, gained?: string) {
    const progress = regionOf(id)?.updateProgress(id, result);
    const socket = activeSockets.get(id);
    if (progress && socket && auth?.hasActiveController(id)) {
      reply(socket, { version: PROTOCOL_VERSION, type: 'character_progress', progress,
        ...(gained && gained !== '0' ? { gained } : {}) });
    }
  }

  function forestOwner(id: string) {
    const scope = forestOwners.get(id);
    const progress = regionOf(id)?.progression(id);
    return scope && progress ? { characterId: scope.id, accountId: scope.accountId, mapId: scope.mapId, progress } : undefined;
  }

  const inventory = inventoryRepository && questRepository && rewards && createInventoryGameplay(inventoryRepository, rewards, {
    owner: forestOwner,
    alive: id => regionOf(id)?.canManageInventory(id) === true,
    starter: id => regionOf(id)?.canInteract(id, 'moc-linh') === true,
    shopRange: id => regionOf(id)?.canInteract(id, SHOP.npc) === true || regionOf(id)?.canInteract(id, 'city-merchant') === true,
    pickup: (id, drop) => regionOf(id)?.canPickup(id, drop) === true,
    prepareUse: (id, resource) => regionOf(id)?.prepareConsumable(id, resource) ?? 'DENIED',
    send(id, message) {
      const socket = activeSockets.get(id);
      if (socket && isInventoryProtocol(socket.protocol) && auth?.hasActiveController(id)) {
        if (message.type === 'inventory_state') {
          const drops = message.inventory.drops.filter(drop => (drop.mapId ?? JADE_FOREST.id) === regionOf(id)?.map?.id);
          reply(socket, { ...message, inventory: { ...message.inventory, drops } });
        } else reply(socket, message);
      }
    },
    equipped(id, view) {
      const progress = regionOf(id)?.updateEquipment(id, equipmentBonuses(view.items));
      const socket = activeSockets.get(id);
      if (progress && socket && auth?.hasActiveController(id)) reply(socket, { version: PROTOCOL_VERSION, type: 'character_progress', progress });
    },
  });

  const quests = questRepository && rewards && createQuestGameplay(questRepository, rewards, {
    owner: forestOwner,
    canInteract: (id, target) => regionOf(id)?.canInteract(id, target) === true,
    send(id, message) {
      const socket = activeSockets.get(id);
      if (socket && (socket.protocol === AUTH_QUEST_PROTOCOL || isInventoryProtocol(socket.protocol)) && auth?.hasActiveController(id)) {
        if (message.type === 'quest_state' && socket.protocol !== AUTH_WORLD_PROTOCOL) {
          reply(socket, { ...message, journal: message.journal.filter(entry => entry.id <= 'Q003') });
        } else reply(socket, message);
      }
    },
    publishProgress,
    publishInventory: inventory ? inventory.publish : undefined,
    log,
  });
  const cultivation = cultivationRepository && inventory && rewards && createCultivationGameplay(cultivationRepository, rewards, {
    owner: forestOwner,
    inRange: id => regionOf(id)?.canInteract(id, 'spirit-altar') === true,
    safe: id => regionOf(id)?.canCultivate(id) === true,
    send(id, frame) {
      const socket = activeSockets.get(id);
      if (socket && isInventoryProtocol(socket.protocol) && auth?.hasActiveController(id)) reply(socket, frame);
    },
    apply(id, position, name, view, notify) {
      const progress = regionOf(id)?.updateCultivation(id, position, name);
      inventory.publish(id, view, notify);
      const socket = activeSockets.get(id);
      if (notify && progress && socket) reply(socket, { version: PROTOCOL_VERSION, type: 'character_progress', progress });
    },
  });

  const saves = authenticated && persistence &&
    createPositionPersistence(persistence, id => previousForestPositions.get(id) ?? regionOf(id)?.position(id),
      persistenceMetrics ?? metrics);
  const sessions = new Map<WebSocket, ClientSession>();
  let shuttingDown = false;
  let pendingHandshakes = 0;
  const closeObserved = new WeakMap<WebSocket, number>();
  const securityConnectionIds = new WeakMap<WebSocket, string>();
  function reportSocket(socket: WebSocket, category: SecurityEventCategory, code: string) {
    if (!authenticated || !securityEvent) return;
    let id = securityConnectionIds.get(socket);
    if (!id) {
      id = randomUUID();
      securityConnectionIds.set(socket, id);
    }
    securityEvent(category, code, id);
  }
  auth = authenticated && createGameplayAuth({
    ...authenticated,
    async selectCharacter(identity, characterId, visit) {
      const character = await authenticated.selectCharacter(identity, characterId, visit);
      if (!inventory || !inventoryRepository || !character.worldVisit) return character;
      const view = await inventoryRepository.load({ characterId: character.id, accountId: character.accountId, mapId: character.mapId },
        AbortSignal.timeout(3000));
      if (!view) throw new DatabaseError('INVENTORY_SCOPE');
      return { ...character, inventory: view };
    },
  }, {
    reply, error: rejectMessage, close: closeSocket, join: joinWorld,
    controllerEnded: (socket, code) => reportSocket(socket, 'controller_revoked', code),
    neutralize: id => {
      activeSockets.delete(id);
      if (inventory) inventory.closeShop(id);
      if (cultivation) cultivation.close(id);
      regionOf(id)?.revokeController(id);
    },
    despawn: id => {
      saves?.remove(id);
      if (quests) quests.remove(id);
      if (inventory) inventory.remove(id);
      if (cultivation) cultivation.close(id);
      forestOwners.delete(id);
      previousForestPositions.delete(id);
      regionOf(id)?.despawn(id);
      playerWorlds.delete(id);
    },
    blocksLoad: (id, accountId) => (saves?.blocksLoad(id, accountId) ?? false) || (rewards ? rewards.blocks(id, accountId) : false),
    hasPersistenceCapacity: () => saves?.hasCapacity() ?? true,
  }, metrics);
  const http = httpListener && createServer({
    maxHeaderSize: 8192, headersTimeout: 10_000, requestTimeout: 10_000, connectionsCheckingInterval: 1000,
  }, (request, response) => {
    if (shuttingDown) {
      response.writeHead(503).end();
      return;
    }
    httpListener(request, response);
  });
  const webSocketOptions = {
    ...(http ? { server: http } : { host, port }),
    maxPayload: authenticated ? MAX_AUTH_MESSAGE_BYTES : MAX_CLIENT_MESSAGE_BYTES,
    perMessageDeflate: compression ? {
      serverNoContextTakeover: true, clientNoContextTakeover: true,
      serverMaxWindowBits: 12, clientMaxWindowBits: 12,
      concurrencyLimit: 8, threshold: 1024, zlibDeflateOptions: { level: 1, memLevel: 4 },
    } : false as const,
    handleProtocols(protocols: Set<string>) {
      if (authenticated) {
        if (ruins && protocols.has(AUTH_WORLD_PROTOCOL)) return AUTH_WORLD_PROTOCOL;
        if (inventory && protocols.has(AUTH_CLASSES_PROTOCOL)) return AUTH_CLASSES_PROTOCOL;
        if (inventory && protocols.has(AUTH_INVENTORY_PROTOCOL)) return AUTH_INVENTORY_PROTOCOL;
        if (questRepository && protocols.has(AUTH_QUEST_PROTOCOL)) return AUTH_QUEST_PROTOCOL;
        if (protocols.has(AUTH_COMPACT_PROTOCOL)) return AUTH_COMPACT_PROTOCOL;
        return protocols.has(AUTH_LEGACY_PROTOCOL) ? AUTH_LEGACY_PROTOCOL : false;
      }
      // Authenticated clients must explicitly negotiate the authenticated endpoint.
      protocols.delete(AUTH_INVENTORY_PROTOCOL);
      protocols.delete(AUTH_CLASSES_PROTOCOL);
      protocols.delete(AUTH_WORLD_PROTOCOL);
      protocols.delete(AUTH_QUEST_PROTOCOL);
      protocols.delete(AUTH_COMPACT_PROTOCOL);
      protocols.delete(AUTH_LEGACY_PROTOCOL);
      if (protocols.has(COMPACT_SUBPROTOCOL)) return COMPACT_SUBPROTOCOL;
      return protocols.values().next().value ?? false;
    },
    closeTimeout: 2000,
    verifyClient({ req }: { req: IncomingMessage }, done: (accept: boolean, status?: number) => void) {
      if (shuttingDown) return done(false, 503);
      if (authenticated) {
        function reject(status: number, code: string) {
          securityEvent?.('admission_rejected', code);
          done(false, status);
        }
        if (!requestClientAddress(req, authenticated.trustedProxy)) return reject(403, 'INVALID_PROXY');
        if (req.headers.origin !== authenticated.origin) return reject(403, 'INVALID_ORIGIN');
        if (req.url !== AUTH_PATH) return reject(404, 'INVALID_PATH');
        const offered = req.headers['sec-websocket-protocol']?.split(',').map(item => item.trim()) ?? [];
        if ((!inventory || !offered.some(isInventoryProtocol)) && (!questRepository || !offered.includes(AUTH_QUEST_PROTOCOL)) && !offered.includes(AUTH_COMPACT_PROTOCOL) && !offered.includes(AUTH_LEGACY_PROTOCOL)) return reject(426, 'INVALID_SUBPROTOCOL');
      }
      if (server.clients.size < MAX_TRACKED_SOCKETS) done(true);
      else {
        if (authenticated) securityEvent?.('admission_rejected', 'UPGRADE_BUSY');
        if (metrics) metrics.counts.upgradeRejections++;
        done(false, 503);
      }
    },
  };
  const server: WebSocketServer = new WebSocketServer(webSocketOptions);
  const listener = http || server;
  await new Promise<void>((resolve, reject) => {
    listener.once('error', reject);
    listener.once('listening', () => {
      listener.off('error', reject);
      resolve();
    });
    if (http) http.listen(port, host);
  });
  if (http) http.on('error', () => log('HTTP listener error'));
  server.on('error', (error) => log(`WebSocket server error: ${error.message}`));
  auth?.start();
  saves?.start();

  function observeClosing(socket: WebSocket) {
    if (metrics && !closeObserved.has(socket)) closeObserved.set(socket, performance.now());
  }

  function release(socket: WebSocket) {
    const session = sessions.get(socket);
    if (!session) return;
    observeClosing(socket);
    const started = metrics ? performance.now() : 0;
    sessions.delete(socket);
    auth?.remove(socket);
    clearTimeout(session.joinTimeout);
    if (!session.playerId) pendingHandshakes--;
    else if (!auth) world.despawn(session.playerId);
    if (metrics) {
      metrics.counts.slotsReleased++;
      const finished = performance.now();
      metrics.observe('sessionCleanupMs', finished - started);
      metrics.observe('slotReleaseMs', finished - closeObserved.get(socket)!);
    }
  }

  function reapClosingSessions() {
    for (const [socket] of sessions) {
      if (socket.readyState === WebSocket.OPEN) continue;
      if (metrics) metrics.counts.reapedClosingSessions++;
      release(socket);
    }
  }

  function closeSocket(socket: WebSocket, code?: number, reason?: string) {
    observeClosing(socket);
    release(socket);
    if (code === undefined) socket.terminate();
    else socket.close(code, reason);
  }

  function send(socket: WebSocket, message: string, bytes = Buffer.byteLength(message, 'utf8'), snapshotTick?: number) {
    if (socket.readyState !== WebSocket.OPEN) return false;
    const queued = socket.bufferedAmount;
    metrics?.sendQueue(queued);
    if (exceedsSendBudget(queued, bytes)) {
      if (metrics) {
        metrics.counts.backlogTerminations++;
        if (queued <= MAX_BACKLOG) metrics.counts.projectedBacklogTerminations++;
        metrics.observe('queueAtTerminationBytes', queued);
      }
      closeSocket(socket);
      return false;
    }
    if (metrics) {
      metrics.counts.outboundMessages++;
      metrics.counts.outboundBytes += bytes;
    }
    if (trace && snapshotTick !== undefined) trace.record('send', snapshotTick, { playerId: sessions.get(socket)?.playerId });
    socket.send(message, (error) => {
      if (!error) return;
      if (metrics) metrics.counts.sendErrors++;
      if (socket.readyState === WebSocket.OPEN) closeSocket(socket);
    });
    metrics?.sendQueue(socket.bufferedAmount);
    return true;
  }

  function reply(socket: WebSocket, message: ServerMessage | AuthServerMessage | QuestServerMessage |
    InventoryServerMessage | ShopServerMessage | CultivationServerMessage | WorldControl) {
    return send(socket, JSON.stringify(message));
  }

  function rejectMessage(socket: WebSocket, code: string) {
    reportSocket(socket, code === 'RATE_LIMITED' || code === 'AUTH_RATE_LIMITED' ? 'rate_limited' :
      code === 'CHARACTER_NOT_FOUND' ? 'character_unavailable' :
        code === 'AUTH_INVALID' ? 'auth_rejected' :
          sessions.get(socket)?.playerId ? 'gameplay_rejected' : 'admission_rejected', code);
    if (metrics) {
      if (code === 'RATE_LIMITED') metrics.counts.rateLimited++;
      else if (code === 'SERVER_FULL' || code === 'JOIN_TIMEOUT' || code === 'PVP_CLIENT_REQUIRED') {
        metrics.counts.connectionsRejected++;
        if (code === 'SERVER_FULL') {
          metrics.counts.serverFullRejections++;
          metrics.observe('pendingAtFull', pendingHandshakes);
        } else if (code === 'JOIN_TIMEOUT') metrics.counts.joinTimeouts++;
        else metrics.counts.incompatibleJoins++;
      } else metrics.counts.validationFailures++;
    }
    reply(socket, { version: PROTOCOL_VERSION, type: 'error', code });
  }

  function joinWorld(socket: WebSocket, playerId: string, character?: CharacterLoad) {
    const session = sessions.get(socket);
    if (shuttingDown || !session || socket.readyState !== WebSocket.OPEN) return;
    const resumed = !!auth && !character;
    const forestAdmission = resumed ? forestOwners.has(playerId) : character?.worldVisit === true;
    const currentWorld = resumed ? regionOf(playerId) : forestAdmission ? forest : world;
    if (currentWorld?.map && currentWorld.map !== JADE_FOREST && socket.protocol !== AUTH_WORLD_PROTOCOL) {
      rejectMessage(socket, 'WORLD_PROTOCOL_REQUIRED');
      closeSocket(socket, 1008, 'World protocol required');
      return;
    }
    const visit = forestAdmission && character?.mapId !== JADE_FOREST.id;
    if (character?.progress?.classCode && character.progress.classCode !== 'SWORD_CULTIVATOR' &&
        socket.protocol !== AUTH_CLASSES_PROTOCOL && socket.protocol !== AUTH_WORLD_PROTOCOL) {
      rejectMessage(socket, 'CLASS_PROTOCOL_REQUIRED');
      closeSocket(socket, 1008, 'Class protocol required');
      return;
    }
    if (!currentWorld) {
      rejectMessage(socket, 'CHARACTER_UNAVAILABLE');
      closeSocket(socket, 1013, 'World unavailable');
      return;
    }
    if (!(resumed ? currentWorld.position(playerId) :
      currentWorld.spawn(playerId, visit ? undefined : character?.position, character?.progress,
        character?.inventory ? equipmentBonuses(character.inventory.items) : undefined, character?.id))) {
      rejectMessage(socket, 'SERVER_FULL');
      closeSocket(socket, 1013, 'World is full');
      return;
    }
    session.playerId = playerId;
    session.world = currentWorld;
    if (auth) playerWorlds.set(playerId, currentWorld);
    if (socket.protocol === AUTH_WORLD_PROTOCOL) session.mapGeneration = 0;
    pendingHandshakes--;
    if (resumed) currentWorld.resetControllerSequence(playerId);
    if (forestAdmission && character) forestOwners.set(playerId, character);
    if (inventory && character?.inventory) inventory.attach(playerId, character.inventory);
    if (character) {
      if (!visit && saves && !saves.attach(playerId, character, currentWorld.spawnSlot(playerId)!, currentWorld.position(playerId)!,
          () => !!auth?.canSave(playerId))) {
        rejectMessage(socket, 'CHARACTER_SAVE_PENDING');
        closeSocket(socket, 1013, 'Previous save pending');
        return;
      }
      if (!visit && !character.position) {
        if (metrics) metrics.counts.positionFallbacks++;
        log(currentWorld.forest ? 'Invalid saved forest position; used map spawn' : 'Invalid saved arena position; used slot spawn');
      }
    }
    if (metrics) metrics.counts.connectionsJoined++;
    session.joinedTick = currentWorld.currentTick;
    metrics?.observe('joinAdmissionMs', performance.now() - session.connectedAt);
    if (!auth) clearTimeout(session.joinTimeout);
    reply(socket, {
      version: PROTOCOL_VERSION, type: 'welcome', playerId, world: { width: currentWorld.bounds.width, height: currentWorld.bounds.height }, tickRate, snapshotRate,
      combatMode: currentWorld.combatMode, ...(currentWorld.map ? { map: currentWorld.map.code } : {}),
      movementAbilities: true, meleeCombat: true, meleeParry: true, projectileCombat: true,
      admission: auth ? (resumed ? 'resumed' : 'fresh') : undefined,
    });
    log(`Player joined: ${playerId}`);
  }

  function travel(socket: WebSocket, session: ClientSession, portalId: PortalId, now: number) {
    const reject = (reason: TravelFailure) => reply(socket, { version: PROTOCOL_VERSION, type: 'travel_rejected', reason });
    const { playerId: id, world: source, mapGeneration } = session;
    const portal = PORTALS[portalId];
    const scope = id && forestOwners.get(id);
    if (!id || !scope || !auth?.hasActiveController(id) || activeSockets.get(id) !== socket ||
        !source?.map || source.map.code !== portal.from || mapGeneration === undefined) return reject('DENIED');
    if (!source.canTravel(id, portal, PORTAL_RADIUS, now)) return reject('POSITION_OR_COMBAT');
    if (rewards && rewards.blocks(scope.id, scope.accountId)) return reject('BUSY');
    if (portal.to === 'HUYEN_CO_RUINS' && !canEnterRuins(source.progression(id), quests?.completed(id, 'Q003') === true)) {
      return reject('LOCKED');
    }
    const destination = worlds.find(candidate => candidate.map?.code === portal.to);
    const previous = source.position(id);
    if (!destination || !source.transfer(id, destination, portal.arrival)) return reject('UNAVAILABLE');

    // Travel is runtime-only. Save the last in-region checkpoint for forest residents.
    if (source === forest && previous) previousForestPositions.set(id, { ...previous });
    if (destination === forest) previousForestPositions.delete(id);
    playerWorlds.set(id, destination);
    if (inventory) inventory.closeShop(id);
    if (cultivation) cultivation.close(id);
    auth.beginTravel(socket, joinTimeoutMs);
    session.world = destination;
    session.joinedTick = destination.currentTick;
    session.mapGeneration = mapGeneration + 1;
    reply(socket, { version: PROTOCOL_VERSION, type: 'map_transition', map: portal.to,
      generation: session.mapGeneration, afterTick: session.joinedTick });
  }

  function handleMessage(socket: WebSocket, session: ClientSession, data: RawData, binary: boolean) {
    if (shuttingDown) return;
    const bytes = (metrics || (auth && binary)) ?
      (Array.isArray(data) ? data.reduce((total, chunk) => total + chunk.byteLength, 0) : data.byteLength) : 0;
    if (metrics) {
      metrics.counts.inboundMessages++;
      metrics.counts.inboundBytes += bytes;
    }
    if (socket.readyState !== WebSocket.OPEN || sessions.get(socket) !== session) return;
    if (auth && !auth.alive(socket)) return;
    const now = performance.now();
    session.tokens = Math.min(MESSAGE_BURST, session.tokens + (now - session.lastRefill) * MESSAGES_PER_SECOND / 1000);
    session.lastRefill = now;
    if (session.tokens < 1) {
      rejectMessage(socket, 'RATE_LIMITED');
      closeSocket(socket, 1008, 'Rate limit exceeded');
      return;
    }
    session.tokens--;
    if (binary) {
      if (auth && bytes > MAX_CLIENT_MESSAGE_BYTES) {
        closeSocket(socket, 1009, 'Gameplay message too large');
        return;
      }
      rejectMessage(socket, 'INVALID_MESSAGE');
      return;
    }
    const text = data.toString();
    const object = readObject(text);
    if (auth) {
      if (socket.protocol === AUTH_WORLD_PROTOCOL && object && typeof object.type === 'string' &&
          (object.type === 'map_travel' || WORLD_SCOPED_MESSAGES.has(object.type))) {
        if (Buffer.byteLength(text) > MAX_CLIENT_MESSAGE_BYTES) {
          closeSocket(socket, 1009, 'Gameplay message too large');
          return;
        }
        if (object.type === 'map_travel') {
          if (object.version === PROTOCOL_VERSION && Object.keys(object).length === 4 &&
              object.generation === session.mapGeneration && typeof object.portal === 'string' && Object.hasOwn(PORTALS, object.portal)) {
            travel(socket, session, object.portal as PortalId, now);
          } else reply(socket, { version: PROTOCOL_VERSION, type: 'travel_rejected', reason: 'DENIED' });
          return;
        }
        if (object.generation !== session.mapGeneration) return;
        delete object.generation;
      }
      const cultivationAction = parseCultivationClient(object);
      if (cultivationAction !== undefined) {
        if (bytes > MAX_CLIENT_MESSAGE_BYTES) { closeSocket(socket, 1009, 'Gameplay message too large'); return; }
        const id = session.playerId;
        const ownsController = () => !!id && activeSockets.get(id) === socket && auth.hasActiveController(id);
        if (!cultivationAction || !cultivation || !isInventoryProtocol(socket.protocol) || !session.world?.forest ||
            !id || !ownsController()) { rejectMessage(socket, 'INVALID_CULTIVATION_ACTION'); return; }
        cultivation.act(id, cultivationAction, ownsController);
        return;
      }
      const shopAction = parseShopClient(object);
      const bagAction = parseInventoryAction(object);
      if (bagAction !== undefined || shopAction !== undefined) {
        if (bytes > MAX_CLIENT_MESSAGE_BYTES) {
          closeSocket(socket, 1009, 'Gameplay message too large');
          return;
        }
        const id = session.playerId;
        if ((!bagAction && !shopAction) || !inventory || !isInventoryProtocol(socket.protocol) || !id || !session.world?.forest ||
            activeSockets.get(id) !== socket || !auth.hasActiveController(id)) {
          rejectMessage(socket, shopAction !== undefined ? 'INVALID_SHOP_ACTION' : 'INVALID_INVENTORY_ACTION');
          return;
        }
        const ownsController = () => activeSockets.get(id) === socket && !!auth.hasActiveController(id);
        if (shopAction) inventory.shop(id, shopAction, ownsController);
        else if (bagAction) inventory.act(id, bagAction, ownsController);
        return;
      }
      const quest = parseQuestClient(object);
      if (quest !== undefined) {
        const id = session.playerId;
        if (!quest || (socket.protocol !== AUTH_WORLD_PROTOCOL && ('quest' in quest && quest.quest > 'Q003')) || !quests || (socket.protocol !== AUTH_QUEST_PROTOCOL && !isInventoryProtocol(socket.protocol)) || !id || !session.world?.forest ||
            activeSockets.get(id) !== socket || !auth.hasActiveController(id)) {
          rejectMessage(socket, 'INVALID_QUEST_ACTION');
          return;
        }
        quests.act(id, quest, () => activeSockets.get(id) === socket && !!auth?.hasActiveController(id));
        return;
      }
      const control = parseAuthClient(object);
      if (control) {
        if (auth.handle(socket, control)) {
          clearTimeout(session.joinTimeout);
          if (session.playerId) {
            const id = session.playerId;
            saves?.activate(id);
            if (session.mapGeneration) reply(socket, { version: PROTOCOL_VERSION, type: 'map_ready', generation: session.mapGeneration });
            if (session.world?.forest) {
              activeSockets.set(id, socket);
              const progress = session.world.progression(id);
              if (progress) reply(socket, { version: PROTOCOL_VERSION, type: 'character_progress', progress });
              if (quests) quests.sync(id);
              if (inventory) inventory.sync(id);
              if (cultivation) cultivation.sync(id);
            }
          }
          metrics?.observe('authSyncMs', performance.now() - session.connectedAt);
        }
        return;
      }
      if (Buffer.byteLength(text) > MAX_CLIENT_MESSAGE_BYTES) {
        closeSocket(socket, 1009, 'Gameplay message too large');
        return;
      }
      if (control === null) {
        rejectMessage(socket, 'INVALID_AUTH_MESSAGE');
        return;
      }
      if (object?.type === 'join' && object.version === PROTOCOL_VERSION) {
        const join = parseCharacterJoin(object);
        if (join) void auth.claim(socket, join.characterId, join.destination === JADE_FOREST.code);
        else rejectMessage(socket, object.characterId === undefined ? 'CHARACTER_REQUIRED' : 'INVALID_CHARACTER_JOIN');
        return;
      }
    }
    const parsed = parseClientObject(object);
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
      if (!auth && combatMode === 'PVP' && socket.protocol !== PVP_SUBPROTOCOL && socket.protocol !== COMPACT_SUBPROTOCOL) {
        rejectMessage(socket, 'PVP_CLIENT_REQUIRED');
        closeSocket(socket, 1008, 'PvP client required');
        return;
      }
      joinWorld(socket, randomUUID());
      return;
    }
    if (!session.playerId) {
      rejectMessage(socket, auth ? 'AUTH_JOIN_REQUIRED' : 'JOIN_REQUIRED');
      return;
    }
    if (auth && !auth.inWorld(socket)) {
      if (metrics && message.type === 'input') metrics.counts.preSyncInputsBlocked++;
      rejectMessage(socket, 'SYNC_REQUIRED');
      return;
    }
    if (message.type === 'input') {
      if (trace) {
        const fields = {
          playerId: session.playerId, seq: message.seq,
          origin: message.action && { ...message.action, seq: message.seq },
        };
        trace.record('received', world.currentTick, fields, now);
        trace.record('validated', world.currentTick, fields);
      }
      session.world?.setInput(session.playerId, message, now);
    }
    else reply(socket, { version: PROTOCOL_VERSION, type: 'pong', nonce: message.nonce, serverTime: Date.now() });
  }

  server.on('connection', (socket, request) => {
    if (metrics) {
      metrics.counts.connectionAttempts++;
      metrics.observe('trackedSockets', server.clients.size);
    }
    socket.on('error', (error) => {
      if (metrics) metrics.counts.socketErrors++;
      if (socket.readyState === WebSocket.OPEN) closeSocket(socket);
      else release(socket);
      log(auth ? 'Authenticated WebSocket transport error' : `Client socket error: ${error.message}`);
    });
    let owner: ClientSession | undefined;
    socket.once('close', (code) => {
      const started = closeObserved.get(socket);
      if (metrics) {
        metrics.counts.connectionsClosed++;
        if (sessions.has(socket) && started === undefined) metrics.counts.transportOnlyReleases++;
        if (started !== undefined) metrics.observe('closeToTransportMs', performance.now() - started);
      }
      release(socket);
      if (owner) log(`Client disconnected: ${owner.playerId ?? 'before join'} (${code})`);
    });
    if (sessions.size >= MAX_PLAYERS) reapClosingSessions();
    if (sessions.size >= MAX_PLAYERS) {
      rejectMessage(socket, 'SERVER_FULL');
      closeSocket(socket, 1013, 'Server is full');
      return;
    }
    const joinTimeout = setTimeout(() => {
      rejectMessage(socket, auth ? 'AUTH_TIMEOUT' : 'JOIN_TIMEOUT');
      closeSocket(socket, auth ? 4401 : 1008, 'Join timeout');
    }, joinTimeoutMs);
    const connectedAt = performance.now();
    const session: ClientSession = {
      alive: true,
      tokens: MESSAGE_BURST,
      connectedAt,
      lastRefill: connectedAt,
      joinTimeout,
    };
    sessions.set(socket, session);
    auth?.add(socket, connectedAt + joinTimeoutMs);
    owner = session;
    pendingHandshakes++;
    metrics?.observe('reservedSessions', sessions.size);
    metrics?.observe('pendingHandshakes', pendingHandshakes);
    log(auth ? 'Authenticated WebSocket connected' : `Client connected: ${request.socket.remoteAddress}`);
    socket.on('message', (data, binary) => handleMessage(socket, session, data, binary));
    socket.on('pong', () => { session.alive = true; });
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
    let snapshotBytes = 0;
    let fanoutMs = 0;
    function recordFullTick() {
      if (!metrics) return;
      const duration = performance.now() - stepStarted;
      metrics.observe('fullTickMs', duration);
      if (duration > stepMs) metrics.counts.tickOverruns++;
    }
    if (metrics) metrics.counts.discardedScheduleMs += elapsed - admitted;
    if (accumulatedMs >= stepMs) {
      reapClosingSessions();
      auth?.expire();
    }
    while (accumulatedMs >= stepMs) {
      if (metrics) {
        if (steps) recordFullTick();
        stepStarted = performance.now();
        metrics.observe('schedulingDelayMs', accumulatedMs - stepMs + (elapsed - admitted) + (stepStarted - now));
      }
      for (const currentWorld of worlds) currentWorld.step(stepMs / 1000, now);
      if (inventory) inventory.closeOutOfRange();
      if (cultivation) cultivation.closeOutOfRange();
      saves?.observe();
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
    if (broadcast) for (const currentWorld of worlds) {
      if (currentWorld.forest && !currentWorld.playerCount) {
        currentWorld.drainCombatEvents();
        continue;
      }
      const started = metrics ? performance.now() : 0;
      const snapshot = currentWorld.snapshot(Date.now());
      if (!currentWorld.forest) trace?.record('snapshot', snapshot.tick);
      if (metrics) {
        metrics.counts.snapshots++;
        metrics.observe('snapshotCreateMs', performance.now() - started);
        const state = currentWorld.getResourceCounts();
        metrics.observe('players', state.players);
        metrics.observe('livingDummies', state.livingDummies);
        metrics.observe('projectiles', state.projectiles);
        metrics.observe('pendingActions', state.pendingActions);
        metrics.observe('bufferedActions', state.bufferedActions);
        metrics.observe('queuedEvents', state.queuedEvents);
      }
      const events = currentWorld.drainCombatEvents();
      const enemyIds = new Set(snapshot.enemies?.map(enemy => enemy.id));
      function encode(eventStart: number, compact: boolean, expanded: boolean) {
        const encodeStart = metrics ? performance.now() : 0;
        const combatEvents: CombatHit[] = [];
        const counterattackEvents: CombatHit[] = [];
        const parryEvents: ParrySuccess[] = [];
        const projectileEvents: ProjectileHit[] = [];
        for (let index = eventStart; index < events.length; index++) {
          const event = events[index];
          if (event.type === 'PARRY_SUCCESS') parryEvents.push(event);
          else if (event.type === 'PROJECTILE_HIT') projectileEvents.push(event);
          else if (event.attackerId === snapshot.dummy?.id || enemyIds.has(event.attackerId)) counterattackEvents.push(event);
          else combatEvents.push(event);
        }
        const canonical = {
          ...snapshot,
          ...(expanded && currentWorld.map ? { map: currentWorld.map.code } : {}),
          combatEvents: combatEvents.length ? combatEvents : undefined,
          counterattackEvents: counterattackEvents.length ? counterattackEvents : undefined,
          parryEvents: parryEvents.length ? parryEvents : undefined,
          projectileEvents: projectileEvents.length ? projectileEvents : undefined,
        };
        const wire = compact ? packSnapshot(canonical) : canonical;
        const serializeStart = metrics ? performance.now() : 0;
        const message = JSON.stringify(wire);
        const bytes = Buffer.byteLength(message, 'utf8');
        if (metrics) {
          const finished = performance.now();
          metrics.observe('snapshotEncodeMs', serializeStart - encodeStart);
          metrics.observe('snapshotStringifyMs', finished - serializeStart);
          metrics.observe('serializationMs', finished - encodeStart);
          metrics.observe('encodedSnapshotBytes', bytes);
          snapshotBytes = Math.max(snapshotBytes, bytes);
        }
        return { message, bytes, eventCount: events.length - eventStart };
      }
      // Cache only within this broadcast, keyed by the exact event suffix and wire format.
      const legacyFrames = new Map<number, ReturnType<typeof encode>>();
      const compactFrames = new Map<number, ReturnType<typeof encode>>();
      const worldFrames = new Map<number, ReturnType<typeof encode>>();
      const fanoutStart = metrics ? performance.now() : 0;
      let encodingTime = 0;
      let recipients = 0;
      for (const [socket, session] of sessions) {
        const joinedTick = session.joinedTick;
        if (joinedTick === undefined || session.world !== currentWorld) continue;
        let eventStart = 0;
        while (eventStart < events.length && events[eventStart].tick <= joinedTick) eventStart++;
        if (auth && !auth.alive(socket)) continue;
        const compact = socket.protocol === COMPACT_SUBPROTOCOL || socket.protocol === AUTH_COMPACT_PROTOCOL || socket.protocol === AUTH_QUEST_PROTOCOL || isInventoryProtocol(socket.protocol);
        const expanded = socket.protocol === AUTH_WORLD_PROTOCOL;
        const frames = expanded ? worldFrames : compact ? compactFrames : legacyFrames;
        let frame = frames.get(eventStart);
        if (!frame) {
          const startEncode = metrics ? performance.now() : 0;
          frame = encode(eventStart, compact, expanded);
          frames.set(eventStart, frame);
          if (metrics) encodingTime += performance.now() - startEncode;
        }
        const { message, bytes, eventCount } = frame;
        if (send(socket, message, bytes, snapshot.tick)) {
          auth?.sentSnapshot(socket, snapshot.tick);
          if (metrics) {
            recipients++;
            metrics.counts.snapshotMessages++;
            metrics.counts.snapshotBytes += bytes;
            metrics.counts.eventsDelivered += eventCount;
          }
        }
      }
      if (metrics) {
        metrics.observe('recipientsPerSnapshot', recipients);
        fanoutMs += performance.now() - fanoutStart - encodingTime;
        metrics.observe('broadcastFanoutMs', fanoutMs);
        metrics.observe('snapshotPipelineMs', performance.now() - started);
      }
    }
    if (metrics) {
      if (steps) recordFullTick();
      const cost = performance.now() - now;
      metrics.observe('schedulerCallbackMs', cost);
      if (cost > stepMs) metrics.counts.callbackOverruns++;
      if (cost > stepMs || elapsed > stepMs * 5) {
        const state = readResources();
        metrics.recordAbnormal({
          tick: world.currentTick, callbackMs: cost, callbackGapMs: elapsed, steps, snapshotBytes, fanoutMs,
          activeSessions: sessions.size - pendingHandshakes, pendingHandshakes,
          maxSocketQueueBytes: state.maxSocketQueueBytes, totalQueueBytes: state.sendQueueBytes,
          joins: metrics.counts.connectionsJoined, rejected: metrics.counts.connectionsRejected,
          closes: metrics.counts.connectionsClosed, heapUsedBytes: process.memoryUsage().heapUsed,
        });
      }
    }
  }, Math.max(1, Math.floor(stepMs / 2)));

  const heartbeat = setInterval(() => {
    for (const [socket, session] of sessions) {
      if (!session.alive) {
        if (metrics) metrics.counts.heartbeatTerminations++;
        closeSocket(socket);
      }
      else if (socket.readyState === WebSocket.OPEN) {
        session.alive = false;
        socket.ping();
      }
    }
  }, heartbeatIntervalMs);

  function readResources() {
    let sendQueueBytes = 0;
    let maxSocketQueueBytes = 0;
    for (const socket of server.clients) {
      sendQueueBytes += socket.bufferedAmount;
      maxSocketQueueBytes = Math.max(maxSocketQueueBytes, socket.bufferedAmount);
    }
    const state = world.getResourceCounts();
    const forestState = forest?.getResourceCounts();
    const regions = Object.fromEntries(worlds.map(region => [region.map?.code ?? ARENA.code, region.getResourceCounts()]));
    for (const region of worlds.slice(1)) {
      const counts = region.getResourceCounts();
      for (const key of Object.keys(counts) as (keyof typeof counts)[]) state[key] += counts[key];
    }
    return {
      ...state, regions, forestPlayers: forestState?.players ?? 0, pendingRewards: rewards ? rewards.size : 0,
      activeConnections: server.clients.size, sessionCount: sessions.size,
      pendingHandshakes, closingSockets: server.clients.size - sessions.size,
      tick: world.currentTick, sendQueueBytes, maxSocketQueueBytes,
      ...auth?.resources(),
      ...saves?.resources(),
    };
  }

  let closing: Promise<void> | undefined;
  return {
    port: (server.address() as { port: number }).port,
    readResources,
    readEconomy: () => inventory ? inventory.readEconomy() : undefined,
    revokeAuthSession: (sessionId: string) => auth?.revoke(sessionId),
    readShutdownPersistence: () => saves ? saves.getShutdownSummary() : undefined,
    close(deadline = performance.now() + SHUTDOWN_DRAIN_MS) {
      if (closing) return closing;
      shuttingDown = true;
      clearInterval(simulation);
      clearInterval(heartbeat);
      saves?.prepareShutdown(deadline);
      auth?.stop();
      for (const currentWorld of worlds) currentWorld.drainCombatEvents();
      closing = Promise.allSettled([saves?.close(), rewards ? rewards.close(deadline) : undefined, new Promise<void>((resolve, reject) => {
        const sockets = [...server.clients];
        const socketsClosed = Promise.all(sockets.map((socket) => new Promise<void>((done) => {
          socket.once('close', () => done());
        })));
        const transportTimer = setTimeout(() => {
          for (const socket of server.clients) socket.terminate();
        }, Math.min(1000, Math.max(0, deadline - performance.now())));
        server.close((error) => {
          void socketsClosed.then(() => {
            clearTimeout(transportTimer);
            if (error) reject(error);
            else resolve();
          });
        });
        for (const socket of sockets) closeSocket(socket, 1001, 'Server shutting down');
      }), http ? new Promise<void>((resolve, reject) => {
        http.close(error => error ? reject(error) : resolve());
        http.closeAllConnections();
      }) : undefined]).then(results => {
        const failed = results.find(result => result.status === 'rejected');
        if (failed) throw failed.reason;
      });
      return closing;
    },
  };
}
