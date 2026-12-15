import { CULTIVATION_QUIET_MS, isCultivationPosition, type CultivationPosition } from '../shared/cultivation.ts';
import { ADVANCED_SKILLS, CLASS_BINDINGS, MAX_CLASS_FLASHES, type AdvancedClass, type AdvancedSkill,
  type BoltKind, type ClassCombatView } from '../shared/classCombat.ts';
import { randomUUID } from 'node:crypto';
import { AIR_COMBO, BASIC_COMBO, DUMMY_ATTACK, isAttackPhase, isParryPhase } from '../shared/combat.ts';
import {
  ACTION_BUFFER_SECONDS, INPUT_TIMEOUT_MS, MAX_ACTIVE_PROJECTILES, MAX_PENDING_ACTIONS, MAX_PLAYERS,
  PVP_PARRY_STAGGER_SECONDS, WORLD_SIZE, type CombatMode,
} from '../shared/config.ts';
import { Enemy } from './Enemy.ts';
import { effectiveStats, requiredExperience, RPG_PROFILE, type CharacterProgress, type Progress } from '../shared/rpg.ts';
import { JADE_FOREST, TRAVEL_QUIET_MS, moveInWorld, obstacleTime, validWorldPosition, type EnemyDefinitionId, type WorldMap } from '../shared/worldMap.ts';
import { ITEMS, PICKUP_RADIUS, type GroundDrop, type Resource } from '../shared/items.ts';
import type { InventoryFailure } from '../shared/inventoryProtocol.ts';
import type { EffectiveStats } from '../shared/rpg.ts';
import { LOOT_RULES } from './characters/loot.ts';
import { withinInteraction, type TargetId } from '../shared/quests.ts';
import type { ArenaBounds } from '../shared/Player.ts';
import { Dummy } from '../shared/Dummy.ts';
import { normalizeAngle, type Vec2 } from '../shared/math.ts';
import { Player } from '../shared/Player.ts';
import { Projectile } from '../shared/Projectile.ts';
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
const MAX_COOLDOWN_OWNERS = MAX_PLAYERS * 2;

export interface DepartedCooldowns {
  dash: number; parry: number; sword: number;
  primary: number; signature: number; recovery: number; until: number;
}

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
  progress?: CharacterProgress;
  equipment?: Partial<EffectiveStats>;
  nextConsumableAt?: number;
  lastCombatAt?: number;
  nextResourceNotice: number;
  cooldownOwner?: string;
  advanced?: {
    classCode: AdvancedClass;
    primaryReady: number;
    skillReady: number;
    recoveryEnd: number;
    cast?: { skill: AdvancedSkill; at: number; aim: Vec2 };
  };
}

function playerSpawn(slot: number): Vec2 {
  return {
    x: WORLD_SIZE.width * (0.25 + (slot % SPAWN_COLUMNS) / (2 * (SPAWN_COLUMNS - 1))),
    y: WORLD_SIZE.height * (0.35 + Math.floor(slot / SPAWN_COLUMNS) / 25),
  };
}

interface WorldOptions {
  forest?: boolean;
  map?: WorldMap;
  sharedProjectiles?: () => number;
  sharedPlayers?: () => number;
  cooldowns?: Map<string, DepartedCooldowns>;
  onDefeat?: (playerId: string, generation: string, experience: bigint, definition: EnemyDefinitionId, position: Vec2) => void;
  onInsufficientMp?: (playerId: string) => void;
}

export class GameWorld {
  readonly bounds: ArenaBounds;
  private readonly enemies: Enemy[];
  private readonly options: WorldOptions;
  readonly map?: WorldMap;
  get forest() { return !!this.map; }
  get playerCount() { return this.players.size; }
  get projectileCount() { return this.projectiles.length; }
  private players = new Map<string, WorldPlayer>();
  private tick = 0;
  private elapsed = 0;
  private dummyId: string = randomUUID();
  private dummy = new Dummy(DUMMY_SPAWN.x, DUMMY_SPAWN.y, false);
  private dummyTargetId?: string;
  private dummyResetRemaining = 0;
  private nextCombatEventId = 0;
  private combatEvents: CombatEvent[] = [];
  private nextProjectileId = 0;
  private projectiles: { id: number; ownerId: string; shot: Projectile; origin?: ActionOrigin; kind?: BoltKind }[] = [];
  private formations = new Map<string, { position: Vec2; until: number }>();
  private departedCooldowns = new Map<string, DepartedCooldowns>();
  private classFlashes: { kind: 'sigil' | 'explosion'; position: Vec2; until: number }[] = [];
  private readonly metrics?: ServerMetrics;
  private readonly trace?: LatencyTrace;
  readonly combatMode: CombatMode;
  private readonly onDamage?: (attackerId: string, targetId: string) => void;

