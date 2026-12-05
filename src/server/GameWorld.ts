import { randomUUID } from 'node:crypto';
import { AIR_COMBO, BASIC_COMBO, DUMMY_ATTACK, isAttackPhase, isParryPhase } from '../shared/combat.ts';
import {
  ACTION_BUFFER_SECONDS, INPUT_TIMEOUT_MS, MAX_ACTIVE_PROJECTILES, MAX_PENDING_ACTIONS, MAX_PLAYERS,
  PVP_PARRY_STAGGER_SECONDS, WORLD_SIZE, type CombatMode,
} from '../shared/config.ts';
import { Dummy } from '../shared/Dummy.ts';
import { normalizeAngle, type Vec2 } from '../shared/math.ts';
import { Player } from '../shared/Player.ts';
import type { Projectile } from '../shared/Projectile.ts';
import {
  MAX_COMBAT_EVENTS, PROTOCOL_VERSION, type CombatEvent, type CombatHit, type InputMessage,
  type ParrySuccess, type PlayerSnapshot, type ProjectileHit, type SnapshotMessage,
} from '../shared/protocol.ts';
import type { ServerMetrics } from './metrics/ServerMetrics.ts';
import type { ActionOrigin, LatencyTrace } from './metrics/LatencyTrace.ts';

export const DUMMY_RESET_SECONDS = 0.6;
export const PLAYER_RESET_SECONDS = DUMMY_RESET_SECONDS;
const SPAWN_COLUMNS = 8;
const ZERO_MOVE: Vec2 = { x: 0, y: 0 };
const DUMMY_SPAWN = { x: WORLD_SIZE.width * 0.65, y: WORLD_SIZE.height * 0.5 };

interface PendingAction extends ActionOrigin {
  receivedAt: number;
  aim: Vec2;
}

