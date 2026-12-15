import { WORLD_SCOPED_MESSAGES, type TravelFailure } from '../../shared/worldProtocol.ts';
import type { ArenaBounds, OnlineAction } from '../../shared/Player.ts';
import { ACTION_BUFFER_SECONDS, INPUT_HZ, INPUT_TIMEOUT_MS, MAX_PENDING_ACTIONS, WORLD_SIZE, type CombatMode } from '../../shared/config.ts';
import { clamp, normalizeAngle, type Vec2 } from '../../shared/math.ts';
import {
  PROTOCOL_VERSION,
  PVP_SUBPROTOCOL,
  readObject,
  type ClientMessage,
  type ActionRequest,
  type CombatEvent,
  type DummySnapshot,
  type EnemySnapshot,
  type PlayerSnapshot,
  type ProjectileSnapshot,
  type SnapshotMessage,
} from '../../shared/protocol.ts';
import { COMPACT_SUBPROTOCOL, decodeServerObject } from '../../shared/snapshotCodec.ts';
import {
  AUTH_COMPACT_PROTOCOL, AUTH_LEGACY_PROTOCOL, AUTH_TERMINAL_CLOSE, parseAuthServer, type AuthClientMessage, type CharacterJoin,
} from '../../shared/authProtocol.ts';
import { AuthTemporarilyUnavailable, type AuthClient } from './AuthClient.ts';
import type { CharacterClient } from './CharacterClient.ts';
import type { CharacterProgress } from '../../shared/rpg.ts';
import { REGIONS, isRegionCode, type PortalId, type RegionCode } from '../../shared/worldMap.ts';
import { AUTH_CLASSES_PROTOCOL, AUTH_INVENTORY_PROTOCOL, AUTH_WORLD_PROTOCOL, isInventoryProtocol, parseInventoryState, type InventoryAction, type InventoryOperation, type InventoryServerMessage } from '../../shared/inventoryProtocol.ts';
import { parseShopServer, type ShopAction, type ShopClientMessage, type ShopServerMessage } from '../../shared/shopProtocol.ts';
import { parseCultivationServer, type CultivationAction, type CultivationClientMessage,
  type CultivationServerMessage } from '../../shared/cultivationProtocol.ts';
import { AUTH_QUEST_PROTOCOL, parseQuestServer, type QuestClientMessage, type QuestOperation, type QuestServerMessage } from '../../shared/questProtocol.ts';
import { CombatFeedback } from './CombatFeedback.ts';
import type { ConnectionEvent } from './connectionEvents.ts';

export interface RenderFrame {
  players: PlayerSnapshot[];
  projectiles: ProjectileSnapshot[];
  dummy?: DummySnapshot;
  enemies?: EnemySnapshot[];
  classCombat?: SnapshotMessage['classCombat'];
  ownClassCombat?: NonNullable<SnapshotMessage['classCombat']>['players'][number];
  events: CombatEvent[];
}


interface ReceivedSnapshot {
  message: SnapshotMessage;
  receivedAt: number;
  players: Map<string, PlayerSnapshot>;
  projectiles: Map<number, ProjectileSnapshot>;
}

const RECONNECT_MS = 1500;
const MAX_RECONNECT_MS = 30_000;
const HANDSHAKE_TIMEOUT_MS = 7000;
const MAX_BACKLOG = 4 * 1024;
const URGENT_INTERVAL_MS = 2000 / INPUT_HZ;

