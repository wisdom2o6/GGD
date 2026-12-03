import type { Dummy } from './Dummy.ts';
import { type Vec2 } from './math.ts';
import { type ArenaBounds } from './Player.ts';

export class Projectile {
  pos: Vec2;
  vel: Vec2;
  z: number;
  angle: number;
  radius: number = 10;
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
    duration: number = 0.85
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

  update(dt: number, arena: ArenaBounds, dummy: Dummy, triggerHitStop: (duration: number) => void) {
    if (!this.alive) return;

    this.trail.push({ x: this.pos.x, y: this.pos.y });
    if (this.trail.length > 6) this.trail.shift();

    this.pos.x += this.vel.x * dt;
    this.pos.y += this.vel.y * dt;
    this.lifeTimer -= dt;

    if (
      this.lifeTimer <= 0 ||
      this.pos.x < 0 ||
      this.pos.x > arena.width ||
      this.pos.y < 0 ||
      this.pos.y > arena.height
    ) {
      this.alive = false;
      return;
    }

    // Kiểm tra va chạm với Dummy (xét cả độ cao trục Z)
    const dist = Math.hypot(dummy.pos.x - this.pos.x, dummy.pos.y - this.pos.y);
    if (dist <= this.radius + dummy.radius && Math.abs(this.z - dummy.z) < 65) {
      const bonusMult = dummy.state === 'STAGGER' ? 1.5 : 1.0;
      dummy.takeHit(Math.round(this.damage * bonusMult), this.knockback, this.angle, dummy.z > 0 ? 150 : 0);
      this.alive = false;
      triggerHitStop(0.025);
    }
  }
}