function isExpired(action: PendingAction, now: number) {
  // Waiting in the transport queue cannot extend an attack's gameplay buffer.
  const age = now - action.receivedAt;
  return action.type === 'JUMP' || action.type === 'DASH' ? age > INPUT_TIMEOUT_MS : age >= ACTION_BUFFER_SECONDS * 1000;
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
  tracedCombat?: { origin: ActionOrigin; resolved: boolean };
  neutral?: boolean;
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
  private dummyId: string = randomUUID();
  private dummy = new Dummy(DUMMY_SPAWN.x, DUMMY_SPAWN.y, false);
  private dummyTargetId?: string;
  private dummyResetRemaining = 0;
  private nextCombatEventId = 0;
  private combatEvents: CombatEvent[] = [];
  private nextProjectileId = 0;
  private projectiles: { id: number; ownerId: string; shot: Projectile; origin?: ActionOrigin }[] = [];
  private readonly metrics?: ServerMetrics;
  private readonly trace?: LatencyTrace;
  readonly combatMode: CombatMode;
  private readonly onDamage?: (attackerId: string, targetId: string) => void;

  constructor(combatMode: CombatMode = 'PVE', metrics?: ServerMetrics, trace?: LatencyTrace,
    onDamage?: (attackerId: string, targetId: string) => void) {
    this.combatMode = combatMode;
    this.metrics = metrics;
    this.trace = trace;
    this.onDamage = onDamage;
  }

  get currentTick() { return this.tick; }

  getResourceCounts() {
    let pendingActions = 0;
    let bufferedActions = 0;
    for (const { actions, player } of this.players.values()) {
      pendingActions += actions.length;
      if (player.bufferedAction) bufferedActions++;
    }
    return {
      players: this.players.size, livingDummies: Number(this.dummy.hp > 0),
      projectiles: this.projectiles.length, pendingActions, bufferedActions, queuedEvents: this.combatEvents.length,
    };
  }

  spawn(id: string, position?: Readonly<Vec2>): boolean {
    if (this.players.has(id)) return false;
    const occupied = new Set([...this.players.values()].map(({ spawnSlot }) => spawnSlot));
    let slot = 0;
    while (occupied.has(slot)) slot++;
    if (slot >= MAX_PLAYERS) return false;

    const { x, y } = position ?? playerSpawn(slot);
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

  position(id: string): Readonly<Vec2> | undefined { return this.players.get(id)?.player.pos; }
  spawnSlot(id: string): number | undefined { return this.players.get(id)?.spawnSlot; }

  revokeController(id: string) {
    const entry = this.players.get(id);
    if (!entry) return;
    this.clearTracedInputs(id, entry);
    if (this.metrics) this.metrics.counts.actionsDropped += entry.actions.length + Number(!!entry.player.bufferedAction);
    entry.input = undefined;
    entry.actions.length = 0;
    entry.bufferedAction = undefined;
    entry.player.bufferedAction = null;
    entry.player.bufferTimer = 0;
    entry.neutral = true;
  }

  resetControllerSequence(id: string) {
    const entry = this.players.get(id);
    if (!entry) return;
    entry.lastInputSeq = entry.lastActionId = entry.lastProcessedSeq = -1;
  }

  despawn(id: string) {
    const entry = this.players.get(id);
    if (entry && this.trace) {
      this.clearTracedInputs(id, entry);
      this.endTracedCombat(id, entry, false);
      this.trace.record('disconnect', this.tick, { playerId: id });
    }
    this.players.delete(id);
    if (this.dummyTargetId === id) this.dummyTargetId = undefined;
    const before = this.projectiles.length;
    this.projectiles = this.projectiles.filter((projectile) => projectile.ownerId !== id);
    if (this.metrics) this.metrics.counts.ownerProjectilesRemoved += before - this.projectiles.length;
  }

  setInput(id: string, input: InputMessage, now: number) {
    const entry = this.players.get(id);
    const counts = this.metrics?.counts;
    if (!entry || input.seq <= entry.lastInputSeq) {
      if (counts && input.action) counts.actionsRejected++;
      if (input.action) this.trace?.action('rejected', this.tick, id, { ...input.action, seq: input.seq });
      return;
    }
    entry.lastInputSeq = input.seq;
    const action = input.action && input.action.id > entry.lastActionId ? input.action : undefined;
    if (action) entry.lastActionId = action.id;
    if (counts && input.action && (!action || entry.player.hp === 0)) counts.actionsRejected++;
    if (input.action && (!action || entry.player.hp === 0)) {
      this.trace?.action('rejected', this.tick, id, { ...input.action, seq: input.seq });
    }
    if (entry.player.hp === 0) return;
    entry.neutral = false;
    entry.input = input;
    entry.inputTime = now;
    if (action) {
      if (entry.actions.length === MAX_PENDING_ACTIONS) {
        const dropped = entry.actions.shift()!;
        this.trace?.action('replaced', this.tick, id, dropped);
        if (counts) counts.actionsDropped++;
      }
      if (counts) counts.actionsAccepted++;
      const pending = {
        ...action, seq: input.seq, receivedAt: now,
        aim: { x: input.aim.x * WORLD_SIZE.width, y: input.aim.y * WORLD_SIZE.height },
      };
      entry.actions.push(pending);
      this.trace?.action('accepted', this.tick, id, pending);
    }
  }

  step(dt: number, now: number) {
    this.tick++;
    const metrics = this.metrics;
    const trace = this.trace;
    const counts = metrics?.counts;
    const wasDefeated = this.dummy.hp === 0;
    const pvp = this.combatMode === 'PVP';
    const activeSwings: string[] = [];
    const respawning: WorldPlayer[] = [];
    for (const [id, entry] of this.players) {
      const { player, input } = entry;
      if (player.hp === 0) {
        entry.resetRemaining -= dt;
        if (entry.resetRemaining <= 1e-9) {
          if (pvp) respawning.push(entry);
          else this.respawn(entry);
        }
        continue;
      }
      if (!input && !entry.neutral) {
        if (player.state === 'STAGGER') player.updateMovement(dt, ZERO_MOVE, player.pos, WORLD_SIZE);
        continue;
      }
      const fresh = input !== undefined && now - entry.inputTime <= INPUT_TIMEOUT_MS;

      while (entry.actions.length && isExpired(entry.actions[0], now)) {
        const expired = entry.actions.shift()!;
        trace?.action('expired', this.tick, id, expired);
        if (counts) counts.actionsExpired++;
      }
      if (entry.bufferedAction && isExpired(entry.bufferedAction, now)) {
        if (counts && player.bufferedAction) counts.actionsExpired++;
        if (trace && player.bufferedAction) trace.action('expired', this.tick, id, entry.bufferedAction);
        player.bufferedAction = null;
        entry.bufferedAction = undefined;
      }
      const action = entry.actions.shift();
      if (action) {
        if (trace && entry.bufferedAction && player.bufferedAction) {
          trace.action('replaced', this.tick, id, entry.bufferedAction);
        }
        player.queueAction(action.type);
        entry.bufferedAction = action;
        trace?.action('buffered', this.tick, id, action);
      }

      const previousState = player.state;
      const buffered = player.bufferedAction ? entry.bufferedAction : undefined;
      let executed = false;
      const aim = input ? {
        x: input.aim.x * WORLD_SIZE.width,
        y: input.aim.y * WORLD_SIZE.height,
      } : player.pos;
      player.updateMovement(dt, fresh ? input.move : ZERO_MOVE, aim, WORLD_SIZE, {
        keepFacing: !input,
        actionAim: entry.bufferedAction?.aim,
        onAction: trace && buffered ? (type) => {
          if (buffered.type !== type) return;
          executed = true;
          this.endTracedCombat(id, entry, false);
          trace.action('executed', this.tick, id, buffered);
          if (type === 'ATTACK' || type === 'PARRY' || type === 'SKILL_2') {
            entry.tracedCombat = { origin: buffered, resolved: false };
          }
        } : undefined,
        onActive: () => {
          if (pvp) {
            if (!player.hasHitCurrentSwing) activeSwings.push(id);
          } else {
            player.hitDummy(this.dummy, (damage) => this.recordHit(id, this.dummyId, damage, this.dummy.pos));
          }
        },
        spawnVolley: (...shots) => {
          const cast = entry.tracedCombat;
          const origin = cast?.origin.type === 'SKILL_2' ? cast.origin : undefined;
          if (this.projectiles.length + shots.length > MAX_ACTIVE_PROJECTILES) {
            if (counts) counts.projectileCapRejections++;
            return;
          }
          if (cast && origin) cast.resolved = true;
          for (const shot of shots) {
            const projectileId = this.nextProjectileId++;
            this.projectiles.push({ id: projectileId, ownerId: id, shot, origin });
            if (trace && origin) trace.action('spawned', this.tick, id, origin, { projectileId });
          }
          metrics?.observe('projectilesAtSpawn', this.projectiles.length);
        },
      });
      if (trace) {
        if (!executed && buffered && !player.bufferedAction) trace.action('expired', this.tick, id, buffered);
        if (entry.tracedCombat?.origin.type === 'ATTACK' && previousState !== 'ATTACK_ACTIVE' && player.state === 'ATTACK_ACTIVE') {
          trace.action('active', this.tick, id, entry.tracedCombat.origin);
        }
        if (previousState === 'ATTACK_RECOVERY' && player.state === 'IDLE' && !executed) this.endTracedCombat(id, entry, true);
        if (previousState === 'PARRY_ACTIVE' && player.state === 'PARRY_RECOVERY') this.endTracedCombat(id, entry, true);
        if (fresh && entry.lastProcessedSeq !== input.seq) trace.record('applied', this.tick, { playerId: id, seq: input.seq });
      }
      if (fresh) entry.lastProcessedSeq = input.seq;
    }

    if (activeSwings.length) {
      // Rotate stable IDs each tick so connection order does not grant attack priority.
      activeSwings.sort();
      const first = this.tick % activeSwings.length;
      for (let i = 0; i < activeSwings.length; i++) {
        this.resolveMelee(activeSwings[(first + i) % activeSwings.length]);
      }
    }

    if (this.dummy.hp > 0) this.updateDummy(dt);
    // Match offline ordering: new shots move on their spawn tick, newest first, after Dummy.
    const projectileStart = metrics && this.projectiles.length ? performance.now() : undefined;
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const { id, ownerId, shot, origin } = this.projectiles[i];
      if (pvp) this.resolveProjectile(dt, id, ownerId, shot, origin);
      else this.recordProjectileHit(id, ownerId, this.dummyId, shot, shot.update(dt, WORLD_SIZE, this.dummy, undefined, true), origin);
      if (!shot.alive) {
        if (trace && origin) trace.action('projectileEnded', this.tick, ownerId, origin, { projectileId: id });
        this.projectiles.splice(i, 1);
      }
    }
    if (trace) {
      for (const [id, entry] of this.players) {
        const type = entry.tracedCombat?.origin.type;
        const state = entry.player.state;
        if ((type === 'ATTACK' && !isAttackPhase(state)) || (type === 'PARRY' && state !== 'PARRY_ACTIVE') ||
          (type === 'SKILL_2' && state !== 'SKILL_CAST')) {
          this.endTracedCombat(id, entry, type === 'SKILL_2' && state === 'IDLE');
        }
      }
    }
    if (projectileStart !== undefined) metrics?.observe('projectileStepMs', performance.now() - projectileStart);
    for (const entry of respawning) this.respawn(entry);
    if (this.dummy.hp > 0) return;
    if (!wasDefeated) {
      this.dummyTargetId = undefined;
      this.dummyResetRemaining = DUMMY_RESET_SECONDS;
    } else {
      this.dummyResetRemaining -= dt;
      if (this.dummyResetRemaining <= 1e-9) this.dummy = new Dummy(DUMMY_SPAWN.x, DUMMY_SPAWN.y, false);
    }
  }

  private respawn(entry: WorldPlayer) {
    if (this.metrics) this.metrics.counts.playerRespawns++;
    const { x, y } = playerSpawn(entry.spawnSlot);
    entry.player = new Player(x, y);
  }

  private clearTracedInputs(id: string, entry: WorldPlayer) {
    if (!this.trace) return;
    for (const pending of entry.actions) this.trace.action('interrupted', this.tick, id, pending);
    if (entry.bufferedAction && entry.player.bufferedAction) {
      this.trace.action('interrupted', this.tick, id, entry.bufferedAction);
    }
  }

  private endTracedCombat(id: string, entry: WorldPlayer, completed: boolean) {
    const combat = entry.tracedCombat;
    if (!combat) return;
    if (!combat.resolved) this.trace?.action(completed ? 'miss' : 'interrupted', this.tick, id, combat.origin);
    entry.tracedCombat = undefined;
  }

  private *playerTargets(attackerId: string) {
    if (this.combatMode !== 'PVP') return;
    for (const [id, entry] of this.players) {
      if (id !== attackerId && entry.player.hp > 0) yield [id, entry] as const;
    }
  }

  private resolveMelee(attackerId: string) {
    const attacker = this.players.get(attackerId)!;
    const { player } = attacker;
    // The last active tick may already have advanced to recovery. Stagger cancels either phase.
    if (!isAttackPhase(player.state) || player.hp === 0) return;
    const distanceTo = ({ pos }: Player | Dummy) => (pos.x - player.pos.x) ** 2 + (pos.y - player.pos.y) ** 2;
    let targetId = this.dummyId;
    let distance = player.canContact(this.dummy) ? distanceTo(this.dummy) : Infinity;
    let target: WorldPlayer | undefined;
    for (const [id, entry] of this.playerTargets(attackerId)) {
      if (!player.canContact(entry.player)) continue;
      const candidate = distanceTo(entry.player);
      if (candidate < distance || (candidate === distance && target && id < targetId)) {
        target = entry;
        targetId = id;
        distance = candidate;
      }
    }
    if (!target) {
      if (distance < Infinity) player.hitDummy(this.dummy, (damage) => this.recordHit(attackerId, this.dummyId, damage, this.dummy.pos));
      return;
    }

    const { damage, knockback } = player.currentAttackData;
    const defender = target.player;
    const before = defender.hp;
    player.hasHitCurrentSwing = true;
    const result = defender.receiveMeleeHit(damage, knockback, player.facingAngle, () => {
      this.clearTracedInputs(attackerId, attacker);
      player.applyStagger(PVP_PARRY_STAGGER_SECONDS);
      player.hasHitCurrentSwing = false;
      player.bufferedAction = null;
      player.bufferTimer = 0;
      player.vel = { ...ZERO_MOVE };
      attacker.actions.length = 0;
      attacker.bufferedAction = undefined;
    }, false);
    if (result === 'PARRIED') {
      this.recordEvent({ type: 'PARRY_SUCCESS', attackerId, targetId, ...player.pos });
    } else if (result === 'HIT') {
      player.sustainAerialHit();
      this.recordHit(attackerId, targetId, before - defender.hp, defender.pos);
      if (defender.hp === 0) this.defeatPlayer(targetId, target);
    }
  }

  private resolveProjectile(dt: number, id: number, ownerId: string, shot: Projectile, origin?: ActionOrigin) {
    const start = shot.advance(dt, WORLD_SIZE);
    if (!start) return;
    let targetId = this.dummyId;
    let time = shot.contactTime(start, this.dummy) ?? Infinity;
    let target: WorldPlayer | undefined;
    for (const [candidateId, entry] of this.playerTargets(ownerId)) {
      if (entry.player.evadesContact) continue;
      const candidate = shot.contactTime(start, entry.player);
      if (candidate === undefined) continue;
      if (candidate < time || (candidate === time && target && candidateId < targetId)) {
        time = candidate;
        targetId = candidateId;
        target = entry;
      }
    }
    if (time === Infinity) return;
    shot.stopAt(start, time);
    const damage = target
      ? target.player.applyDamage(shot.damage, shot.knockback, shot.angle)
      : shot.damageDummy(this.dummy);
    this.recordProjectileHit(id, ownerId, targetId, shot, damage, origin);
    if (target?.player.hp === 0) this.defeatPlayer(targetId, target);
  }

  private recordProjectileHit(id: number, ownerId: string, targetId: string, shot: Projectile, damage: number, origin?: ActionOrigin) {
    if (damage > 0) {
      this.recordEvent({ type: 'PROJECTILE_HIT', projectileId: id, attackerId: ownerId, targetId, damage, z: shot.z, ...shot.pos }, origin);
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
      onParry: (player) => this.applyCounterattackResult(player),
    });
    if (!isAttackPhase(this.dummy.state)) this.dummyTargetId = undefined;
    else if (idle && this.dummy.state === 'ATTACK_STARTUP') this.dummyTargetId = id;
  }

  private applyCounterattackResult(player: Player, damage?: number) {
    for (const [id, entry] of this.players) {
      if (entry.player !== player) continue;
      if (damage === undefined) {
        this.recordEvent({ type: 'PARRY_SUCCESS', attackerId: this.dummyId, targetId: id, ...this.dummy.pos });
        break;
      }
      this.recordHit(this.dummyId, id, damage, player.pos);
      if (player.hp === 0) this.defeatPlayer(id, entry);
      break;
    }
  }

  private defeatPlayer(id: string, entry: WorldPlayer) {
    if (this.metrics) this.metrics.counts.playerDefeats++;
    this.clearTracedInputs(id, entry);
    this.endTracedCombat(id, entry, false);
    const { player } = entry;
    entry.resetRemaining = PLAYER_RESET_SECONDS;
    entry.input = undefined;
    entry.actions.length = 0;
    entry.bufferedAction = undefined;
    player.bufferedAction = null;
    player.bufferTimer = 0;
    player.hasHitCurrentSwing = false;
    player.z = 0;
    player.vz = 0;
    player.vel = { ...ZERO_MOVE };
    if (this.dummyTargetId === id) this.dummyTargetId = undefined;
  }

  private recordHit(attackerId: string, targetId: string, damage: number, pos: Vec2) {
    this.recordEvent({ type: 'MELEE_HIT', attackerId, targetId, damage, ...pos });
  }

  private recordEvent(event: Omit<CombatHit, 'id' | 'tick'> | Omit<ParrySuccess, 'id' | 'tick'> | Omit<ProjectileHit, 'id' | 'tick'>,
    projectileOrigin?: ActionOrigin) {
    if (event.type !== 'PARRY_SUCCESS' && event.damage > 0) this.onDamage?.(event.attackerId, event.targetId);
    const counts = this.metrics?.counts;
    if (counts) {
      if (event.type === 'MELEE_HIT') counts.meleeHits++;
      else if (event.type === 'PARRY_SUCCESS') counts.parries++;
      else counts.projectileHits++;
    }
    if (this.combatEvents.length === MAX_COMBAT_EVENTS) {
      this.combatEvents.shift();
      if (counts) counts.eventOverflows++;
    }
    const eventId = this.nextCombatEventId++;
    this.combatEvents.push({ ...event, id: eventId, tick: this.tick });
    const trace = this.trace;
    if (!trace) return;
    const { type, attackerId, targetId } = event;
    trace.record('event', this.tick, { playerId: attackerId, targetId, eventId });
    if (type === 'PROJECTILE_HIT') {
      if (projectileOrigin) trace.action('projectileContact', this.tick, attackerId, projectileOrigin, {
        projectileId: event.projectileId, targetId, eventId,
      });
      return;
    }
    const attack = this.players.get(attackerId)?.tracedCombat;
    if (attack?.origin.type === 'ATTACK') {
      attack.resolved = true;
      trace.action(type === 'MELEE_HIT' ? 'hit' : 'parried', this.tick, attackerId, attack.origin, { targetId, eventId });
    }
    const defense = type === 'PARRY_SUCCESS' ? this.players.get(targetId)?.tracedCombat : undefined;
    if (defense?.origin.type === 'PARRY') {
      defense.resolved = true;
      trace.action('parrySuccess', this.tick, targetId, defense.origin, { targetId: attackerId, eventId });
    }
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
      combatMode: this.combatMode,
      players: Array.from(this.players, ([id, { player, lastProcessedSeq }]) => {
        let attack: PlayerSnapshot['attack'];
        if (isAttackPhase(player.state)) {
          const airIndex = AIR_COMBO.indexOf(player.currentAttackData);
          const air = airIndex >= 0;
          const stage = (air ? airIndex : BASIC_COMBO.indexOf(player.currentAttackData)) + 1;
          attack = { phase: player.state, air, stage };
        }
        return {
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
          attack,
          parry: isParryPhase(player.state) ? player.state : undefined,
          casting: player.state === 'SKILL_CAST' ? true : undefined,
          lastProcessedSeq,
        };
      }),
      projectiles: this.projectiles.map(({ id, ownerId, shot }) => ({
        id, ownerId, ...shot.pos, z: shot.z, angle: normalizeAngle(shot.angle), life: shot.lifeTimer,
      })),
      dummy: {
        id: this.dummyId, x: this.dummy.pos.x, y: this.dummy.pos.y, z: this.dummy.z,
        hp: this.dummy.hp, maxHp: this.dummy.maxHp,
        facingAngle: this.dummy.facingAngle,
        attack: this.dummy.hp > 0 && isAttackPhase(this.dummy.state) ?
          { phase: this.dummy.state, targetId: this.dummyTargetId } : undefined,
        ...(this.dummy.hp > 0 && this.dummy.groundSlamEffectTimer > 0 ?
          { groundSlam: this.dummy.groundSlamEffectTimer } : {}),
        state: this.dummy.hp === 0 ? 'DEFEATED' :
          this.dummy.state === 'AIRBORNE' || this.dummy.state === 'STAGGER' ? this.dummy.state : 'IDLE',
      },
    };
  }
}
