import type { ArenaBounds, OnlineAction } from '../../shared/Player';
import { ACTION_BUFFER_SECONDS, INPUT_TIMEOUT_MS, MAX_PENDING_ACTIONS, WORLD_SIZE, type CombatMode } from '../../shared/config';
import { clamp, normalizeAngle, type Vec2 } from '../../shared/math';
import {
  parseServerMessage,
  PROTOCOL_VERSION,
  PVP_SUBPROTOCOL,
  type ClientMessage,
  type ActionRequest,
  type CombatEvent,
  type DummySnapshot,
  type PlayerSnapshot,
  type ProjectileSnapshot,
  type SnapshotMessage,
} from '../../shared/protocol';
import { CombatFeedback } from './CombatFeedback';

export interface RenderFrame {
  players: PlayerSnapshot[];
  projectiles: ProjectileSnapshot[];
  dummy?: DummySnapshot;
  events: CombatEvent[];
}

interface ReceivedSnapshot {
  message: SnapshotMessage;
  receivedAt: number;
  players: Map<string, PlayerSnapshot>;
  projectiles: Map<number, ProjectileSnapshot>;
}

const RECONNECT_MS = 1500;
const HANDSHAKE_TIMEOUT_MS = 7000;
const MAX_BACKLOG = 4 * 1024;

export class NetworkClient {
  playerId?: string;
  world: ArenaBounds = WORLD_SIZE;
  private socket?: WebSocket;
  private sequence = 0;
  private actionId = 0;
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

  constructor(url: string, report: (status: string) => void) {
    this.url = url;
    this.report = report;
    this.connect();
  }

  private connect() {
    this.report('Đang kết nối…');
    let socket: WebSocket;
    try {
      socket = new WebSocket(this.url, PVP_SUBPROTOCOL);
    } catch {
      this.report('URL WebSocket không hợp lệ.');
      return;
    }
    this.socket = socket;
    const timeout = window.setTimeout(() => socket.close(), HANDSHAKE_TIMEOUT_MS);
    let detail = '';

    socket.addEventListener('open', () => this.send({ version: PROTOCOL_VERSION, type: 'join' }));
    socket.addEventListener('message', (event) => {
      const message = typeof event.data === 'string' ? parseServerMessage(event.data) : undefined;
      if (!message) {
        detail = 'Giao thức máy chủ không hợp lệ.';
        socket.close(4000, 'Invalid server message');
        return;
      }
      if (message.type === 'welcome') {
        window.clearTimeout(timeout);
        this.playerId = message.playerId;
        this.world = message.world;
        this.movementAbilities = message.movementAbilities === true;
        this.meleeCombat = message.meleeCombat === true;
        this.meleeParry = message.meleeParry === true;
        this.projectileCombat = message.projectileCombat === true;
        this.combatMode = message.combatMode ?? 'PVE';
        this.interpolationDelay = 2000 / message.snapshotRate;
        this.report(`Đã kết nối · ${this.combatMode === 'PVP' ? 'PvP bật' : 'PvE'} · Đang chờ đấu trường…`);
      } else if (message.type === 'snapshot' && this.playerId) {
        if ((message.combatMode ?? 'PVE') !== this.combatMode) {
          detail = 'Chế độ đấu trường không đúng.';
          socket.close(4000, 'Combat mode mismatch');
          return;
        }
        const latest = this.snapshots.at(-1);
        if (latest && message.tick <= latest.message.tick) return;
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
        this.report(`Máy chủ báo lỗi (${message.code}).`);
      }
    });
    socket.addEventListener('close', () => {
      window.clearTimeout(timeout);
      this.socket = undefined;
      this.playerId = undefined;
      this.snapshots = [];
      this.sequence = 0;
      this.actionId = 0;
      this.movementAbilities = false;
      this.meleeCombat = false;
      this.meleeParry = false;
      this.projectileCombat = false;
      this.actions = [];
      this.feedback.reset();
      this.report(detail ? `Mất kết nối (${detail}) · Đang thử lại…` : 'Mất kết nối · Đang thử lại…');
      window.setTimeout(() => this.connect(), RECONNECT_MS);
    });
  }

  queueAction(type: OnlineAction, aim?: Vec2) {
    const supported = type === 'SKILL_2' ? this.projectileCombat :
      type === 'PARRY' ? this.meleeParry : type === 'ATTACK' ? this.meleeCombat : this.movementAbilities;
    if (!this.playerId || !supported) return;
    if (this.actions.length === MAX_PENDING_ACTIONS) this.actions.shift();
    this.actions.push({ request: { id: this.actionId++, type }, pressedAt: performance.now(), aim });
  }

  sendInput(move: Vec2, aim: Vec2) {
    if (!this.playerId) return;
    const now = performance.now();
    while (this.actions.length) {
      const { request, pressedAt } = this.actions[0];
      const age = now - pressedAt;
      if (request.type === 'JUMP' || request.type === 'DASH' ? age <= INPUT_TIMEOUT_MS : age < ACTION_BUFFER_SECONDS * 1000) break;
      this.actions.shift();
    }
    const pending = this.actions[0];
    if (this.send({
      version: PROTOCOL_VERSION, type: 'input', seq: this.sequence, move, aim: pending?.aim ?? aim, action: pending?.request,
    })) {
      this.sequence++;
      if (pending) this.actions.shift();
    }
  }

  private send(message: ClientMessage) {
    if (this.socket?.readyState === WebSocket.OPEN && this.socket.bufferedAmount < MAX_BACKLOG) {
      this.socket.send(JSON.stringify(message));
      return true;
    }
    return false;
  }

  getRenderFrame(now: number): RenderFrame {
    const latest = this.snapshots.at(-1);
    if (!latest) return { players: [], projectiles: [], events: [] };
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
    return { players, projectiles, dummy, events: this.feedback.takeThrough(previous.message.tick) };
  }
}
