import type { OnlineAction } from '../../shared/Player.ts';

export interface ActionOrigin {
  id: number;
  seq: number;
  type: OnlineAction;
}

type Stage = 'received' | 'validated' | 'applied' | 'accepted' | 'rejected' | 'buffered' | 'replaced' |
  'expired' | 'executed' | 'active' | 'interrupted' | 'miss' | 'hit' | 'parried' | 'parrySuccess' |
  'spawned' | 'projectileContact' | 'projectileEnded' | 'event' | 'snapshot' | 'send' | 'disconnect';

export interface LatencySample {
  stage: Stage;
  tick: number;
  at: number;
  playerId?: string;
  origin?: ActionOrigin;
  seq?: number;
  eventId?: number;
  projectileId?: number;
  targetId?: string;
}

export class LatencyTrace {
  private readonly entries: LatencySample[];
  private readonly clock: () => number;
  private count = 0;

  constructor(capacity = 8192, clock = () => performance.now()) {
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 65_536) throw new RangeError('Invalid latency trace capacity');
    this.entries = new Array(capacity);
    this.clock = clock;
  }

  record(stage: Stage, tick: number, fields?: Omit<LatencySample, 'stage' | 'tick' | 'at'>, at = this.clock()) {
    this.entries[this.count++ % this.entries.length] = { stage, tick, at, ...fields };
  }

  action(stage: Stage, tick: number, playerId: string, origin: ActionOrigin,
    result?: Pick<LatencySample, 'eventId' | 'projectileId' | 'targetId'>) {
    const { id, seq, type } = origin;
    this.record(stage, tick, { playerId, origin: { id, seq, type }, ...result });
  }

  read(): LatencySample[] {
    const size = Math.min(this.count, this.entries.length);
    const start = this.count - size;
    return Array.from({ length: size }, (_, index) => this.entries[(start + index) % this.entries.length]);
  }
}
