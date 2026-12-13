import {
  AIR_COMBO,
  type AttackFrameData,
  type AttackPhase,
  isAttackPhase,
  BASIC_COMBO,
  GRAVITY,
  JUMP_CONFIG,
  LAUNCHER_ATTACK,
  PARRY_CONFIG,
  type ParryPhase,
  SKILL_CONFIG,
} from './combat.ts';
import { ACTION_BUFFER_SECONDS, PLAYER_GROUND_MAX_SPEED, PLAYER_RADIUS } from './config.ts';
import type { Dummy } from './Dummy.ts';
import { type Vec2, checkArcHit, clamp, normalize } from './math.ts';
import { Projectile } from './Projectile.ts';

export interface ArenaBounds {
  resolveMovement?: (position: Vec2, delta: Vec2, radius: number) => Vec2;
  width: number;
  height: number;
}

export interface Afterimage {
  x: number;
  y: number;
  z: number;
  angle: number;
  alpha: number;
  color?: string;
}

export interface GroundRipple {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
}

export type PlayerState =
  | 'IDLE'
  | 'MOVE'
  | AttackPhase
  | 'DASH'
  | 'SKILL_PIERCE'
  | 'SKILL_CAST'
  | ParryPhase
  | 'STAGGER';

export type MovementAction = 'JUMP' | 'DASH';
export type OnlineAction = MovementAction | 'ATTACK' | 'PARRY' | 'SKILL_2';
export type QueuedAction = OnlineAction | 'LAUNCHER' | 'SKILL_1';

export class Player {
  pos: Vec2;
  vel: Vec2 = { x: 0, y: 0 };
  z: number = 0;
  vz: number = 0;
  radius: number = PLAYER_RADIUS;
  facingAngle: number = 0;
  state: PlayerState = 'IDLE';

  hp: number = 100;
  maxHp: number = 100;
  mp = 0;
  maxMp = 0;

  // Di chuyển
  maxSpeed: number = PLAYER_GROUND_MAX_SPEED;
  acceleration: number = 3000;
  friction: number = 2400;

  // Dash
  dashSpeed: number = 900;
  dashDuration: number = 0.15;
  dashCooldown: number = 0.55;
  dashTimer: number = 0;
  dashCooldownTimer: number = 0;
  dashDir: Vec2 = { x: 0, y: 0 };
  afterimages: Afterimage[] = [];
  groundRipples: GroundRipple[] = [];

  // Cooldowns kỹ năng
  parryCooldownTimer: number = 0;
  launcherCooldownTimer: number = 0;
  skill1CooldownTimer: number = 0;
  skill2CooldownTimer: number = 0;

  // Combat & Combo
  stateTimer: number = 0;
  comboIndex: number = 0;
  comboResetTimer: number = 0;
  comboResetWindow: number = 0.45;
  hasHitCurrentSwing: boolean = false;
  hitFlashTimer: number = 0;
  currentAttackData: AttackFrameData = BASIC_COMBO[0];
  isLauncherSwing: boolean = false;
  hasFiredVolley: boolean = false;

  // Input Buffer
  bufferedAction: QueuedAction | null = null;
  bufferTimer: number = 0;

  constructor(x: number, y: number) {
    this.pos = { x, y };
  }

  queueAction(action: QueuedAction) {
    this.bufferedAction = action;
    this.bufferTimer = ACTION_BUFFER_SECONDS;
  }

  private spawnRipple(maxRadius: number = 48) {
    this.groundRipples.push({
      x: this.pos.x,
      y: this.pos.y,
      radius: this.radius * 0.6,
      maxRadius,
      alpha: 0.7,
    });
  }

  private canActFreely(): boolean {
    return this.state === 'IDLE' || this.state === 'MOVE';
  }

  private canAnimationCancel(): boolean {
    return this.state === 'ATTACK_RECOVERY';
  }

