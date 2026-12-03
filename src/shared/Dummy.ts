import { DUMMY_ATTACK, DUMMY_GROUND_SLAM_SECONDS, GRAVITY, PARRY_CONFIG } from './combat.ts';
import { type Vec2, checkArcHit, clamp } from './math.ts';
import type { ArenaBounds, Player } from './Player.ts';

export type DummyState = 'IDLE' | 'ATTACK_STARTUP' | 'ATTACK_ACTIVE' | 'ATTACK_RECOVERY' | 'STAGGER' | 'AIRBORNE';
export const DUMMY_RADIUS = 24;
export const DUMMY_HIT_HEIGHT = 45;

interface Counterattack {
  candidates: Iterable<Player>;
  onHit: (player: Player, damage: number) => void;
  onParry: (player: Player) => void;
}

export class Dummy {
  pos: Vec2;
  vel: Vec2 = { x: 0, y: 0 };
  z: number = 0;
  vz: number = 0;
  radius: number = DUMMY_RADIUS;
  facingAngle: number = Math.PI;

  hp: number = 100;
  maxHp: number = 100;

  state: DummyState = 'IDLE';
  stateTimer: number = 0;
  attackCooldownTimer: number = 2.2;
  hasHitCurrentSwing: boolean = false;

  hitFlashTimer: number = 0;
  lastDamageTaken: number = 0;
  damageTextTimer: number = 0;
  statusText: string = '';
  statusTextTimer: number = 0;
  groundSlamEffectTimer: number = 0;
  private resetHealthOnDefeat: boolean;

  constructor(x: number, y: number, resetHealthOnDefeat = true) {
    this.pos = { x, y };
    this.resetHealthOnDefeat = resetHealthOnDefeat;
  }

  takeHit(damage: number, knockback: number, hitAngle: number, launchVz: number = 0) {
    if (this.hp === 0) return 0;
    const previousHp = this.hp;
    this.hp = Math.max(0, this.hp - damage);
    const applied = previousHp - this.hp;
    this.hitFlashTimer = 0.12;
    this.lastDamageTaken = damage;
    this.damageTextTimer = 0.6;

    this.vel.x = Math.cos(hitAngle) * knockback;
    this.vel.y = Math.sin(hitAngle) * knockback;

    // Xử lý hất tung hoặc giữ trên không
    if (launchVz !== 0) {
      this.vz = launchVz;
      this.state = 'AIRBORNE';
      if (launchVz > 0 && this.z === 0) {
        this.statusText = 'LAUNCHED!';
        this.statusTextTimer = 0.7;
      }
    } else if (this.z > 0) {
      // Đang trên không mà bị đánh thường thì nảy nhẹ lên
      this.vz = Math.max(this.vz, 160);
      this.state = 'AIRBORNE';
    }

    if (this.state === 'ATTACK_STARTUP') {
      this.state = 'IDLE';
      this.attackCooldownTimer = 1.2;
    }

    if (this.hp === 0 && this.resetHealthOnDefeat) {
      this.hp = this.maxHp;
    }
    return applied;
  }

  applyStagger(duration: number) {
    if (this.z > 0) return;
    this.state = 'STAGGER';
    this.stateTimer = duration;
    this.attackCooldownTimer = 1.5;
    this.statusText = 'PARRIED! STAGGER';
    this.statusTextTimer = duration;
  }

