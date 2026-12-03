import { MAX_COMBAT_EVENTS, type CombatEvent } from '../../shared/protocol.ts';

export class CombatFeedback {
  private lastId = -1;
  private pending: { event: CombatEvent; snapshotTick: number }[] = [];

  receive(events: CombatEvent[], snapshotTick: number) {
    for (const event of events) {
      if (event.id <= this.lastId) continue;
      this.lastId = event.id;
      if (this.pending.length === MAX_COMBAT_EVENTS) this.pending.shift();
      this.pending.push({ event, snapshotTick });
    }
  }

  takeThrough(tick: number): CombatEvent[] {
    const events: CombatEvent[] = [];
    while (this.pending.length && this.pending[0].snapshotTick <= tick) {
      events.push(this.pending.shift()!.event);
    }
    return events;
  }

  reset() {
    this.lastId = -1;
    this.pending = [];
  }
}
