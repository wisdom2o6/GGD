import { randomUUID } from 'node:crypto';
import { AIR_COMBO, DUMMY_ATTACK, isAttackPhase } from '../shared/combat.ts';
import { INPUT_TIMEOUT_MS, WORLD_SIZE } from '../shared/config.ts';
import { Dummy } from '../shared/Dummy.ts';
import type { Vec2 } from '../shared/math.ts';
import { Player, type OnlineAction } from '../shared/Player.ts';
import { MAX_COMBAT_EVENTS, PROTOCOL_VERSION, type CombatHit, type InputMessage, type SnapshotMessage } from '../shared/protocol.ts';

export const MAX_PLAYERS = 64;
export const DUMMY_RESET_SECONDS = 0.6;
export const PLAYER_RESET_SECONDS = DUMMY_RESET_SECONDS;
const SPAWN_COLUMNS = 8;
const ZERO_MOVE: Vec2 = { x: 0, y: 0 };
const DUMMY_SPAWN = { x: WORLD_SIZE.width * 0.65, y: WORLD_SIZE.height * 0.5 };

interface PendingAction {
  type: OnlineAction;
  receivedAt: number;
  aim: Vec2;
}

interface WorldPlayer {
  player: Player;
  spawnSlot: number;
  input?: InputMessage;
  inputTime: number;
  lastInputSeq: number;
  actions: PendingAction[];
  lastActionId: number;
  bufferedAction?: PendingAction;
  lastProcessedSeq: number;
  resetRemaining: number;
}

function playerSpawn(slot: number): Vec2 {
  return {
    x: WORLD_SIZE.width * (0.25 + (slot % SPAWN_COLUMNS) / (2 * (SPAWN_COLUMNS - 1))),
    y: WORLD_SIZE.height * (0.35 + Math.floor(slot / SPAWN_COLUMNS) / 25),
  };
}

export class GameWorld {
  private players = new Map<string, WorldPlayer>();
  private tick = 0;
  private dummyId = randomUUID();
  private dummy = new Dummy(DUMMY_SPAWN.x, DUMMY_SPAWN.y, false);
  private dummyTargetId?: string;
  private dummyResetRemaining = 0;
  private nextCombatEventId = 0;
  private combatEvents: CombatHit[] = [];

  get currentTick() { return this.tick; }

  spawn(id: string): boolean {
    const occupied = new Set([...this.players.values()].map(({ spawnSlot }) => spawnSlot));
    let slot = 0;
    while (occupied.has(slot)) slot++;
    if (slot >= MAX_PLAYERS) return false;

    const { x, y } = playerSpawn(slot);
    this.players.set(id, {
      player: new Player(x, y),
      spawnSlot: slot,
      inputTime: 0,
      lastInputSeq: -1,
      actions: [],
      lastActionId: -1,
      lastProcessedSeq: -1,
      resetRemaining: 0,
    });
    return true;
  }

  despawn(id: string) {
    this.players.delete(id);
    if (this.dummyTargetId === id) this.dummyTargetId = undefined;
  }

  setInput(id: string, input: InputMessage, now: number) {
    const entry = this.players.get(id);
    if (!entry || input.seq <= entry.lastInputSeq) return;
    entry.lastInputSeq = input.seq;
    const action = input.action && input.action.id > entry.lastActionId ? input.action : undefined;
    if (action) entry.lastActionId = action.id;
    if (entry.player.hp === 0) return;
    entry.input = input;
    entry.inputTime = now;
    if (action) {
      entry.actions.push({
        type: action.type, receivedAt: now,
        aim: { x: input.aim.x * WORLD_SIZE.width, y: input.aim.y * WORLD_SIZE.height },
      });
    }
  }