  private tryExecuteBufferedAction(moveInput: Vec2, aimPos: Vec2, dummy: Dummy): boolean {
    if (!this.bufferedAction) return false;

    const movement = this.tryMovementAction(moveInput);
    if (movement) {
      if (movement === 'JUMP') this.spawnRipple(44);
      return true;
    }

    // 3. Parry (Chuột phải / E)
    if (this.tryParry(aimPos)) return true;

    const free = this.canActFreely();
    const cancelable = this.canAnimationCancel();

    // 4. Skill 1: Lướt Xuyên Kiếm (Phím 1)
    if (this.bufferedAction === 'SKILL_1' && (free || cancelable) && this.skill1CooldownTimer <= 0) {
      this.bufferedAction = null;
      this.facingAngle = Math.atan2(aimPos.y - this.pos.y, aimPos.x - this.pos.x);
      this.dashDir = { x: Math.cos(this.facingAngle), y: Math.sin(this.facingAngle) };
      this.state = 'SKILL_PIERCE';
      this.stateTimer = SKILL_CONFIG.pierceDash.duration;
      this.skill1CooldownTimer = SKILL_CONFIG.pierceDash.cooldown;
      this.hasHitCurrentSwing = false;
      this.comboIndex = 0;
      return true;
    }

    // 5. Skill 2: Tam Kiếm Trận (Phím 2)
    if (this.trySwordVolley(aimPos)) return true;

    // 6. Hất tung & Phi thân không chiến (Phím Q)
    if (this.bufferedAction === 'LAUNCHER' && (free || cancelable)) {
      this.bufferedAction = null;

      if (this.z === 0 && dummy.z > 20 && Math.hypot(dummy.pos.x - this.pos.x, dummy.pos.y - this.pos.y) < 340) {
        const angleToDummy = Math.atan2(dummy.pos.y - this.pos.y, dummy.pos.x - this.pos.x);
        this.facingAngle = angleToDummy;
        this.pos.x = dummy.pos.x - Math.cos(angleToDummy) * 52;
        this.pos.y = dummy.pos.y - Math.sin(angleToDummy) * 52;
        this.z = dummy.z;
        this.vz = 180;
        dummy.vz = Math.max(dummy.vz, 180);
        this.comboIndex = 0;
        this.state = 'IDLE';
        return true;
      }

      if (this.z === 0 && this.launcherCooldownTimer <= 0) {
        this.facingAngle = Math.atan2(aimPos.y - this.pos.y, aimPos.x - this.pos.x);
        this.currentAttackData = LAUNCHER_ATTACK;
        this.isLauncherSwing = true;
        this.state = 'ATTACK_STARTUP';
        this.stateTimer = LAUNCHER_ATTACK.startup;
        this.hasHitCurrentSwing = false;
        this.launcherCooldownTimer = 0.8;
        this.comboIndex = 0;
        return true;
      }
    }

    // 7. Đánh thường 3 nhịp (Chuột trái - tự động chuyển sang AIR_COMBO nếu đang nhảy trên không)
    if (this.bufferedAction === 'ATTACK' && free) {
      this.startBasicAttack(aimPos);
      return true;
    }

    return false;
  }

  get evadesContact() {
    return this.state === 'DASH' || this.state === 'SKILL_PIERCE';
  }

  receiveMeleeHit(
    damage: number, knockback: number, hitAngle: number, onParry: () => void, resetHealthOnDefeat = true,
  ): 'DODGED' | 'PARRIED' | 'HIT' {
    if (this.evadesContact) return 'DODGED';

    if (this.state === 'PARRY_ACTIVE') {
      this.parryCooldownTimer = 0;
      this.state = 'IDLE';
      this.vel.x = -Math.cos(hitAngle) * 120;
      this.vel.y = -Math.sin(hitAngle) * 120;
      onParry();
      return 'PARRIED';
    }

    this.applyDamage(damage, knockback, hitAngle, resetHealthOnDefeat);
    return 'HIT';
  }

  applyDamage(damage: number, knockback: number, hitAngle: number, resetHealthOnDefeat = false) {
    const before = this.hp;
    this.hp = Math.max(0, this.hp - damage);
    const applied = before - this.hp;
    if (this.hp === 0 && resetHealthOnDefeat) this.hp = this.maxHp;

    this.hitFlashTimer = 0.14;
    this.vel.x = Math.cos(hitAngle) * knockback;
    this.vel.y = Math.sin(hitAngle) * knockback;
    this.applyStagger(0.22);
    return applied;
  }

  applyStagger(duration: number) {
    this.state = 'STAGGER';
    this.stateTimer = duration;
    this.comboIndex = 0;
  }

