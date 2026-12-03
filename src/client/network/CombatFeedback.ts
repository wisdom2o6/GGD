import { MAX_COMBAT_EVENTS, type CombatHit } from '../../shared/protocol.ts';

export class CombatFeedback {
  private lastId = -1;
  private pending: { event: CombatHit; snapshotTick: number }[] = [];

  receive(events: CombatHit[], snapshotTick: number) {
    for (const event of events) {
      if (event.id <= this.lastId) continue;
      this.lastId = event.id;
      if (this.pending.length === MAX_COMBAT_EVENTS) this.pending.shift();
      this.pending.push({ event, snapshotTick });
    }
  }

  takeThrough(tick: number): CombatHit[] {
    const hits: CombatHit[] = [];
    while (this.pending.length && this.pending[0].snapshotTick <= tick) {
      hits.push(this.pending.shift()!.event);
    }
    return hits;
  }

  reset() {
    this.lastId = -1;
    this.pending = [];
  }
}