export class NetworkClient {
  playerId?: string;
  forest = false;
  region?: RegionCode;
  worldExpansion = false;
  travelingTo?: RegionCode;
  travelFailure?: TravelFailure;
  private mapGeneration = 0;
  private afterTick = -1;
  private travelAckSent = false;
  questEnabled = false;
  inventoryEnabled = false;
  onInventory?: (message: InventoryServerMessage) => void;
  onShop?: (message: ShopServerMessage) => void;
  onCultivation?: (message: CultivationServerMessage) => void;
  onProgress?: () => void;
  onQuest?: (message: QuestServerMessage) => void;
  progress?: CharacterProgress;
  notice?: { text: string; expiresAt: number };
  private readonly destination?: CharacterJoin['destination'];
  admission?: 'fresh' | 'resumed';
  world: ArenaBounds = WORLD_SIZE;
  private socket?: WebSocket;
  private reconnectTimer?: number;
  private handshakeTimer?: number;
  private renewTimer?: number;
  private renewDeadline = 0;
  private pendingRenewal?: { token: string; retries: number };
  private waitingForToken = false;
  private synchronized = false;
  private retryAttempt = 0;
  private stopped = false;
  private sequence = 0;
  private questSequence = 0;
  private actionId = 0;
  private lastUrgentInputAt = -Infinity;
  private movementAbilities = false;
  private meleeCombat = false;
  private meleeParry = false;
  private projectileCombat = false;
  private combatMode: CombatMode = 'PVE';
  private actions: { request: ActionRequest; pressedAt: number; aim?: Vec2 }[] = [];
  private feedback = new CombatFeedback();
  private snapshots: ReceivedSnapshot[] = [];
  private interpolationDelay = 100;
  private url: string;
  private report: (status: string) => void;
  private auth?: AuthClient;
  private characters?: CharacterClient;
  private selectionGeneration = 0;
  private unsubscribeSelection?: () => void;
  private observe?: (event: ConnectionEvent) => void;

  constructor(url: string, report: (status: string) => void, auth?: AuthClient, characters?: CharacterClient,
    observe?: (event: ConnectionEvent) => void, destination?: CharacterJoin['destination']) {
    this.destination = destination;
    this.url = url;
    this.report = report;
    this.auth = auth;
    this.characters = characters;
    this.observe = observe;
    this.unsubscribeSelection = characters?.onSelectionChange(() => {
      this.selectionGeneration++;
      this.disconnect();
      this.retryAttempt = 0;
      this.connect();
    });
    this.connect();
  }

  private connect() {
    if (this.stopped || this.socket || this.waitingForToken || this.reconnectTimer !== undefined) return;
    if (!this.auth) {
      this.open();
      return;
    }
    const characterId = this.characters?.selectedId;
    if (!characterId) {
      this.report('Cần chọn nhân vật để vào đấu trường.');
      return;
    }
    const generation = this.selectionGeneration;
    this.waitingForToken = true;
    void this.auth.getToken().then(token => {
      if (!this.stopped && generation === this.selectionGeneration) this.open(token, characterId);
    }, error => {
      if (this.stopped || generation !== this.selectionGeneration) return;
      if (error instanceof AuthTemporarilyUnavailable) this.scheduleReconnect(1013, 'AUTH_UNAVAILABLE', error.retryAt);
      else {
        this.report('Cần đăng nhập để vào đấu trường.');
        this.observe?.({ phase: 'unauthorized', reason: 'AUTH_INVALID' });
      }
    }).finally(() => {
      this.waitingForToken = false;
      if (generation !== this.selectionGeneration) this.connect();
    });
  }

