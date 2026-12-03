import type { Vec2 } from './math.ts';

export const PROTOCOL_VERSION = 1;
export const MAX_CLIENT_MESSAGE_BYTES = 1024;

export interface PlayerSnapshot {
  id: string;
  x: number;
  y: number;
  facingAngle: number;
  state: 'IDLE' | 'MOVE';
  lastProcessedSeq: number;
}

type Versioned = { version: typeof PROTOCOL_VERSION };

export type ClientMessage = Versioned & (
  | { type: 'join' }
  | { type: 'input'; seq: number; move: Vec2; aim: Vec2 }
  | { type: 'ping'; nonce: number }
);

export type InputMessage = Extract<ClientMessage, { type: 'input' }>;

export type ServerMessage = Versioned & (
  | { type: 'welcome'; playerId: string; world: { width: number; height: number }; tickRate: number; snapshotRate: number }
  | { type: 'snapshot'; tick: number; serverTime: number; players: PlayerSnapshot[] }
  | { type: 'pong'; nonce: number; serverTime: number }
  | { type: 'error'; code: string }
);

export type SnapshotMessage = Extract<ServerMessage, { type: 'snapshot' }>;

function readObject(text: string): Record<string, unknown> | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return;
  }
  if (isObject(value)) return value;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function isCounter(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isVector(value: unknown, min: number, max: number): value is Vec2 {
  return isObject(value) && Object.keys(value).length === 2 &&
    isInRange(value.x, min, max) && isInRange(value.y, min, max);
}

export function parseClientMessage(text: string):
  { message: ClientMessage } | { error: string } {
  const data = readObject(text);
  if (!data) return { error: 'INVALID_MESSAGE' };
  if (data.version !== PROTOCOL_VERSION) return { error: 'UNSUPPORTED_VERSION' };

  const version = PROTOCOL_VERSION;
  const fieldCount = Object.keys(data).length;
  switch (data.type) {
    case 'join':
      if (fieldCount === 2) return { message: { version, type: 'join' } };
      break;
    case 'input':
      if (fieldCount === 5 && isCounter(data.seq) &&
        isVector(data.move, -1, 1) && isVector(data.aim, 0, 1)) {
        return { message: { version, type: 'input', seq: data.seq, move: data.move, aim: data.aim } };
      }
      break;
    case 'ping':
      if (fieldCount === 3 && isCounter(data.nonce)) {
        return { message: { version, type: 'ping', nonce: data.nonce } };
      }
      break;
    default:
      return { error: 'UNSUPPORTED_MESSAGE' };
  }
  return { error: 'INVALID_MESSAGE' };
}

function isPlayerSnapshot(value: unknown): value is PlayerSnapshot {
  return isObject(value) && typeof value.id === 'string' &&
    isInRange(value.x, 0, Number.MAX_SAFE_INTEGER) && isInRange(value.y, 0, Number.MAX_SAFE_INTEGER) &&
    isInRange(value.facingAngle, -Math.PI, Math.PI) &&
    (value.state === 'IDLE' || value.state === 'MOVE') &&
    (value.lastProcessedSeq === -1 || isCounter(value.lastProcessedSeq));
}

export function parseServerMessage(text: string): ServerMessage | undefined {
  const data = readObject(text);
  if (!data || data.version !== PROTOCOL_VERSION) return;

  const version = PROTOCOL_VERSION;
  switch (data.type) {
    case 'welcome': {
      const { playerId, world, tickRate, snapshotRate } = data;
      if (typeof playerId === 'string' && isObject(world) && isInRange(world.width, 1, Number.MAX_SAFE_INTEGER) &&
        isInRange(world.height, 1, Number.MAX_SAFE_INTEGER) && isCounter(tickRate) &&
        isCounter(snapshotRate) && snapshotRate > 0 && tickRate >= snapshotRate) {
        return { version, type: 'welcome', playerId, world: { width: world.width, height: world.height }, tickRate, snapshotRate };
      }
      break;
    }
    case 'snapshot': {
      const { tick, serverTime, players } = data;
      if (isCounter(tick) && isCounter(serverTime) && Array.isArray(players) && players.every(isPlayerSnapshot)) {
        return { version, type: 'snapshot', tick, serverTime, players };
      }
      break;
    }
    case 'pong':
      if (isCounter(data.nonce) && isCounter(data.serverTime)) {
        return { version, type: 'pong', nonce: data.nonce, serverTime: data.serverTime };
      }
      break;
    case 'error':
      if (typeof data.code === 'string') return { version, type: 'error', code: data.code };
      break;
  }
}