  update(
    dt: number,
    moveInput: Vec2,
    aimPos: Vec2,
    arena: ArenaBounds,
    dummy: Dummy,
    projectiles: Projectile[],
    triggerHitStop: (duration: number) => void
  ) {
    this.dashCooldownTimer = Math.max(0, this.dashCooldownTimer - dt);
    this.parryCooldownTimer = Math.max(0, this.parryCooldownTimer - dt);
    this.launcherCooldownTimer = Math.max(0, this.launcherCooldownTimer - dt);
    this.skill1CooldownTimer = Math.max(0, this.skill1CooldownTimer - dt);
    this.skill2CooldownTimer = Math.max(0, this.skill2CooldownTimer - dt);
    this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);

    this.updateActionBuffer(dt);

    for (let i = this.afterimages.length - 1; i >= 0; i--) {
      this.afterimages[i].alpha -= dt * 4.5;
      if (this.afterimages[i].alpha <= 0) this.afterimages.splice(i, 1);
    }

    for (let i = this.groundRipples.length - 1; i >= 0; i--) {
      const r = this.groundRipples[i];
      r.radius += dt * 110;
      r.alpha -= dt * 2.2;
      if (r.alpha <= 0 || r.radius >= r.maxRadius) {
        this.groundRipples.splice(i, 1);
      }
    }

    if (this.updateHeight(dt)) this.spawnRipple(52);

    this.updateComboWindow(dt);

    this.tryExecuteBufferedAction(moveInput, aimPos, dummy);

    switch (this.state) {
      case 'IDLE':
      case 'MOVE': {
        this.updateFreeMovement(dt, moveInput, aimPos);
        break;
      }

      case 'ATTACK_STARTUP':
      case 'ATTACK_ACTIVE':
      case 'ATTACK_RECOVERY':
        this.updateAttack(dt, () => this.hitDummy(dummy, () => triggerHitStop(this.isLauncherSwing ? 0.05 : 0.035)));
        break;

      case 'DASH': {
        this.afterimages.push({
          x: this.pos.x,
          y: this.pos.y,
          z: this.z,
          angle: this.facingAngle,
          alpha: 0.45,
        });
        this.updateDash(dt);
        break;
      }

      case 'SKILL_PIERCE': {
        const cfg = SKILL_CONFIG.pierceDash;
        this.stateTimer -= dt;
        this.vel.x = this.dashDir.x * cfg.speed;
        this.vel.y = this.dashDir.y * cfg.speed;
        if (this.z > 0) this.vz = 0;

        this.afterimages.push({
          x: this.pos.x,
          y: this.pos.y,
          z: this.z,
          angle: this.facingAngle,
          alpha: 0.65,
          color: 'rgba(63, 185, 80, ',
        });

        if (!this.hasHitCurrentSwing && Math.abs(this.z - dummy.z) < 65) {
          const dist = Math.hypot(dummy.pos.x - this.pos.x, dummy.pos.y - this.pos.y);
          if (dist <= cfg.hitRadius + dummy.radius) {
            const bonusMult = dummy.state === 'STAGGER' ? 1.5 : 1.0;
            dummy.takeHit(
              Math.round(cfg.damage * bonusMult),
              cfg.knockback,
              this.facingAngle,
              this.z > 0 ? 190 : 0
            );
            this.hasHitCurrentSwing = true;
            triggerHitStop(0.045);
          }
        }

        if (this.stateTimer <= 0) {
          this.state = 'IDLE';
          this.vel.x *= 0.25;
          this.vel.y *= 0.25;
        }
        break;
      }

      case 'SKILL_CAST': {
        this.updateSwordVolley(dt, (...shots) => projectiles.push(...shots));
        break;
      }

      case 'PARRY_ACTIVE': {
        this.updateActiveParry(dt);
        break;
      }

      case 'PARRY_RECOVERY':
      case 'STAGGER': {
        this.updateStagger(dt);
        break;
      }
    }

