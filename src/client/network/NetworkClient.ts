import type { ArenaBounds } from '../../shared/Player';
import { WORLD_SIZE } from '../../shared/config';
import { clamp, normalizeAngle, type Vec2 } from '../../shared/math';
import {
  parseServerMessage,
  PROTOCOL_VERSION,
  type ClientMessage,
  type PlayerSnapshot,
  type SnapshotMessage,
} from '../../shared/protocol';

interface ReceivedSnapshot {
  message: SnapshotMessage;
  receivedAt: number;
  players: Map<string, PlayerSnapshot>;
}

const RECONNECT_MS = 1500;
const HANDSHAKE_TIMEOUT_MS = 7000;
const MAX_BACKLOG = 4 * 1024;

export class NetworkClient {
  playerId?: string;
  world: ArenaBounds = WORLD_SIZE;
  private socket?: WebSocket;
  private sequence = 0;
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
      socket = new WebSocket(this.url);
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
        this.interpolationDelay = 2000 / message.snapshotRate;
        this.report('Đã kết nối · Đang chờ trạng thái đấu trường…');
      } else if (message.type === 'snapshot' && this.playerId) {
        const latest = this.snapshots.at(-1);
        if (latest && message.tick <= latest.message.tick) return;
        this.snapshots.push({
          message,
          receivedAt: performance.now(),
          players: new Map(message.players.map((player) => [player.id, player])),
        });
        if (this.snapshots.length > 8) this.snapshots.shift();
        this.report(`Đã kết nối · ${message.players.length} người chơi`);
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
      this.report(detail ? `Mất kết nối (${detail}) · Đang thử lại…` : 'Mất kết nối · Đang thử lại…');
      window.setTimeout(() => this.connect(), RECONNECT_MS);
    });
  }

  sendInput(move: Vec2, aim: Vec2) {
    if (!this.playerId) return;
    this.send({ version: PROTOCOL_VERSION, type: 'input', seq: this.sequence++, move, aim });
  }

  private send(message: ClientMessage) {
    if (this.socket?.readyState === WebSocket.OPEN && this.socket.bufferedAmount < MAX_BACKLOG) {
      this.socket.send(JSON.stringify(message));
    }
  }

  getRenderPlayers(now: number): PlayerSnapshot[] {
    const latest = this.snapshots.at(-1);
    if (!latest) return [];
    const target = now - this.interpolationDelay;
    const nextIndex = this.snapshots.findIndex((snapshot) => snapshot.receivedAt >= target);
    const next = this.snapshots[nextIndex] ?? latest;
    const previous = this.snapshots[nextIndex - 1] ?? next;
    const span = next.receivedAt - previous.receivedAt;
    const alpha = span > 0 ? clamp((target - previous.receivedAt) / span, 0, 1) : 1;

    return latest.message.players.map((player) => {
      if (player.id === this.playerId) return player;
      const from = previous.players.get(player.id);
      const to = next.players.get(player.id);
      if (!from || !to) return player;
      return {
        ...player,
        x: from.x + (to.x - from.x) * alpha,
        y: from.y + (to.y - from.y) * alpha,
        facingAngle: normalizeAngle(from.facingAngle + normalizeAngle(to.facingAngle - from.facingAngle) * alpha),
      };
    });
  }
}
