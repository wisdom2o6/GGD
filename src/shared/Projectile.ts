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
    if (!this.alive) return 0;

    const start = { x: this.pos.x, y: this.pos.y };
    if (!swept) {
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
      return 0;
    }

    // Kiểm tra va chạm với Dummy (xét cả độ cao trục Z)
    if (dummy.hp <= 0 || Math.abs(this.z - dummy.z) >= 65) return 0;
    const radius = this.radius + dummy.radius;
    const impact = swept ? this.findImpact(start, dummy.pos, radius) :
      Math.hypot(dummy.pos.x - this.pos.x, dummy.pos.y - this.pos.y) <= radius ? this.pos : undefined;
    if (!impact) return 0;

    this.pos = impact;
    const bonusMult = dummy.state === 'STAGGER' ? 1.5 : 1;
    const damage = dummy.takeHit(Math.round(this.damage * bonusMult), this.knockback, this.angle, dummy.z > 0 ? 150 : 0);
    this.alive = false;
    triggerHitStop?.(0.025);
    return damage;
  }

  private findImpact(start: Vec2, center: Vec2, radius: number): Vec2 | undefined {
    const dx = this.pos.x - start.x;
    const dy = this.pos.y - start.y;
    const length = Math.hypot(dx, dy);
    const offsetX = center.x - start.x;
    const offsetY = center.y - start.y;
    if (Math.hypot(offsetX, offsetY) <= radius) return start;
    if (length === 0) return;

    const ux = dx / length;
    const uy = dy / length;
    const along = offsetX * ux + offsetY * uy;
    const across = offsetX * uy - offsetY * ux;
    if (Math.abs(across) > radius) return;
    const entry = along - Math.sqrt(radius ** 2 - across ** 2);
    if (entry < 0 || entry > length) return;
    return { x: start.x + ux * entry, y: start.y + uy * entry };
  }
}