    this.integratePosition(dt, arena);
  }

  private updateComboWindow(dt: number) {
    if (this.canActFreely() && this.comboResetTimer > 0) {
      this.comboResetTimer -= dt;
      if (this.comboResetTimer <= 0) this.comboIndex = 0;
    }
  }

  private startBasicAttack(aimPos: Vec2) {
    const combo = this.z > 0 ? AIR_COMBO : BASIC_COMBO;
    const attack = combo[this.comboIndex % combo.length];
    this.bufferedAction = null;
    this.facingAngle = Math.atan2(aimPos.y - this.pos.y, aimPos.x - this.pos.x);
    this.currentAttackData = attack;
    this.isLauncherSwing = false;
    this.state = 'ATTACK_STARTUP';
    this.stateTimer = attack.startup;
    this.hasHitCurrentSwing = false;
  }

  hitDummy(dummy: Dummy, onHit: (damage: number) => void) {
    const atk = this.currentAttackData;
    if (!this.canContact(dummy)) return;
    const bonusMult = dummy.state === 'STAGGER' ? 1.5 : 1;
    const applied = dummy.takeHit(Math.round(atk.damage * bonusMult), atk.knockback, this.facingAngle, atk.launchVz);
    this.hasHitCurrentSwing = true;
    this.sustainAerialHit();
    onHit(applied);
  }

  canContact(target: Pick<Player, 'hp' | 'z' | 'pos' | 'radius'>) {
    const atk = this.currentAttackData;
    return !this.hasHitCurrentSwing && target.hp > 0 && Math.abs(this.z - target.z) < 65 &&
      checkArcHit(this.pos, this.facingAngle, atk.range, atk.arcAngle, target.pos, target.radius);
  }

  sustainAerialHit() {
    if (this.z > 0 && (this.currentAttackData.launchVz ?? 0) > 0) this.vz = Math.max(this.vz, 170);
  }

  private updateAttack(dt: number, onActive: () => void) {
    switch (this.state) {
      case 'ATTACK_STARTUP': {
        this.vel.x *= 0.82;
        this.vel.y *= 0.82;
        this.stateTimer -= dt;
        if (this.stateTimer <= 0) {
          const atk = this.currentAttackData;
          this.state = 'ATTACK_ACTIVE';
          this.stateTimer = atk.active;
          this.vel.x = Math.cos(this.facingAngle) * atk.lungeSpeed;
          this.vel.y = Math.sin(this.facingAngle) * atk.lungeSpeed;
        }
        break;
      }

      case 'ATTACK_ACTIVE': {
        const atk = this.currentAttackData;
        this.vel.x *= 0.8;
        this.vel.y *= 0.8;

        onActive();

        this.stateTimer -= dt;
        if (this.stateTimer <= 0) {
          this.state = 'ATTACK_RECOVERY';
          this.stateTimer = atk.recovery;
        }
        break;
      }

      case 'ATTACK_RECOVERY': {
        this.vel.x *= 0.75;
        this.vel.y *= 0.75;
        this.stateTimer -= dt;
        if (this.stateTimer <= 0) {
          if (!this.isLauncherSwing) {
            const comboLen = this.z > 0 ? AIR_COMBO.length : BASIC_COMBO.length;
            this.comboIndex = (this.comboIndex + 1) % comboLen;
            this.comboResetTimer = this.comboResetWindow;
          }
          this.state = 'IDLE';
        }
        break;
      }
    }
  }

  updateMovement(
    dt: number, moveInput: Vec2, aimPos: Vec2, arena: ArenaBounds,
    combat?: { actionAim?: Vec2; keepFacing?: boolean; onActive: () => void; spawnVolley?: (...shots: Projectile[]) => void;
      canStartVolley?: () => boolean; onAction?: (action: OnlineAction) => void },
  ) {
    this.dashCooldownTimer = Math.max(0, this.dashCooldownTimer - dt);
    this.parryCooldownTimer = Math.max(0, this.parryCooldownTimer - dt);
    this.skill2CooldownTimer = Math.max(0, this.skill2CooldownTimer - dt);
    this.updateActionBuffer(dt);
    this.updateHeight(dt);
    this.updateComboWindow(dt);
    const movement = this.tryMovementAction(moveInput);
    if (movement) combat?.onAction?.(movement);

    if (combat) {
      const actionAim = combat.actionAim ?? aimPos;
      if (combat.spawnVolley && this.trySwordVolley(actionAim, combat.canStartVolley)) combat.onAction?.('SKILL_2');
      if (this.tryParry(actionAim)) combat.onAction?.('PARRY');
      else if (this.bufferedAction === 'ATTACK' && this.canActFreely()) {
        this.startBasicAttack(actionAim);
        combat.onAction?.('ATTACK');
      }
    }

    if (this.state === 'DASH') {
      this.updateDash(dt);
    } else if (this.state === 'PARRY_ACTIVE') {
      this.updateActiveParry(dt);
    } else if (this.state === 'STAGGER' || this.state === 'PARRY_RECOVERY') {
      this.updateStagger(dt);
    } else if (this.state === 'SKILL_CAST' && combat?.spawnVolley) {
      this.updateSwordVolley(dt, combat.spawnVolley);
    } else if (combat && isAttackPhase(this.state)) {
      this.updateAttack(dt, combat.onActive);
    } else {
      this.updateFreeMovement(dt, moveInput, aimPos, combat?.keepFacing);
    }
    this.integratePosition(dt, arena);
  }

  private trySwordVolley(aimPos: Vec2, canStart?: () => boolean): boolean {
    if (this.bufferedAction === 'SKILL_2' && (this.canActFreely() || this.canAnimationCancel()) && this.skill2CooldownTimer <= 0) {
      this.bufferedAction = null;
      if (canStart?.() === false) return false;
      this.facingAngle = Math.atan2(aimPos.y - this.pos.y, aimPos.x - this.pos.x);
      this.state = 'SKILL_CAST';
      this.stateTimer = SKILL_CONFIG.swordVolley.startup + SKILL_CONFIG.swordVolley.recovery;
      this.skill2CooldownTimer = SKILL_CONFIG.swordVolley.cooldown;
      this.hasFiredVolley = false;
      return true;
    }
    return false;
  }

  private updateSwordVolley(dt: number, spawnVolley: (...shots: Projectile[]) => void) {
    const cfg = SKILL_CONFIG.swordVolley;
    this.vel.x *= 0.75;
    this.vel.y *= 0.75;
    this.stateTimer -= dt;

    if (!this.hasFiredVolley && this.stateTimer <= cfg.recovery) {
      this.hasFiredVolley = true;
      const offsets = [-cfg.spreadAngle, 0, cfg.spreadAngle];
      spawnVolley(...offsets.map((offset) => {
        const shotAngle = this.facingAngle + offset;
        const spawnX = this.pos.x + Math.cos(shotAngle) * (this.radius + 10);
        const spawnY = this.pos.y + Math.sin(shotAngle) * (this.radius + 10);
        return new Projectile(spawnX, spawnY, this.z, shotAngle, cfg.projectileSpeed, cfg.damage, cfg.knockback);
      }));
      this.vel.x = -Math.cos(this.facingAngle) * 140;
      this.vel.y = -Math.sin(this.facingAngle) * 140;
    }

    if (this.stateTimer <= 0) {
      this.state = 'IDLE';
    }
  }

  private tryParry(aimPos: Vec2): boolean {
    if (this.bufferedAction !== 'PARRY' || this.hp <= 0 || this.z !== 0 || this.parryCooldownTimer > 0 ||
      (!this.canActFreely() && !this.canAnimationCancel())) return false;

    this.bufferedAction = null;
    this.facingAngle = Math.atan2(aimPos.y - this.pos.y, aimPos.x - this.pos.x);
    this.state = 'PARRY_ACTIVE';
    this.stateTimer = PARRY_CONFIG.activeDuration;
    this.parryCooldownTimer = PARRY_CONFIG.cooldown;
    this.comboIndex = 0;
    return true;
  }

  private updateActiveParry(dt: number) {
    this.vel.x *= 0.7;
    this.vel.y *= 0.7;
    this.stateTimer -= dt;
    if (this.stateTimer <= 0) {
      this.state = 'PARRY_RECOVERY';
      this.stateTimer = PARRY_CONFIG.recoveryDuration;
    }
  }

  private updateStagger(dt: number) {
    this.vel.x *= 0.82;
    this.vel.y *= 0.82;
    this.stateTimer -= dt;
    if (this.stateTimer <= 0) this.state = 'IDLE';
  }

  private tryMovementAction(moveInput: Vec2): MovementAction | null {
    const canAct = this.canActFreely() || this.canAnimationCancel();

    // 1. Nhảy (Space) - Cho phép Jump Cancel khi đang thu chiêu
    if (this.bufferedAction === 'JUMP' && canAct && this.z === 0) {
      this.bufferedAction = null;
      this.vz = JUMP_CONFIG.velocity;
      this.z = 1; // Nhấc khỏi mặt đất ngay lập tức
      this.comboIndex = 0;
      this.state = 'MOVE';

      // Tạo đà nhẹ theo hướng đang bấm WASD nếu đang đứng yên
      const dir = normalize(moveInput);
      if (dir.x !== 0 || dir.y !== 0) {
        this.vel.x = Math.max(Math.abs(this.vel.x), 180) * dir.x;
        this.vel.y = Math.max(Math.abs(this.vel.y), 180) * dir.y;
      }
      return 'JUMP';
    }

    // 2. Dash (Shift)
    if (this.bufferedAction === 'DASH' && canAct && this.dashCooldownTimer <= 0) {
      this.bufferedAction = null;
      this.state = 'DASH';
      this.dashTimer = this.dashDuration;
      this.dashCooldownTimer = this.dashCooldown;
      this.comboIndex = 0;

      const dir = normalize(moveInput);
      this.dashDir =
        dir.x !== 0 || dir.y !== 0
          ? dir
          : { x: Math.cos(this.facingAngle), y: Math.sin(this.facingAngle) };
      return 'DASH';
    }
    return null;
  }

  private updateActionBuffer(dt: number) {
    if (this.bufferTimer > 0) {
      this.bufferTimer -= dt;
      if (this.bufferTimer <= 0) this.bufferedAction = null;
    }
  }

  private updateHeight(dt: number): boolean {
    // Trọng lực trục Z (nhảy & không chiến)
    if (this.z > 0 || this.vz > 0) {
      const isAirAction =
        this.state === 'ATTACK_STARTUP' ||
        this.state === 'ATTACK_ACTIVE' ||
        this.state === 'ATTACK_RECOVERY' ||
        this.state === 'SKILL_CAST';
      const gravityMult = isAirAction ? 0.22 : 0.95;
      this.z += this.vz * dt;
      this.vz -= GRAVITY * gravityMult * dt;

      if (this.z <= 0) {
        this.z = 0;
        this.vz = 0;
        this.comboIndex = 0;
        return true;
      }
    }
    return false;
  }

  private updateDash(dt: number) {
    this.dashTimer -= dt;
    this.vel.x = this.dashDir.x * this.dashSpeed;
    this.vel.y = this.dashDir.y * this.dashSpeed;
    if (this.z > 0) this.vz = 0;

    if (this.dashTimer <= 0) {
      this.state = 'IDLE';
      this.vel.x *= 0.4;
      this.vel.y *= 0.4;
    }
  }

  private updateFreeMovement(dt: number, moveInput: Vec2, aimPos: Vec2, keepFacing = false) {
    if (!keepFacing) this.facingAngle = Math.atan2(aimPos.y - this.pos.y, aimPos.x - this.pos.x);
    const moveDir = normalize(moveInput);
    const currentMaxSpeed = this.z > 0 ? this.maxSpeed * JUMP_CONFIG.airSpeedMult : this.maxSpeed;
    const currentAccel = this.z > 0 ? this.acceleration * 0.75 : this.acceleration;
    const currentFriction = this.z > 0 ? this.friction * 0.45 : this.friction; // Giữ quán tính khi bay trên không

    if (moveDir.x !== 0 || moveDir.y !== 0) {
      this.state = 'MOVE';
      this.vel.x += moveDir.x * currentAccel * dt;
      this.vel.y += moveDir.y * currentAccel * dt;

      const speed = Math.hypot(this.vel.x, this.vel.y);
      if (speed > currentMaxSpeed) {
        this.vel.x = (this.vel.x / speed) * currentMaxSpeed;
        this.vel.y = (this.vel.y / speed) * currentMaxSpeed;
      }
    } else {
      this.state = 'IDLE';
      const speed = Math.hypot(this.vel.x, this.vel.y);
      if (speed > 0) {
        const nextSpeed = Math.max(0, speed - currentFriction * dt);
        this.vel.x = (this.vel.x / speed) * nextSpeed;
        this.vel.y = (this.vel.y / speed) * nextSpeed;
      }
    }
  }

  private integratePosition(dt: number, arena: ArenaBounds) {
    if (arena.resolveMovement) {
      const delta = { x: this.vel.x * dt, y: this.vel.y * dt };
      const next = arena.resolveMovement(this.pos, delta, this.radius);
      if (Math.abs(next.x - this.pos.x - delta.x) > 1e-7) this.vel.x = 0;
      if (Math.abs(next.y - this.pos.y - delta.y) > 1e-7) this.vel.y = 0;
      this.pos = next;
      return;
    }
    this.pos.x = clamp(this.pos.x + this.vel.x * dt, this.radius, arena.width - this.radius);
    this.pos.y = clamp(this.pos.y + this.vel.y * dt, this.radius, arena.height - this.radius);
  }
}