  private scheduleReconnect(code: number, detail: string, retryAt?: number) {
    if (this.auth && this.retryAttempt >= 6) {
      this.report('Đã hết lượt thử kết nối. Kiểm tra dịch vụ rồi tải lại trang.');
      this.observe?.({ phase: 'failed', reason: detail, exhausted: true });
      return;
    }
    const nominal = Math.min(MAX_RECONNECT_MS, RECONNECT_MS * 2 ** Math.min(this.retryAttempt++, 5));
    const base = code === 1013 || detail === 'SERVER_FULL' ? Math.max(3000, nominal) : nominal;
    this.report(detail ? `Mất kết nối (${detail}) · Đang thử lại…` : 'Mất kết nối · Đang thử lại…');
    const delayMs = Math.min(2_147_483_647, Math.max(base * (0.8 + 0.2 * Math.random()), (retryAt ?? 0) - Date.now()));
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = undefined;
      this.connect();
    }, delayMs);
    this.observe?.({ phase: 'retrying', reason: detail, delayMs });
  }

  private scheduleRenewal(socket: WebSocket, expiresInMs: number) {
    if (!this.auth) return;
    const auth = this.auth;
    window.clearTimeout(this.renewTimer);
    this.pendingRenewal = undefined;
    this.renewDeadline = performance.now() + expiresInMs;
    const lead = Math.min(60_000, Math.max(1000, expiresInMs / 5));
    this.renewTimer = window.setTimeout(() => {
      if (this.socket !== socket) return;
      this.observe?.({ phase: 'renewing' });
      void auth.refresh().then(accessToken => {
        if (this.socket !== socket) return;
        this.pendingRenewal = { token: accessToken, retries: 0 };
        this.sendRenewal(socket);
      }, error => {
        if (this.socket === socket) {
          // Browser clients may send custom codes 3000–4999, unlike server sockets.
          socket.close(error instanceof AuthTemporarilyUnavailable ? 4002 : 4001, 'Renewal unavailable');
        }
      });
    }, Math.max(100, expiresInMs - lead * (1 + 0.2 * Math.random())));
  }

  private sendRenewal(socket: WebSocket) {
    const pending = this.pendingRenewal;
    if (this.socket !== socket || !pending) return;
    if (!this.send({ version: PROTOCOL_VERSION, type: 'auth_renew', accessToken: pending.token })) {
      socket.close(4002, 'Renewal transport unavailable');
    }
  }

  private retryRenewal(socket: WebSocket) {
    const pending = this.pendingRenewal;
    if (!pending) return;
    const delay = 1050 + Math.random() * 1000;
    if (pending.retries >= 3 || performance.now() + delay + 250 >= this.renewDeadline) {
      this.pendingRenewal = undefined;
      return; // The server still enforces the preceding authorization deadline.
    }
    pending.retries++;
    window.clearTimeout(this.renewTimer);
    this.renewTimer = window.setTimeout(() => this.sendRenewal(socket), delay);
  }

  private open(accessToken?: string, characterId?: string) {
    this.observe?.({ phase: 'connecting' });
    if (this.stopped) return;
    this.report('Đang kết nối…');
    let socket: WebSocket;
    try {
      socket = new WebSocket(this.url, this.auth ? [...(this.destination ? [AUTH_WORLD_PROTOCOL, AUTH_CLASSES_PROTOCOL, AUTH_INVENTORY_PROTOCOL, AUTH_QUEST_PROTOCOL] : []), AUTH_COMPACT_PROTOCOL, AUTH_LEGACY_PROTOCOL] : [PVP_SUBPROTOCOL, COMPACT_SUBPROTOCOL]);
    } catch {
      this.report('URL WebSocket không hợp lệ.');
      this.observe?.({ phase: 'failed', reason: 'invalid-url' });
      return;
    }
    this.socket = socket;
    let detail = '';
    this.handshakeTimer = window.setTimeout(() => {
      if (this.socket !== socket) return;
      detail ||= this.playerId ? 'sync-timeout' : 'connect-timeout';
      socket.close();
    }, HANDSHAKE_TIMEOUT_MS);
    let incompatible = false;
    let accepted = false;

    socket.addEventListener('open', () => {
      if (this.socket !== socket) return;
      if (!this.auth) this.send({ version: PROTOCOL_VERSION, type: 'join' });
      else if (accessToken && (isInventoryProtocol(socket.protocol) || socket.protocol === AUTH_QUEST_PROTOCOL || socket.protocol === AUTH_COMPACT_PROTOCOL || socket.protocol === AUTH_LEGACY_PROTOCOL)) {
        this.observe?.({ phase: 'authenticating' });
        if (this.socket === socket) this.send({ version: PROTOCOL_VERSION, type: 'auth', accessToken });
      } else {
        incompatible = true;
        socket.close(4000, 'Authenticated protocol required');
      }
      accessToken = undefined;
    });
    socket.addEventListener('message', (event) => {
      if (this.socket !== socket || socket.readyState !== WebSocket.OPEN) return;
      const object = typeof event.data === 'string' ? readObject(event.data) : undefined;
      if (socket.protocol === AUTH_WORLD_PROTOCOL && object?.version === PROTOCOL_VERSION) {
        if (object.type === 'map_transition' && isRegionCode(object.map) && object.generation === this.mapGeneration + 1 &&
            typeof object.afterTick === 'number' && Number.isSafeInteger(object.afterTick) && object.afterTick >= 0) {
          this.travelingTo = object.map;
          this.travelFailure = undefined;
          this.mapGeneration = object.generation;
          this.afterTick = object.afterTick;
          this.travelAckSent = false;
          this.synchronized = false;
          this.snapshots = [];
          this.actions = [];
          this.notice = undefined;
          this.feedback.reset();
          return;
        }
        if (object.type === 'map_ready' && this.travelingTo && this.travelAckSent && object.generation === this.mapGeneration) {
          this.region = this.travelingTo;
          this.world = REGIONS[this.region];
          this.travelingTo = undefined;
          this.synchronized = true;
          return;
        }
        if (object.type === 'travel_rejected') {
          this.travelFailure = object.reason as TravelFailure;
          return;
        }
      }
      if (this.synchronized && this.inventoryEnabled) {
        const inventory = parseInventoryState(object);
        if (inventory) { this.onInventory?.(inventory); return; }
        const shop = parseShopServer(object);
        if (shop) { this.onShop?.(shop); return; }
        const cultivation = parseCultivationServer(object);
        if (cultivation) { this.onCultivation?.(cultivation); return; }
      }
      if (this.synchronized && this.questEnabled) {
        const quest = parseQuestServer(object);
        if (quest) { this.onQuest?.(quest); return; }
      }
      const control = this.auth ? parseAuthServer(object) : undefined;
      if (control) {
        if (control.type === 'auth_result' && !accepted && characterId) {
          accepted = true;
          this.scheduleRenewal(socket, control.expiresInMs);
          this.observe?.({ phase: 'joining' });
          if (this.socket === socket) this.send({ version: PROTOCOL_VERSION, type: 'join', characterId, destination: this.destination });
        } else if (control.type === 'initial_sync' && accepted && this.playerId && !this.synchronized &&
                   this.snapshots.at(-1)?.message.tick === control.tick && this.snapshots.at(-1)?.players.has(this.playerId)) {
          const acknowledged = this.send({ version: PROTOCOL_VERSION, type: 'sync_ack', tick: control.tick, syncId: control.syncId });
          if (this.travelingTo) {
            this.travelAckSent = acknowledged;
            if (!acknowledged) socket.close(4002, 'Synchronization unavailable');
            return;
          }
          this.synchronized = acknowledged;
          if (this.synchronized) {
            window.clearTimeout(this.handshakeTimer);
            this.handshakeTimer = undefined;
            this.retryAttempt = 0;
            this.observe?.({ phase: 'ready', admission: this.admission });
          } else socket.close(4002, 'Synchronization unavailable');
        } else if (control.type === 'character_progress' && this.synchronized && this.forest) {
          this.progress = control.progress;
          this.onProgress?.();
          if (control.gained) this.notice = { text: '+' + control.gained + ' EXP', expiresAt: performance.now() + 3000 };
        } else if (control.type === 'skill_rejected' && this.synchronized && this.forest) {
          this.notice = { text: 'Không đủ linh lực', expiresAt: performance.now() + 1500 };
        } else if (control.type === 'auth_renew_result' && (this.synchronized || this.travelingTo)) {
          this.scheduleRenewal(socket, control.expiresInMs);
          this.observe?.({ phase: 'renewed' });
        } else if (control.type === 'auth_expired' || control.type === 'auth_revoked') {
          detail = control.type === 'auth_expired' ? 'AUTH_EXPIRED' : 'AUTH_REVOKED';
          socket.close(4001, 'Login required');
        } else {
          incompatible = true;
          socket.close(4000, 'Unexpected authorization message');
        }
        return;
      }
      const message = decodeServerObject(object, socket.protocol === COMPACT_SUBPROTOCOL || socket.protocol === AUTH_COMPACT_PROTOCOL || socket.protocol === AUTH_QUEST_PROTOCOL || isInventoryProtocol(socket.protocol));
      if (!message) {
        detail = 'Giao thức máy chủ không hợp lệ.';
        incompatible = true;
        socket.close(4000, 'Invalid server message');
        return;
      }
      if (message.type === 'welcome') {
        if (this.auth && (!accepted || this.playerId)) {
          incompatible = true;
          socket.close(4000, 'Unexpected welcome');
          return;
        }
        if (!this.auth) {
          window.clearTimeout(this.handshakeTimer);
          this.handshakeTimer = undefined;
        }
        this.playerId = message.playerId;
        this.admission = message.admission;
        this.world = message.world;
        this.region = message.map;
        this.forest = !!this.region;
        this.worldExpansion = socket.protocol === AUTH_WORLD_PROTOCOL && this.forest;
        this.inventoryEnabled = this.forest && isInventoryProtocol(socket.protocol);
        this.questEnabled = this.forest && (socket.protocol === AUTH_QUEST_PROTOCOL || this.inventoryEnabled);
        if (this.destination && !this.forest) {
          incompatible = true;
          socket.close(4000, 'World destination mismatch');
          return;
        }
        this.movementAbilities = message.movementAbilities === true;
        this.meleeCombat = message.meleeCombat === true;
        this.meleeParry = message.meleeParry === true;
        this.projectileCombat = message.projectileCombat === true;
        this.combatMode = message.combatMode ?? 'PVE';
        this.interpolationDelay = 2000 / message.snapshotRate;
        this.observe?.({ phase: 'synchronizing' });
        this.report(`Đã kết nối · ${this.combatMode === 'PVP' ? 'PvP bật' : 'PvE'} · Đang chờ đấu trường…`);
      } else if (message.type === 'snapshot' && this.playerId) {
        if (this.worldExpansion && (message.map !== (this.travelingTo ?? this.region) || message.tick <= this.afterTick)) return;
        if ((message.combatMode ?? 'PVE') !== this.combatMode) {
          detail = 'Chế độ đấu trường không đúng.';
          incompatible = true;
          socket.close(4000, 'Combat mode mismatch');
          return;
        }
        const latest = this.snapshots.at(-1);
        if (latest && message.tick <= latest.message.tick) return;
        if (!this.auth) this.retryAttempt = 0;
        const events = [
          ...(message.combatEvents ?? []), ...(message.counterattackEvents ?? []),
          ...(message.parryEvents ?? []), ...(message.projectileEvents ?? []),
        ];
        if (events.length) this.feedback.receive(events.sort((a, b) => a.id - b.id), message.tick);
        this.snapshots.push({
          message,
          receivedAt: performance.now(),
          players: new Map(message.players.map((player) => [player.id, player])),
          projectiles: new Map(message.projectiles?.map((shot) => [shot.id, shot])),
        });
        if (this.snapshots.length > 8) this.snapshots.shift();
        this.report(`Đã kết nối · ${this.combatMode === 'PVP' ? 'PvP bật' : 'PvE'} · ${message.players.length} người chơi`);
      } else if (message.type === 'error') {
        detail = message.code;
        if (message.code === 'AUTH_BUSY' || message.code === 'AUTH_UNAVAILABLE' || message.code === 'AUTH_RATE_LIMITED') {
          this.retryRenewal(socket);
        } else if (message.code === 'AUTH_STALE') this.pendingRenewal = undefined;
        this.report(`Máy chủ báo lỗi (${message.code}).`);
        if (message.code === 'CHARACTER_NOT_FOUND' || (message.code === 'CHARACTER_UNAVAILABLE' && !this.playerId)) {
          this.observe?.({ phase: 'failed', reason: message.code });
          this.characters?.select(undefined);
          this.report(`Cần chọn lại nhân vật (${message.code}).`);
        }
        if (message.code === 'INVALID_SYNC' || message.code === 'SYNC_REQUIRED') {
          incompatible = true;
          socket.close(4000, 'Synchronization rejected');
        }
        if (message.code === 'UNSUPPORTED_VERSION' || message.code === 'PVP_CLIENT_REQUIRED') {
          incompatible = true;
          socket.close(4000, 'Incompatible server');
        }
      }
    });
    socket.addEventListener('close', ({ code }) => {
      if (this.socket !== socket) return;
      window.clearTimeout(this.handshakeTimer);
      window.clearTimeout(this.renewTimer);
      this.handshakeTimer = undefined;
      this.socket = undefined;
      this.resetSession();
      if (this.auth && detail === 'AUTH_TIMEOUT') {
        this.report('Kết nối vào thế giới quá thời gian chờ.');
        this.observe?.({ phase: 'failed', reason: detail });
        return;
      }
      if (this.auth && (code === AUTH_TERMINAL_CLOSE || code === 4001)) {
        this.observe?.({ phase: 'unauthorized', reason: detail || 'AUTH_INVALID' });
        this.auth.clearAccess();
        this.report('Phiên đã kết thúc. Cần đăng nhập lại.');
        return;
      }
      if (incompatible || code === 1002 || code === 1003 || code === 1007 || code === 1009) {
        this.report(detail ? `Kết nối không tương thích (${detail}).` : 'Giao thức kết nối không tương thích.');
        this.observe?.({ phase: 'failed', reason: detail === 'INVALID_SYNC' || detail === 'SYNC_REQUIRED' ? detail : 'protocol' });
        return;
      }
      this.scheduleReconnect(code, detail);
    });
  }

  stop() {
    if (this.synchronized && this.destination) this.send({ version: PROTOCOL_VERSION, type: 'leave_world' });
    this.stopped = true;
    this.unsubscribeSelection?.();
    this.disconnect();
  }

  private disconnect() {
    window.clearTimeout(this.reconnectTimer);
    window.clearTimeout(this.handshakeTimer);
    window.clearTimeout(this.renewTimer);
    this.reconnectTimer = undefined;
    this.handshakeTimer = undefined;
    const socket = this.socket;
    this.socket = undefined;
    this.resetSession();
    socket?.close();
  }

  private resetSession() {
    this.synchronized = false;
    this.pendingRenewal = undefined;
    this.playerId = undefined;
    this.admission = undefined;
    this.forest = false;
    this.region = this.travelingTo = this.travelFailure = undefined;
    this.worldExpansion = this.travelAckSent = false;
    this.mapGeneration = 0;
    this.afterTick = -1;
    this.questEnabled = false;
    this.inventoryEnabled = false;
    this.world = WORLD_SIZE;
    this.progress = undefined;
    this.notice = undefined;
    this.snapshots = [];
    this.sequence = 0;
    this.questSequence = 0;
    this.actionId = 0;
    this.lastUrgentInputAt = -Infinity;
    this.movementAbilities = false;
    this.meleeCombat = false;
    this.meleeParry = false;
    this.projectileCombat = false;
    this.actions = [];
    this.feedback.reset();
  }

  queueAction(type: OnlineAction, aim?: Vec2) {
    const supported = type === 'SKILL_2' ? this.projectileCombat :
      type === 'PARRY' ? this.meleeParry : type === 'ATTACK' ? this.meleeCombat : this.movementAbilities;
    if (!this.playerId || !supported || (this.auth && !this.synchronized)) return false;
    if (this.actions.length === MAX_PENDING_ACTIONS) this.actions.shift();
    this.actions.push({ request: { id: this.actionId++, type }, pressedAt: performance.now(), aim });
    return true;
  }

  neutralize(aim: Vec2) {
    this.actions = [];
    this.flushInput({ x: 0, y: 0 }, aim);
  }

  flushInput(move: Vec2, aim: Vec2) {
    const now = performance.now();
    // Keep the existing 30 Hz samples. Edges can use at most 15 extra sends per second.
    if (now - this.lastUrgentInputAt >= URGENT_INTERVAL_MS && this.sendInput(move, aim)) this.lastUrgentInputAt = now;
  }

  sendInput(move: Vec2, aim: Vec2) {
    if (!this.playerId || (this.auth && !this.synchronized)) return false;
    const now = performance.now();
    while (this.actions.length) {
      const { request, pressedAt } = this.actions[0];
      const age = now - pressedAt;
      if (request.type === 'JUMP' || request.type === 'DASH' ? age <= INPUT_TIMEOUT_MS : age < ACTION_BUFFER_SECONDS * 1000) break;
      this.actions.shift();
    }
    const pending = this.actions[0];
    if (!this.send({
      version: PROTOCOL_VERSION, type: 'input', seq: this.sequence, move, aim: pending?.aim ?? aim, action: pending?.request,
    })) return false;
    this.sequence++;
    if (pending) this.actions.shift();
    return true;
  }

  sendQuest(action: QuestOperation) {
    if (!this.questEnabled || !this.synchronized) return;
    const requestId = this.questSequence++;
    return this.send({ version: PROTOCOL_VERSION, type: 'quest_action', requestId, ...action }) ? requestId : undefined;
  }

  sendInventory(requestId: string, action: InventoryOperation) {
    return this.inventoryEnabled && this.synchronized && this.send({ version: PROTOCOL_VERSION, type: 'inventory_action', requestId, ...action });
  }

  sendShop(action: ShopAction) {
    return this.inventoryEnabled && this.synchronized && this.send({ version: PROTOCOL_VERSION, ...action });
  }

  sendCultivation(action: CultivationAction) {
    return this.inventoryEnabled && this.synchronized && this.send({ version: PROTOCOL_VERSION, ...action });
  }

  travel(portal: PortalId) {
    if (!this.worldExpansion || !this.synchronized) return false;
    this.travelFailure = undefined;
    return this.send({ version: PROTOCOL_VERSION, type: 'map_travel', portal, generation: this.mapGeneration });
  }

  private send(message: ClientMessage | AuthClientMessage | CharacterJoin | QuestClientMessage |
    InventoryAction | ShopClientMessage | CultivationClientMessage |
    { version: 1; type: 'map_travel'; portal: PortalId; generation: number }) {
    if (this.socket?.readyState === WebSocket.OPEN && this.socket.bufferedAmount < MAX_BACKLOG) {
      const scoped = this.worldExpansion && WORLD_SCOPED_MESSAGES.has(message.type);
      this.socket.send(JSON.stringify(scoped ? { ...message, generation: this.mapGeneration } : message));
      return true;
    }
    return false;
  }

  getRenderFrame(now: number): RenderFrame {
    const latest = this.snapshots.at(-1);
    if (!latest || this.travelingTo) return { players: [], projectiles: [], events: [] };
    const target = now - this.interpolationDelay;
    const nextIndex = this.snapshots.findIndex((snapshot) => snapshot.receivedAt > target);
    const next = this.snapshots[nextIndex] ?? latest;
    const previous = this.snapshots[nextIndex - 1] ?? next;
    const span = next.receivedAt - previous.receivedAt;
    const alpha = span > 0 ? clamp((target - previous.receivedAt) / span, 0, 1) : 1;

    const players = latest.message.players.map((player) => {
      const from = previous.players.get(player.id);
      const to = next.players.get(player.id);
      if (!from || !to) return player;
      if (from.reaction === 'DEFEATED') return from;
      if (player.id === this.playerId) {
        return { ...player, hp: from.hp, maxHp: from.maxHp, reaction: from.reaction };
      }
      const fromZ = from.z ?? 0;
      const toZ = to.z ?? 0;
      return {
        ...from,
        x: from.x + (to.x - from.x) * alpha,
        y: from.y + (to.y - from.y) * alpha,
        z: fromZ > 0 ? fromZ + (toZ - fromZ) * alpha : 0,
        facingAngle: from.attack || from.parry || from.casting ? from.facingAngle :
          normalizeAngle(from.facingAngle + normalizeAngle(to.facingAngle - from.facingAngle) * alpha),
      };
    });
    const from = previous.message.dummy;
    const to = next.message.dummy;
    const fromSlam = from?.groundSlam ?? 0;
    const toSlam = to?.groundSlam ?? 0;
    const dummy = from && to && from.state !== 'DEFEATED' ? {
      ...from,
      x: from.x + (to.x - from.x) * alpha,
      y: from.y + (to.y - from.y) * alpha,
      z: from.z > 0 ? from.z + (to.z - from.z) * alpha : 0,
      groundSlam: fromSlam + Math.min(0, toSlam - fromSlam) * alpha,
      facingAngle: from.attack ? from.facingAngle :
        normalizeAngle((from.facingAngle ?? Math.PI) + normalizeAngle((to.facingAngle ?? Math.PI) - (from.facingAngle ?? Math.PI)) * alpha),
    } : from;
    // Use the same delayed tick for creation, removal and impact feedback.
    const projectiles = Array.from(previous.projectiles.values(), (shot) => {
      const following = next.projectiles.get(shot.id);
      if (!following) return shot;
      return {
        ...shot,
        x: shot.x + (following.x - shot.x) * alpha,
        y: shot.y + (following.y - shot.y) * alpha,
        life: shot.life + (following.life - shot.life) * alpha,
      };
    });
    const enemies = previous.message.enemies?.map(enemy => {
      const following = next.message.enemies?.find(candidate => candidate.id === enemy.id && candidate.generation === enemy.generation);
      return following && enemy.hp > 0 ? { ...enemy, x: enemy.x + (following.x - enemy.x) * alpha,
        y: enemy.y + (following.y - enemy.y) * alpha } : enemy;
    });
    const classCombat = previous.message.classCombat;
    const ownClassCombat = latest.message.classCombat?.players.find(owner => owner.ownerId === this.playerId);
    return { players, projectiles, dummy, enemies, classCombat, ownClassCombat, events: this.feedback.takeThrough(previous.message.tick) };
  }
}
