import { PROJECTILE_CONFIG } from './combat.ts';
import type { Dummy } from './Dummy.ts';
import { type Vec2 } from './math.ts';
import { type ArenaBounds } from './Player.ts';

export class Projectile {
  pos: Vec2;
  vel: Vec2;
  z: number;
  angle: number;
  radius: number = PROJECTILE_CONFIG.radius;
  damage: number;
  knockback: number;
  lifeTimer: number;
  alive: boolean = true;
  trail: Vec2[] = [];

  constructor(
    x: number,
    y: number,
    z: number,
    angle: number,
    speed: number,
    damage: number,
    knockback: number,
    duration: number = PROJECTILE_CONFIG.lifetime
  ) {
    this.pos = { x, y };
    this.z = z;
    this.angle = angle;
    this.vel = {
      x: Math.cos(angle) * speed,
      y: Math.sin(angle) * speed,
    };
    this.damage = damage;
    this.knockback = knockback;
    this.lifeTimer = duration;
  }

  update(dt: number, arena: ArenaBounds, dummy: Dummy, triggerHitStop?: (duration: number) => void, swept = false): number {
    const start = this.advance(dt, arena, !swept);
    if (!start) return 0;
    const time = this.contactTime(swept ? start : this.pos, dummy);
    if (time === undefined) return 0;
    this.stopAt(swept ? start : this.pos, time);
    const damage = this.damageDummy(dummy);
    triggerHitStop?.(0.025);
    return damage;
  }

  advance(dt: number, arena: ArenaBounds, keepTrail = false): Vec2 | undefined {
    if (!this.alive) return;

    const start = { x: this.pos.x, y: this.pos.y };
    if (keepTrail) {
      this.trail.push(start);
      if (this.trail.length > PROJECTILE_CONFIG.trailLength) this.trail.shift();
    }

    this.pos.x += this.vel.x * dt;
    this.pos.y += this.vel.y * dt;
    this.lifeTimer -= dt;

    if (
      this.lifeTimer <= 0 ||
      !Number.isFinite(this.lifeTimer) ||
      !Number.isFinite(this.z) ||
      !Number.isFinite(this.pos.x) ||
      !Number.isFinite(this.pos.y) ||
      this.pos.x < 0 ||
      this.pos.x > arena.width ||
      this.pos.y < 0 ||
      this.pos.y > arena.height
    ) {
      this.alive = false;
      return;
    }
    return start;
  }

  stopAt(start: Vec2, time: number) {
    this.pos = { x: start.x + (this.pos.x - start.x) * time, y: start.y + (this.pos.y - start.y) * time };
    this.alive = false;
  }

  damageDummy(dummy: Dummy) {
    const bonusMult = dummy.state === 'STAGGER' ? 1.5 : 1;
    return dummy.takeHit(Math.round(this.damage * bonusMult), this.knockback, this.angle, dummy.z > 0 ? 150 : 0);
  }

  contactTime(start: Vec2, target: Pick<Dummy, 'hp' | 'z' | 'pos' | 'radius'>): number | undefined {
    if (target.hp <= 0 || Math.abs(this.z - target.z) >= 65) return;
    const radius = this.radius + target.radius;
    const dx = this.pos.x - start.x;
    const dy = this.pos.y - start.y;
    const length = Math.hypot(dx, dy);
    const offsetX = target.pos.x - start.x;
    const offsetY = target.pos.y - start.y;
    if (offsetX ** 2 + offsetY ** 2 <= radius ** 2) return 0;
    if (length === 0) return;

    const ux = dx / length;
    const uy = dy / length;
    const along = offsetX * ux + offsetY * uy;
    const across = offsetX * uy - offsetY * ux;
    if (Math.abs(across) > radius) return;
    const entry = along - Math.sqrt(radius ** 2 - across ** 2);
    if (entry < 0 || entry > length) return;
    return entry / length;
  }
}