  constructor(combatMode: CombatMode = 'PVE', metrics?: ServerMetrics, trace?: LatencyTrace,
    onDamage?: (attackerId: string, targetId: string) => void, options: WorldOptions = {}) {
    this.options = options;
    this.map = options.map ?? (options.forest ? JADE_FOREST : undefined);
    if (options.cooldowns) this.departedCooldowns = options.cooldowns;
    this.bounds = this.map ? { width: this.map.width, height: this.map.height,
      resolveMovement: (pos, delta, radius) => moveInWorld(this.map!, pos, delta, radius) } : WORLD_SIZE;
    this.enemies = this.map?.enemies.map(spawn => new Enemy(spawn, this.map)) ?? [];
    this.combatMode = this.forest ? 'PVE' : combatMode;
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
      players: this.players.size, livingDummies: Number(!this.map && this.dummy.hp > 0), enemies: this.enemies.length, formations: this.formations.size,
      projectiles: this.projectiles.length, pendingActions, bufferedActions, queuedEvents: this.combatEvents.length,
    };
  }

  spawn(id: string, position?: Readonly<Vec2>, progress?: CharacterProgress, equipment?: Partial<EffectiveStats>,
    characterId?: string): boolean {
    if (this.players.has(id)) return false;
    const classCode = progress?.classCode;
    const advanced = classCode && classCode !== 'SWORD_CULTIVATOR' ? classCode : undefined;
    if (advanced && !this.forest) return false;
    const cooldownOwner = this.forest ? characterId : undefined;
    const previous = cooldownOwner ? this.departedCooldowns.get(cooldownOwner) : undefined;
    if (cooldownOwner && !previous && this.departedCooldowns.size + (this.options.sharedPlayers?.() ?? this.players.size) >= MAX_COOLDOWN_OWNERS) return false;
    const slot = this.availableSlot();
    if (slot >= MAX_PLAYERS) return false;

    const { x, y } = this.forest && position && !validWorldPosition(this.map!, position)
      ? this.spawnPosition(slot) : position ?? this.spawnPosition(slot);
    const player = new Player(x, y);
    if (cooldownOwner && previous) {
      player.dashCooldownTimer = Math.max(0, previous.dash - this.elapsed);
      player.parryCooldownTimer = Math.max(0, previous.parry - this.elapsed);
      player.skill2CooldownTimer = Math.max(0, previous.sword - this.elapsed);
      this.departedCooldowns.delete(cooldownOwner);
    }
    if (progress && this.forest) progress = { ...progress, effective: this.deriveStats(progress, equipment) };
    if (progress) this.applyStats(player, progress, true);
    this.players.set(id, {
      player,
      progress,
      equipment: this.forest ? equipment : undefined,
      nextResourceNotice: 0,
      cooldownOwner,
      advanced: advanced ? { classCode: advanced, primaryReady: previous?.primary ?? 0,
        skillReady: previous?.signature ?? 0, recoveryEnd: previous?.recovery ?? 0 } : undefined,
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

  private availableSlot() {
    const occupied = new Set(Array.from(this.players.values(), entry => entry.spawnSlot));
    let slot = 0;
    while (occupied.has(slot)) slot++;
    return slot;
  }

  canTravel(id: string, portal: Vec2, radius: number, now: number) {
    const entry = this.players.get(id);
    if (!entry || !this.map) return false;
    const { player, advanced } = entry;
    return player.hp > 0 && player.z <= 1 && (player.state === 'IDLE' || player.state === 'MOVE') &&
      !entry.actions.length && !player.bufferedAction && !advanced?.cast && (advanced?.recoveryEnd ?? 0) <= this.elapsed &&
      !this.projectiles.some(shot => shot.ownerId === id) && !this.formations.has(id) &&
      now - (entry.lastCombatAt ?? -Infinity) >= TRAVEL_QUIET_MS &&
      Math.hypot(player.pos.x - portal.x, player.pos.y - portal.y) <= radius &&
      obstacleTime(this.map, player.pos, portal) === Infinity;
  }

  transfer(id: string, destination: GameWorld, arrival: Vec2) {
    const entry = this.players.get(id);
    if (!entry || !destination.map || destination === this || destination.players.has(id) ||
        !validWorldPosition(destination.map, arrival)) return false;
    const slot = destination.availableSlot();
    if (slot >= MAX_PLAYERS) return false;

    this.revokeController(id);
    this.players.delete(id);
    entry.player.pos = { ...arrival };
    entry.spawnSlot = slot;
    if (entry.advanced) {
      const offset = destination.elapsed - this.elapsed;
      entry.advanced.primaryReady += offset;
      entry.advanced.skillReady += offset;
      entry.advanced.recoveryEnd += offset;
    }
    destination.players.set(id, entry);
    return true;
  }

  private spawnPosition(slot: number) {
    if (!this.forest) return playerSpawn(slot);
    return { x: this.map!.spawn.x + (slot % SPAWN_COLUMNS - 3.5) * 8,
      y: this.map!.spawn.y + (Math.floor(slot / SPAWN_COLUMNS) - 3.5) * 8 };
  }

  private applyStats(player: Player, progress: CharacterProgress, refill: boolean) {
    const stats = progress.effective;
    player.maxHp = stats.maxHp;
    player.maxMp = stats.maxMp;
    player.maxSpeed = stats.moveSpeed;
    player.hp = refill ? player.maxHp : Math.min(player.hp, player.maxHp);
    player.mp = refill ? player.maxMp : Math.min(player.mp, player.maxMp);
  }

  progression(id: string) { return this.players.get(id)?.progress; }

  private deriveStats(progress: CharacterProgress, equipment?: Partial<EffectiveStats>) {
    const position = { realm: progress.realmCode, stage: progress.realmStage };
    return effectiveStats(progress.base, progress.level, equipment,
      this.forest && isCultivationPosition(position) ? position : undefined);
  }

  updateProgress(id: string, progress: Progress) {
    const entry = this.players.get(id);
    if (!entry?.progress) return;
    entry.progress = { ...entry.progress, ...progress,
      nextLevelExp: requiredExperience(progress.level)?.toString() ?? null,
      effective: this.deriveStats({ ...entry.progress, ...progress }, entry.equipment) };
    this.applyStats(entry.player, entry.progress, false);
    return entry.progress;
  }

  updateEquipment(id: string, equipment: Partial<EffectiveStats>) {
    const entry = this.players.get(id);
    if (!this.forest || !entry?.progress) return;
    entry.equipment = equipment;
    return this.updateProgress(id, entry.progress);
  }

  updateCultivation(id: string, position: CultivationPosition, name: string) {
    const entry = this.players.get(id);
    if (!this.forest || !entry?.progress) return;
    entry.progress = { ...entry.progress, realm: name, realmCode: position.realm, realmStage: position.stage };
    return this.updateProgress(id, entry.progress);
  }

  canCultivate(id: string) {
    const entry = this.players.get(id);
    return !!entry && !entry.advanced?.cast && (entry.advanced?.recoveryEnd ?? 0) <= this.elapsed && this.canInteract(id, 'spirit-altar') &&
      (entry.player.state === 'IDLE' || entry.player.state === 'MOVE') &&
      performance.now() - (entry.lastCombatAt ?? -Infinity) >= CULTIVATION_QUIET_MS;
  }

  canManageInventory(id: string) { return this.forest && (this.players.get(id)?.player.hp ?? 0) > 0; }

  canPickup(id: string, drop: GroundDrop) {
    const player = this.players.get(id)?.player;
    return !!this.map && (drop.mapId ?? JADE_FOREST.id) === this.map.id && !!player && player.hp > 0 && player.z <= 24 &&
      Math.hypot(player.pos.x - drop.x, player.pos.y - drop.y) <= PICKUP_RADIUS &&
      obstacleTime(this.map!, player.pos, drop) === Infinity;
  }

  prepareConsumable(id: string, resource: Resource): InventoryFailure | (() => void) {
    const entry = this.players.get(id);
    const player = entry?.player;
    if (!this.forest || !entry || !player || !player.hp) return 'DENIED';
    if ((entry.nextConsumableAt ?? 0) > performance.now()) return 'COOLDOWN';
    const points = resource === 'HP' ? 'hp' : 'mp';
    const max = resource === 'HP' ? 'maxHp' : 'maxMp';
    if (player[points] >= player[max]) return 'FULL_RESOURCE';
    const pill = resource === 'HP' ? ITEMS.HOI_SINH_DAN : ITEMS.HOI_LINH_DAN;
    return () => {
      if (this.players.get(id) !== entry || entry.player !== player || !player.hp) return;
      entry.nextConsumableAt = performance.now() + LOOT_RULES.consumableCooldownMs;
      player[points] = Math.min(player[max], player[points] + pill.effect!.amount);
    };
  }

  canInteract(id: string, target: TargetId) {
    const player = this.players.get(id)?.player;
    return !!this.map && !!player && withinInteraction(this.map.code, target,
      { ...player.pos, hp: player.hp, z: player.z });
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
    this.clearClassEffects(id, entry);
    if (this.forest) {
      if (isAttackPhase(entry.player.state) || entry.player.state === 'SKILL_CAST') entry.player.state = 'IDLE';
      this.projectiles = this.projectiles.filter(shot => shot.ownerId !== id);
    }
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
    if (entry) {
      this.clearClassEffects(id, entry);
      if (entry.cooldownOwner) {
        const { player, advanced } = entry;
        const dash = this.elapsed + player.dashCooldownTimer;
        const parry = this.elapsed + player.parryCooldownTimer;
        const sword = this.elapsed + player.skill2CooldownTimer;
        const primary = advanced?.primaryReady ?? 0;
        const signature = advanced?.skillReady ?? 0;
        const recovery = advanced?.recoveryEnd ?? 0;
        const until = Math.max(dash, parry, sword, primary, signature, recovery);
        if (until > this.elapsed) this.departedCooldowns.set(entry.cooldownOwner, { dash, parry, sword, primary, signature, recovery, until });
      }
    }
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
      if (this.map?.combat === 'SAFE' && action.type !== 'JUMP' && action.type !== 'DASH') return;
      if (entry.actions.length === MAX_PENDING_ACTIONS) {
        const dropped = entry.actions.shift()!;
        this.trace?.action('replaced', this.tick, id, dropped);
        if (counts) counts.actionsDropped++;
      }
      if (counts) counts.actionsAccepted++;
      const pending = {
        ...action, seq: input.seq, receivedAt: now,
        aim: { x: input.aim.x * this.bounds.width, y: input.aim.y * this.bounds.height },
      };
      entry.actions.push(pending);
      this.trace?.action('accepted', this.tick, id, pending);
    }
  }

  step(dt: number, now: number) {
    this.tick++;
    this.elapsed += dt;
    for (const [owner, cooldown] of this.departedCooldowns) if (cooldown.until <= this.elapsed + 1e-9) this.departedCooldowns.delete(owner);
    for (const [id, field] of this.formations) if (field.until <= this.elapsed + 1e-9) this.formations.delete(id);
    while (this.classFlashes[0] && this.classFlashes[0].until <= this.elapsed + 1e-9) this.classFlashes.shift();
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
        if (this.forest) {
          player.dashCooldownTimer = Math.max(0, player.dashCooldownTimer - dt);
          player.parryCooldownTimer = Math.max(0, player.parryCooldownTimer - dt);
          player.skill2CooldownTimer = Math.max(0, player.skill2CooldownTimer - dt);
        }
        entry.resetRemaining -= dt;
        if (entry.resetRemaining <= 1e-9) {
          if (pvp) respawning.push(entry);
          else this.respawn(entry);
        }
        continue;
      }
      if (entry.progress) player.mp = Math.min(player.maxMp, player.mp + RPG_PROFILE.mpPerSecond * dt);
      if (!input && !entry.neutral) {
        if (player.state === 'STAGGER') player.updateMovement(dt, ZERO_MOVE, player.pos, this.bounds);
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
      if (action && action.type !== 'DASH' && action.type !== 'JUMP') entry.lastCombatAt = now;
      if (action) {
        if (entry.advanced && (action.type === 'ATTACK' || action.type === 'SKILL_2')) {
          this.beginClassCast(id, entry, action.type, action.aim, now);
        } else {
          if (trace && entry.bufferedAction && player.bufferedAction) {
            trace.action('replaced', this.tick, id, entry.bufferedAction);
          }
          player.queueAction(action.type);
          entry.bufferedAction = action;
          trace?.action('buffered', this.tick, id, action);
        }
      }

      const previousState = player.state;
      const buffered = player.bufferedAction ? entry.bufferedAction : undefined;
      let executed = false;
      const aim = input ? {
        x: input.aim.x * this.bounds.width,
        y: input.aim.y * this.bounds.height,
      } : player.pos;
      player.updateMovement(dt, fresh ? input.move : ZERO_MOVE, aim, this.bounds, {
        canStartVolley: this.forest && entry.progress ? () => {
          if (player.mp >= RPG_PROFILE.swordVolleyCost) return true;
          if (now >= entry.nextResourceNotice) {
            this.options.onInsufficientMp?.(id);
            entry.nextResourceNotice = now + 1000;
          }
          return false;
        } : undefined,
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
          if (this.forest) this.hitEnemy(id, entry);
          else if (pvp) {
            if (!player.hasHitCurrentSwing) activeSwings.push(id);
          } else {
            player.hitDummy(this.dummy, (damage) => this.recordHit(id, this.dummyId, damage, this.dummy.pos));
          }
        },
        spawnVolley: (...shots) => {
          const cast = entry.tracedCombat;
          const origin = cast?.origin.type === 'SKILL_2' ? cast.origin : undefined;
          if ((this.options.sharedProjectiles?.() ?? this.projectileCount) + shots.length > MAX_ACTIVE_PROJECTILES) {
            if (counts) counts.projectileCapRejections++;
            return;
          }
          if (this.forest && entry.progress) player.mp = Math.max(0, player.mp - RPG_PROFILE.swordVolleyCost);
          if (cast && origin) cast.resolved = true;
          for (const shot of shots) {
            const projectileId = this.nextProjectileId++;
            this.projectiles.push({ id: projectileId, ownerId: id, shot, origin });
            if (trace && origin) trace.action('spawned', this.tick, id, origin, { projectileId });
          }
          metrics?.observe('projectilesAtSpawn', this.projectiles.length);
        },
      });
      if (entry.advanced) this.commitClassCast(id, entry);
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

    if (this.map?.combat === 'PVE') {
      const targets = Array.from(this.players, ([id, entry]) => [id, entry.player] as const);
      for (const enemy of this.enemies) enemy.step(dt, targets, ([id, player]) => this.enemyAttack(enemy, id, player));
    } else if (!this.map && this.dummy.hp > 0) this.updateDummy(dt);
    // Match offline ordering: new shots move on their spawn tick, newest first, after Dummy.
    const projectileStart = metrics && this.projectiles.length ? performance.now() : undefined;
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const { id, ownerId, shot, origin, kind } = this.projectiles[i];
      if (kind) this.stepSpell(dt, id, ownerId, shot, kind);
      else if (this.forest) this.hitEnemyProjectile(dt, id, ownerId, shot, origin);
      else if (pvp) this.resolveProjectile(dt, id, ownerId, shot, origin);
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
    if (this.forest || this.dummy.hp > 0) return;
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
    const { x, y } = this.spawnPosition(entry.spawnSlot);
    const old = entry.player;
    entry.player = new Player(x, y);
    if (this.forest) {
      entry.player.dashCooldownTimer = old.dashCooldownTimer;
      entry.player.parryCooldownTimer = old.parryCooldownTimer;
      entry.player.skill2CooldownTimer = old.skill2CooldownTimer;
    }
    if (entry.progress) this.applyStats(entry.player, entry.progress, true);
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

  private hitEnemy(id: string, entry: WorldPlayer) {
    const { player } = entry;
    if (entry.neutral) return;
    let target: Enemy | undefined;
    let closest = Infinity;
    for (const enemy of this.enemies) {
      const gap = Math.hypot(player.pos.x - enemy.pos.x, player.pos.y - enemy.pos.y);
      if (gap >= closest || !player.canContact(enemy) || obstacleTime(this.map!, player.pos, enemy.pos) < Infinity) continue;
      closest = gap;
      target = enemy;
    }
    if (!target) return;
    player.hasHitCurrentSwing = true;
    player.sustainAerialHit();
    const damage = this.damageEnemy(id, target, player.currentAttackData.damage);
    this.recordHit(id, target.id, damage, target.pos);
  }

  private hitEnemyProjectile(dt: number, id: number, ownerId: string, shot: Projectile, origin?: ActionOrigin) {
    const start = shot.advance(dt, this.bounds);
    if (!start) return;
    let time = obstacleTime(this.map!, start, shot.pos);
    let target: Enemy | undefined;
    for (const enemy of this.enemies) {
      const contact = shot.contactTime(start, enemy);
      if (contact === undefined || contact >= time) continue;
      time = contact;
      target = enemy;
    }
    if (time === Infinity) return;
    shot.stopAt(start, time);
    if (target) {
      const damage = this.damageEnemy(ownerId, target, shot.damage);
      this.recordProjectileHit(id, ownerId, target.id, shot, damage, origin);
    }
  }

  private clearClassEffects(id: string, entry: WorldPlayer) {
    if (!entry.advanced) return;
    entry.advanced.cast = undefined;
    this.formations.delete(id);
  }

  private inFormation(id: string, player: Player) {
    const field = this.formations.get(id);
    return !!field && player.hp > 0 && Math.hypot(player.pos.x - field.position.x, player.pos.y - field.position.y) <= ADVANCED_SKILLS.HO_LINH_TRAN.range;
  }

  private classCastAllowed(entry: WorldPlayer) {
    const { player } = entry;
    return !entry.neutral && player.hp > 0 && player.z <= 24 && (player.state === 'IDLE' || player.state === 'MOVE');
  }

  private beginClassCast(id: string, entry: WorldPlayer, binding: 'ATTACK' | 'SKILL_2', aim: Vec2, now: number) {
    const combat = entry.advanced!;
    const skill = CLASS_BINDINGS[combat.classCode][binding];
    const definition = ADVANCED_SKILLS[skill];
    const gate = binding === 'ATTACK' ? combat.primaryReady : combat.skillReady;
    if (!this.classCastAllowed(entry) || combat.cast || Math.max(combat.recoveryEnd, gate) > this.elapsed + 1e-9) return;
    if (entry.player.mp < definition.mp) {
      if (now >= entry.nextResourceNotice) {
        this.options.onInsufficientMp?.(id);
        entry.nextResourceNotice = now + 1000;
      }
      return;
    }
    combat.cast = { skill, aim, at: this.elapsed + definition.startup };
  }

  private commitClassCast(id: string, entry: WorldPlayer) {
    const combat = entry.advanced!;
    const cast = combat.cast;
    if (!cast) return;
    if (!this.classCastAllowed(entry)) { combat.cast = undefined; return; }
    if (cast.at > this.elapsed + 1e-9) return;
    combat.cast = undefined;
    const definition = ADVANCED_SKILLS[cast.skill];
    const { player } = entry;
    if (player.mp < definition.mp) return;
    const dx = cast.aim.x - player.pos.x;
    const dy = cast.aim.y - player.pos.y;
    const angle = dx || dy ? Math.atan2(dy, dx) : player.facingAngle;
    switch (definition.kind) {
      case 'bolt':
      case 'blast': {
        if ((this.options.sharedProjectiles?.() ?? this.projectileCount) >= MAX_ACTIVE_PROJECTILES) {
          if (this.metrics) this.metrics.counts.projectileCapRejections++;
          return;
        }
        const shot = new Projectile(player.pos.x, player.pos.y, player.z, angle, definition.speed, definition.damage, 0,
          definition.range / definition.speed);
        shot.radius = definition.radius;
        this.projectiles.push({ id: this.nextProjectileId++, ownerId: id, shot, kind: definition.kind });
        this.metrics?.observe('projectilesAtSpawn', this.projectiles.length);
        break;
      }
      case 'sigil': {
        let closest = Infinity;
        let target: Enemy | undefined;
        for (const enemy of this.enemies) {
          if (!enemy.hp) continue;
          const x = enemy.pos.x - player.pos.x;
          const y = enemy.pos.y - player.pos.y;
          const gap = Math.hypot(x, y);
          if (gap >= closest || gap > definition.range + enemy.radius ||
              Math.abs(normalizeAngle(Math.atan2(y, x) - angle)) > Math.PI * 65 / 180 ||
              obstacleTime(this.map!, player.pos, enemy.pos) !== Infinity) continue;
          target = enemy;
          closest = gap;
        }
        const center = target?.pos ?? { x: player.pos.x + Math.cos(angle) * 52, y: player.pos.y + Math.sin(angle) * 52 };
        this.flashClass('sigil', center);
        if (target) this.recordHit(id, target.id, this.damageEnemy(id, target, definition.damage), center);
        break;
      }
      case 'ward':
        if (this.formations.has(id) || this.formations.size >= MAX_PLAYERS || !validWorldPosition(this.map!, player.pos)) return;
        this.formations.set(id, { position: { ...player.pos }, until: this.elapsed + definition.duration });
        break;
    }
    player.mp -= definition.mp;
    combat.recoveryEnd = this.elapsed + definition.recovery;
    if (definition.binding === 'ATTACK') combat.primaryReady = this.elapsed + definition.cooldown - definition.startup;
    else combat.skillReady = this.elapsed + definition.cooldown;
  }

  private flashClass(kind: 'sigil' | 'explosion', position: Vec2) {
    if (position.x < 0 || position.y < 0 || position.x > this.bounds.width || position.y > this.bounds.height) return;
    if (this.classFlashes.length === MAX_CLASS_FLASHES) this.classFlashes.shift();
    this.classFlashes.push({ kind, position: { ...position }, until: this.elapsed + .28 });
  }

  private stepSpell(dt: number, id: number, ownerId: string, shot: Projectile, kind: BoltKind) {
    const start = { ...shot.pos };
    const elapsed = Math.min(dt, shot.lifeTimer);
    const dx = shot.vel.x * elapsed;
    const dy = shot.vel.y * elapsed;
    const limit = Math.min(1,
      dx > 0 ? (this.bounds.width - shot.radius - start.x) / dx : dx < 0 ? (shot.radius - start.x) / dx : 1,
      dy > 0 ? (this.bounds.height - shot.radius - start.y) / dy : dy < 0 ? (shot.radius - start.y) / dy : 1);
    if (limit <= 0) { shot.alive = false; return; }
    shot.pos = { x: start.x + dx * limit, y: start.y + dy * limit };
    let time = obstacleTime(this.map!, start, shot.pos, shot.radius);
    let target: Enemy | undefined;
    for (const enemy of this.enemies) {
      const contact = shot.contactTime(start, enemy);
      if (contact === undefined || contact >= time) continue;
      time = contact;
      target = enemy;
    }
    shot.lifeTimer = Math.max(0, shot.lifeTimer - elapsed);
    if (time === Infinity) { shot.alive = limit === 1 && shot.lifeTimer > 1e-9; return; }
    shot.stopAt(start, time);
    if (!target) return;
    if (kind === 'bolt') {
      this.recordProjectileHit(id, ownerId, target.id, shot, this.damageEnemy(ownerId, target, shot.damage));
      return;
    }
    const blast = ADVANCED_SKILLS.HUYEN_LINH_BAO;
    this.flashClass('explosion', shot.pos);
    for (const enemy of this.enemies) {
      if (!enemy.hp || (enemy !== target && (Math.hypot(enemy.pos.x - shot.pos.x, enemy.pos.y - shot.pos.y) > blast.explosionRadius ||
          obstacleTime(this.map!, shot.pos, enemy.pos) !== Infinity))) continue;
      const damage = this.damageEnemy(ownerId, enemy, shot.damage);
      this.recordProjectileHit(id, ownerId, enemy.id, shot, damage);
      if (damage) enemy.slow(blast.slow, blast.slowSeconds);
    }
  }

  private classCombatView(): ClassCombatView | undefined {
    const players: ClassCombatView['players'] = [];
    const ms = (until: number) => Math.max(0, Math.ceil((until - this.elapsed) * 1000 - 1e-6));
    for (const [ownerId, { advanced, player }] of this.players) {
      players.push({ ownerId, classCode: advanced?.classCode ?? 'SWORD_CULTIVATOR',
        primaryMs: advanced ? ms(advanced.primaryReady) : 0,
        skillMs: advanced ? ms(advanced.skillReady) : Math.ceil(player.skill2CooldownTimer * 1000),
        shielded: this.inFormation(ownerId, player) });
    }
    if (!players.length && !this.classFlashes.length) return;
    return { players, bolts: this.projectiles.flatMap(({ id, kind }) => kind ? [{ id, kind }] : []),
      fields: Array.from(this.formations, ([ownerId, { position, until }]) => ({ ownerId, ...position, remainingMs: ms(until) })),
      flashes: this.classFlashes.map(({ kind, position, until }) => ({ kind, ...position, remainingMs: ms(until) })),
    };
  }

  private damageEnemy(id: string, target: Enemy, baseDamage: number) {
    const entry = this.players.get(id);
    if (!entry || entry.neutral) return 0;
    // Apply RPG modifiers only to Forest encounters.
    const progress = entry.progress;
    const attackBonus = (progress?.effective.attack ?? 10) - 10;
    const critical = progress && Math.random() < progress.base.criticalRate ? progress.base.criticalDamage : 1;
    const damage = target.hit(Math.max(1, baseDamage + attackBonus) * critical);
    if (damage > 0 && target.hp === 0) this.options.onDefeat?.(id, target.generation, target.definition.experience, target.spawn.definition, target.pos);
    return damage;
  }

  private enemyAttack(enemy: Enemy, id: string, player: Player) {
    const entry = this.players.get(id)!;
    entry.lastCombatAt = performance.now();
    const defense = entry.progress?.effective.defense ?? 5;
    const before = player.hp;
    const angle = Math.atan2(player.pos.y - enemy.pos.y, player.pos.x - enemy.pos.x);
    const raw = Math.max(1, enemy.definition.attack - defense);
    const incoming = this.inFormation(id, player) ? Math.max(1, Math.round(raw * (1 - ADVANCED_SKILLS.HO_LINH_TRAN.mitigation))) : raw;
    const result = player.receiveMeleeHit(incoming, 140, angle, () => {}, false);
    if (result === 'PARRIED') this.recordEvent({ type: 'PARRY_SUCCESS', attackerId: enemy.id, targetId: id, ...enemy.pos });
    if (result !== 'HIT') return;
    if (entry.advanced) entry.advanced.cast = undefined;
    this.recordHit(enemy.id, id, before - player.hp, player.pos);
    if (!player.hp) this.defeatPlayer(id, entry);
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
    this.clearClassEffects(id, entry);
    if (entry.advanced) this.projectiles = this.projectiles.filter(shot => shot.ownerId !== id || !shot.kind);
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
    if (event.type !== 'PARRY_SUCCESS' && event.damage > 0) {
      if (this.forest) {
        const now = performance.now();
        const attacker = this.players.get(event.attackerId);
        const target = this.players.get(event.targetId);
        if (attacker) attacker.lastCombatAt = now;
        if (target) target.lastCombatAt = now;
      }
      this.onDamage?.(event.attackerId, event.targetId);
    }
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
      players: Array.from(this.players, ([id, { player, lastProcessedSeq, progress, advanced }]) => {
        let attack: PlayerSnapshot['attack'];
        if (isAttackPhase(player.state)) {
          const airIndex = AIR_COMBO.indexOf(player.currentAttackData);
          const air = airIndex >= 0;
          const stage = (air ? airIndex : BASIC_COMBO.indexOf(player.currentAttackData)) + 1;
          attack = { phase: player.state, air, stage };
        }
        return {
          id,
          ...(progress ? { rpg: { level: progress.level, mp: Math.floor(player.mp), maxMp: player.maxMp } } : {}),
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
          casting: player.state === 'SKILL_CAST' || advanced?.cast ? true : undefined,
          lastProcessedSeq,
        };
      }),
      projectiles: this.projectiles.map(({ id, ownerId, shot }) => ({
        id, ownerId, ...shot.pos, z: shot.z, angle: normalizeAngle(shot.angle), life: shot.lifeTimer,
      })),
      ...(this.forest ? { classCombat: this.classCombatView() } : {}),
      ...(this.forest ? { enemies: this.enemies.map(enemy => enemy.snapshot()) } : { dummy: {
        id: this.dummyId, x: this.dummy.pos.x, y: this.dummy.pos.y, z: this.dummy.z,
        hp: this.dummy.hp, maxHp: this.dummy.maxHp,
        facingAngle: this.dummy.facingAngle,
        attack: this.dummy.hp > 0 && isAttackPhase(this.dummy.state) ?
          { phase: this.dummy.state, targetId: this.dummyTargetId } : undefined,
        ...(this.dummy.hp > 0 && this.dummy.groundSlamEffectTimer > 0 ?
          { groundSlam: this.dummy.groundSlamEffectTimer } : {}),
        state: this.dummy.hp === 0 ? 'DEFEATED' :
          this.dummy.state === 'AIRBORNE' || this.dummy.state === 'STAGGER' ? this.dummy.state : 'IDLE',
      } }),
    };
  }
}