  step(dt: number, now: number) {
    this.tick++;
    const wasDefeated = this.dummy.hp === 0;
    // Map insertion order resolves hits before the shared Dummy moves this tick.
    for (const [id, entry] of this.players) {
      const { player, input } = entry;
      if (player.hp === 0) {
        entry.resetRemaining -= dt;
        if (entry.resetRemaining <= 1e-9) {
          const { x, y } = playerSpawn(entry.spawnSlot);
          entry.player = new Player(x, y);
        }
        continue;
      }
      if (!input) {
        if (player.state === 'STAGGER') player.updateMovement(dt, ZERO_MOVE, player.pos, WORLD_SIZE);
        continue;
      }
      const fresh = now - entry.inputTime <= INPUT_TIMEOUT_MS;

      while (entry.actions.length && now - entry.actions[0].receivedAt > INPUT_TIMEOUT_MS) {
        entry.actions.shift();
      }
      if (entry.bufferedAction && now - entry.bufferedAction.receivedAt > INPUT_TIMEOUT_MS) {
        player.bufferedAction = null;
        entry.bufferedAction = undefined;
      }
      const action = entry.actions.shift();
      if (action) {
        player.queueAction(action.type);
        entry.bufferedAction = action;
      }

      player.updateMovement(dt, fresh ? input.move : ZERO_MOVE, {
        x: input.aim.x * WORLD_SIZE.width,
        y: input.aim.y * WORLD_SIZE.height,
      }, WORLD_SIZE, {
        dummy: this.dummy,
        attackAim: entry.bufferedAction?.type === 'ATTACK' ? entry.bufferedAction.aim : undefined,
        onHit: (damage) => this.recordHit(id, this.dummyId, damage, this.dummy.pos),
      });
      if (fresh) entry.lastProcessedSeq = input.seq;
    }

    if (this.dummy.hp > 0) {
      this.updateDummy(dt);
    } else if (!wasDefeated) {
      this.dummyTargetId = undefined;
      this.dummyResetRemaining = DUMMY_RESET_SECONDS;
    } else {
      this.dummyResetRemaining -= dt;
      if (this.dummyResetRemaining <= 1e-9) this.dummy = new Dummy(DUMMY_SPAWN.x, DUMMY_SPAWN.y, false);
    }
  }

  private selectDummyTarget(): string | undefined {
    let nearest: string | undefined;
    let nearestDistance = Infinity;
    for (const [id, { player }] of this.players) {
      if (player.hp === 0) continue;
      const distance = Math.hypot(player.pos.x - this.dummy.pos.x, player.pos.y - this.dummy.pos.y);
      if (distance <= DUMMY_ATTACK.range + player.radius && distance < nearestDistance) {
        nearest = id;
        nearestDistance = distance;
      }
    }
    return nearest;
  }

  private *counterattackCandidates(target?: Player) {
    if (target) yield target;
    for (const { player } of this.players.values()) {
      if (player !== target) yield player;
    }
  }

  private updateDummy(dt: number) {
    const idle = this.dummy.state === 'IDLE';
    const id = idle ? this.selectDummyTarget() : this.dummyTargetId;
    const target = id === undefined ? undefined : this.players.get(id)?.player;
    this.dummy.update(dt, WORLD_SIZE, target, undefined, {
      candidates: this.counterattackCandidates(target),
      onHit: (player, damage) => this.applyCounterattackResult(player, damage),
    });
    if (!isAttackPhase(this.dummy.state)) this.dummyTargetId = undefined;
    else if (idle && this.dummy.state === 'ATTACK_STARTUP') this.dummyTargetId = id;
  }

  private applyCounterattackResult(player: Player, damage: number) {
    for (const [id, entry] of this.players) {
      if (entry.player !== player) continue;
      this.recordHit(this.dummyId, id, damage, player.pos);
      if (player.hp === 0) {
        entry.resetRemaining = PLAYER_RESET_SECONDS;
        entry.input = undefined;
        entry.actions = [];
        entry.bufferedAction = undefined;
        player.bufferedAction = null;
        player.z = 0;
        player.vz = 0;
        player.vel = { ...ZERO_MOVE };
        if (this.dummyTargetId === id) this.dummyTargetId = undefined;
      }
      break;
    }
  }

  private recordHit(attackerId: string, targetId: string, damage: number, pos: Vec2) {
    if (this.combatEvents.length === MAX_COMBAT_EVENTS) this.combatEvents.shift();
    this.combatEvents.push({
      type: 'MELEE_HIT', id: this.nextCombatEventId++, tick: this.tick, attackerId, targetId,
      damage, x: pos.x, y: pos.y,
    });
  }

  drainCombatEvents() {
    return this.combatEvents.splice(0);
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
        state: player.state === 'IDLE' ? 'IDLE' : 'MOVE',
        z: player.z,
        dashing: player.state === 'DASH',
        hp: player.hp,
        maxHp: player.maxHp,
        reaction: player.hp === 0 ? 'DEFEATED' : player.state === 'STAGGER' ? 'STAGGER' : undefined,
        attack: isAttackPhase(player.state) ? { phase: player.state, air: player.currentAttackData === AIR_COMBO[0] } : undefined,
        lastProcessedSeq,
      })),
      dummy: {
        id: this.dummyId, x: this.dummy.pos.x, y: this.dummy.pos.y, z: this.dummy.z,
        hp: this.dummy.hp, maxHp: this.dummy.maxHp,
        facingAngle: this.dummy.facingAngle,
        attack: this.dummy.hp > 0 && isAttackPhase(this.dummy.state) ?
          { phase: this.dummy.state, targetId: this.dummyTargetId } : undefined,
        state: this.dummy.hp === 0 ? 'DEFEATED' :
          this.dummy.state === 'AIRBORNE' || this.dummy.state === 'STAGGER' ? this.dummy.state : 'IDLE',
      },
    };
  }
}