  update(
    dt: number, arena: ArenaBounds, player?: Player, triggerHitStop?: (duration: number) => void,
    counterattack?: Counterattack,
  ) {
    this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
    this.damageTextTimer = Math.max(0, this.damageTextTimer - dt);
    this.statusTextTimer = Math.max(0, this.statusTextTimer - dt);
    this.groundSlamEffectTimer = Math.max(0, this.groundSlamEffectTimer - dt);

    // Vật lý trục độ cao Z
    if (this.z > 0 || this.vz > 0) {
      this.z += this.vz * dt;
      this.vz -= GRAVITY * dt;

      if (this.z <= 0) {
        // Nếu rơi xuống với vận tốc lớn (bị đập từ trên không xuống)
        if (this.vz < -650) {
          this.groundSlamEffectTimer = DUMMY_GROUND_SLAM_SECONDS;
          triggerHitStop?.(0.06);
        }
        this.z = 0;
        this.vz = 0;
        this.state = 'STAGGER';
        this.stateTimer = 0.35;
        this.attackCooldownTimer = 1.8;
      }
    }

    switch (this.state) {
      case 'IDLE': {
        if (!player) break;
        this.facingAngle = Math.atan2(player.pos.y - this.pos.y, player.pos.x - this.pos.x);
        this.attackCooldownTimer -= dt;
        if (this.attackCooldownTimer <= 0) {
          this.state = 'ATTACK_STARTUP';
          this.stateTimer = DUMMY_ATTACK.startup;
          this.hasHitCurrentSwing = false;
        }
        break;
      }

      case 'ATTACK_STARTUP': {
        if (player && this.stateTimer > DUMMY_ATTACK.startup * 0.4) {
          this.facingAngle = Math.atan2(player.pos.y - this.pos.y, player.pos.x - this.pos.x);
        }
        this.stateTimer -= dt;
        if (this.stateTimer <= 0) {
          this.state = 'ATTACK_ACTIVE';
          this.stateTimer = DUMMY_ATTACK.active;
          this.vel.x = Math.cos(this.facingAngle) * DUMMY_ATTACK.lungeSpeed;
          this.vel.y = Math.sin(this.facingAngle) * DUMMY_ATTACK.lungeSpeed;
        }
        break;
      }

      case 'ATTACK_ACTIVE': {
        if (!this.hasHitCurrentSwing) {
          const candidates = counterattack?.candidates ?? (player ? [player] : []);
          for (const candidate of candidates) {
            if (candidate.hp <= 0 || Math.abs(this.z - candidate.z) >= DUMMY_HIT_HEIGHT ||
              !checkArcHit(this.pos, this.facingAngle, DUMMY_ATTACK.range, DUMMY_ATTACK.arcAngle, candidate.pos, candidate.radius)) continue;
            this.hasHitCurrentSwing = true;
            const before = candidate.hp;
            const result = candidate.receiveMeleeHit(DUMMY_ATTACK.damage, DUMMY_ATTACK.knockback, this.facingAngle,
              () => this.applyStagger(PARRY_CONFIG.staggerInflicted), !counterattack);
            if (result === 'PARRIED') {
              counterattack?.onParry(candidate);
              triggerHitStop?.(0.065);
              return;
            } else if (result === 'HIT') {
              counterattack?.onHit(candidate, before - candidate.hp);
              triggerHitStop?.(0.04);
            }
            break;
          }
        }

        this.stateTimer -= dt;
        if (this.stateTimer <= 0) {
          this.state = 'ATTACK_RECOVERY';
          this.stateTimer = DUMMY_ATTACK.recovery;
        }
        break;
      }

      case 'ATTACK_RECOVERY': {
        this.stateTimer -= dt;
        if (this.stateTimer <= 0) {
          this.state = 'IDLE';
          this.attackCooldownTimer = 2.2;
        }
        break;
      }

      case 'STAGGER': {
        this.stateTimer -= dt;
        if (this.stateTimer <= 0) {
          this.state = 'IDLE';
        }
        break;
      }

      case 'AIRBORNE': {
        // Đang lơ lửng trên không thì không thể tự tấn công
        break;
      }
    }

    this.vel.x *= Math.pow(0.001, dt);
    this.vel.y *= Math.pow(0.001, dt);

    this.pos.x = clamp(this.pos.x + this.vel.x * dt, this.radius, arena.width - this.radius);
    this.pos.y = clamp(this.pos.y + this.vel.y * dt, this.radius, arena.height - this.radius);
  }
}
