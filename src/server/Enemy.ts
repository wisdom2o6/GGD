import { randomUUID } from 'node:crypto';
import { normalize, type Vec2 } from '../shared/math.ts';
import { ENEMY_DEFINITIONS, JADE_FOREST, RUIN_COMBAT, moveInWorld, obstacleTime, type WorldMap } from '../shared/worldMap.ts';
import type { EnemySnapshot } from '../shared/protocol.ts';
import type { Player } from '../shared/Player.ts';

type Target = readonly [id: string, player: Player];
const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

export class Enemy {
  readonly id = randomUUID();
  generation = randomUUID();
  pos: Vec2;
  readonly z = 0;
  readonly definition;
  hp: number;
  state: EnemySnapshot['state'] = 'IDLE';
  private warning?: { kind: 'melee' | 'shockwave'; radius: number };
  private attackCount = 0;
  private cooldown = 0;
  private remaining = 0;
  private blocked = 0;
  private slowRemaining = 0;
  private slowFactor = 0;

  private readonly map: WorldMap;
  readonly spawn: (typeof JADE_FOREST.enemies)[number];

  constructor(spawn: (typeof JADE_FOREST.enemies)[number], map: WorldMap = JADE_FOREST) {
    this.spawn = spawn;
    this.map = map;
    this.definition = ENEMY_DEFINITIONS[spawn.definition];
    this.pos = { x: spawn.x, y: spawn.y };
    this.hp = this.definition.maxHp;
  }

  get phase() {
    if (this.spawn.definition !== 'RUIN_BOSS') return undefined;
    const fraction = this.hp / this.definition.maxHp;
    return fraction > RUIN_COMBAT.boss.firstThreshold ? 1 : fraction > RUIN_COMBAT.boss.secondThreshold ? 2 : 3;
  }

  get radius() { return this.definition.radius; }
  get slowMs() { return Math.ceil(this.slowRemaining * 1000); }

  slow(factor: number, seconds: number) {
    if (!this.hp) return;
    this.slowFactor = factor;
    this.slowRemaining = seconds;
  }

  hit(raw: number) {
    if (!this.hp) return 0;
    const damage = Math.min(this.hp, Math.max(1, Math.round(raw - this.definition.defense)));
    this.hp -= damage;
    if (!this.hp) {
      this.state = 'DEFEATED';
      this.warning = undefined;
      this.remaining = this.definition.respawn;
    }
    return damage;
  }

  private moveToward(target: Vec2, dt: number) {
    const vector = normalize({ x: target.x - this.pos.x, y: target.y - this.pos.y });
    const speed = Math.min(distance(this.pos, target), this.definition.speed * dt * (1 - this.slowFactor));
    const next = moveInWorld(this.map, this.pos, { x: vector.x * speed, y: vector.y * speed }, this.radius);
    this.blocked = distance(next, this.pos) < 0.01 ? this.blocked + dt : 0;
    this.pos = next;
  }

  step(dt: number, targets: Iterable<Target>, attack: (target: Target) => void) {
    const rules = this.definition;
    this.slowRemaining = Math.max(0, this.slowRemaining - dt);
    if (this.slowRemaining <= 1e-9 || !this.hp) {
      this.slowRemaining = this.slowFactor = 0;
    }
    if (!this.hp) {
      this.remaining -= dt;
      if (this.remaining <= 0) {
        this.generation = randomUUID();
        this.pos = { x: this.spawn.x, y: this.spawn.y };
        this.hp = rules.maxHp;
        this.cooldown = this.blocked = this.attackCount = 0;
        this.state = 'IDLE';
      } else if (this.remaining <= rules.respawn - 1) this.state = 'RESPAWNING';
      return;
    }
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.state === 'RETURN') {
      this.moveToward(this.spawn, dt);
      if (distance(this.pos, this.spawn) < 1 || this.blocked >= 1.5) {
        this.pos = { x: this.spawn.x, y: this.spawn.y };
        this.blocked = 0;
        this.state = 'IDLE';
      }
      return;
    }
    const boss = this.phase;
    const elite = this.spawn.definition === 'RUIN_ELITE';
    const timing = boss ? RUIN_COMBAT.boss : RUIN_COMBAT.elite;
    if ((boss || elite) && (this.warning || this.state === 'ATTACK' || this.state === 'RECOVERY')) {
      this.remaining -= dt;
      if (this.remaining > 1e-9) return;
      if (this.warning) {
        const { radius } = this.warning;
        this.warning = undefined;
        this.state = 'ATTACK';
        this.remaining = timing.active;
        for (const target of targets) {
          const p = target[1];
          if (p.hp > 0 && p.z < 45 && distance(this.pos, p.pos) <= radius &&
              distance(this.spawn, p.pos) <= rules.leash &&
              obstacleTime(this.map, this.pos, p.pos) === Infinity) attack(target);
        }
        return;
      }
      if (this.state === 'ATTACK') {
        this.state = 'RECOVERY';
        this.remaining = timing.recovery;
        return;
      }
      this.state = 'IDLE';
    }
    const shockwave = boss !== undefined && boss >= 2 && this.attackCount % 2 === 1;
    let nearest: Target | undefined;
    let nearestDistance = Infinity;
    for (const target of targets) {
      const p = target[1];
      const gap = distance(this.pos, p.pos);
      if (!p.hp || gap > rules.aggro || gap >= nearestDistance || distance(this.spawn, p.pos) > rules.leash ||
          obstacleTime(this.map, this.pos, p.pos) < Infinity) continue;
      nearest = target;
      nearestDistance = gap;
    }
    if (!nearest || distance(this.pos, this.spawn) >= rules.leash || this.blocked >= 0.75) {
      this.state = distance(this.pos, this.spawn) < 1 ? 'IDLE' : 'RETURN';
      this.blocked = 0;
    } else if (nearestDistance <= (shockwave ? RUIN_COMBAT.boss.shockwaveRadius : rules.range + nearest[1].radius) && nearest[1].z < 45) {
      if (!boss && !elite) this.state = 'ATTACK';
      if (this.cooldown === 0) {
        this.cooldown = boss === 3 ? RUIN_COMBAT.boss.frenzyCooldown : rules.cooldown;
        if (boss || elite) {
          this.attackCount++;
          this.state = 'PREPARE';
          this.remaining = timing.preparation;
          this.warning = { kind: shockwave ? 'shockwave' : 'melee',
            radius: boss ? (shockwave ? RUIN_COMBAT.boss.shockwaveRadius : RUIN_COMBAT.boss.meleeRadius) : RUIN_COMBAT.elite.radius };
        } else attack(nearest);
      }
    } else {
      this.state = 'CHASE';
      this.moveToward(nearest[1].pos, dt);
    }
  }

  snapshot(): EnemySnapshot {
    return { id: this.id, generation: this.generation, definition: this.spawn.definition,
      ...this.pos, hp: this.hp, maxHp: this.definition.maxHp, state: this.state,
      ...(this.phase ? { phase: this.phase } : {}),
      ...(this.warning ? { warning: { ...this.warning, remainingMs: Math.ceil(this.remaining * 1000) } } : {}),
      ...(this.slowMs ? { slowMs: this.slowMs } : {}) };
  }
}
