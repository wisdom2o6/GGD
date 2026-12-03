import { INPUT_TIMEOUT_MS, WORLD_SIZE } from '../shared/config.ts';
import type { Vec2 } from '../shared/math.ts';
import { Player } from '../shared/Player.ts';
import { PROTOCOL_VERSION, type InputMessage, type SnapshotMessage } from '../shared/protocol.ts';

export const MAX_PLAYERS = 64;
const SPAWN_COLUMNS = 8;
const ZERO_MOVE: Vec2 = { x: 0, y: 0 };

interface WorldPlayer {
  player: Player;
  spawnSlot: number;
  input?: InputMessage;
  inputTime: number;
  lastProcessedSeq: number;
}

export class GameWorld {
  private players = new Map<string, WorldPlayer>();
  private tick = 0;

  spawn(id: string): boolean {
    const occupied = new Set([...this.players.values()].map(({ spawnSlot }) => spawnSlot));
    let slot = 0;
    while (occupied.has(slot)) slot++;
    if (slot >= MAX_PLAYERS) return false;

    const x = WORLD_SIZE.width * (0.25 + (slot % SPAWN_COLUMNS) / (2 * (SPAWN_COLUMNS - 1)));
    const y = WORLD_SIZE.height * (0.35 + Math.floor(slot / SPAWN_COLUMNS) / 25);
    this.players.set(id, { player: new Player(x, y), spawnSlot: slot, inputTime: 0, lastProcessedSeq: -1 });
    return true;
  }

  despawn(id: string) {
    this.players.delete(id);
  }

  setInput(id: string, input: InputMessage, now: number) {
    const entry = this.players.get(id);
    if (!entry || (entry.input && input.seq <= entry.input.seq)) return;
    entry.input = input;
    entry.inputTime = now;
  }

  step(dt: number, now: number) {
    this.tick++;
    for (const entry of this.players.values()) {
      const { player, input } = entry;
      if (!input) continue;
      const fresh = now - entry.inputTime <= INPUT_TIMEOUT_MS;
      player.updateMovement(dt, fresh ? input.move : ZERO_MOVE, {
        x: input.aim.x * WORLD_SIZE.width,
        y: input.aim.y * WORLD_SIZE.height,
      }, WORLD_SIZE);
      if (fresh) entry.lastProcessedSeq = input.seq;
    }
  }

  snapshot(serverTime: number): SnapshotMessage {
    return {
      version: PROTOCOL_VERSION,
      type: 'snapshot',
      tick: this.tick,
      serverTime,
      players: Array.from(this.players, ([id, { player, lastProcessedSeq }]) => ({
        id,
        x: player.pos.x,
        y: player.pos.y,
        facingAngle: player.facingAngle,
        state: player.state === 'MOVE' ? 'MOVE' : 'IDLE',
        lastProcessedSeq,
      })),
    };
  }
}
