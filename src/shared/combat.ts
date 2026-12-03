export interface AttackFrameData {
  startup: number;
  active: number;
  recovery: number;
  range: number;
  arcAngle: number;
  damage: number;
  knockback: number;
  lungeSpeed: number;
  launchVz?: number;
}

export const GRAVITY = 1350;
export const MAX_Z_VISUAL = 260;
export const DUMMY_GROUND_SLAM_SECONDS = 0.35;
export type AttackPhase = 'ATTACK_STARTUP' | 'ATTACK_ACTIVE' | 'ATTACK_RECOVERY';

export function isAttackPhase(value: unknown): value is AttackPhase {
  return value === 'ATTACK_STARTUP' || value === 'ATTACK_ACTIVE' || value === 'ATTACK_RECOVERY';
}

export const BASIC_COMBO: AttackFrameData[] = [
  {
    startup: 0.08,
    active: 0.08,
    recovery: 0.24,
    range: 95,
    arcAngle: Math.PI * 0.65,
    damage: 15,
    knockback: 160,
    lungeSpeed: 220,
  },
  {
    startup: 0.09,
    active: 0.08,
    recovery: 0.26,
    range: 105,
    arcAngle: Math.PI * 0.8,
    damage: 20,
    knockback: 220,
    lungeSpeed: 260,
  },
  {
    startup: 0.14,
    active: 0.10,
    recovery: 0.36,
    range: 130,
    arcAngle: Math.PI * 1.15,
    damage: 35,
    knockback: 520,
    lungeSpeed: 360,
  },
];

export const AIR_COMBO: AttackFrameData[] = [
  {
    startup: 0.07,
    active: 0.08,
    recovery: 0.20,
    range: 105,
    arcAngle: Math.PI * 0.85,
    damage: 18,
    knockback: 80,
    lungeSpeed: 140,
    launchVz: 180,
  },
  {
    startup: 0.08,
    active: 0.08,
    recovery: 0.22,
    range: 115,
    arcAngle: Math.PI * 0.95,
    damage: 24,
    knockback: 100,
    lungeSpeed: 160,
    launchVz: 210,
  },
  {
    startup: 0.12,
    active: 0.10,
    recovery: 0.34,
    range: 140,
    arcAngle: Math.PI * 1.3,
    damage: 45,
    knockback: 260,
    lungeSpeed: 200,
    launchVz: -950,
  },
];

export const LAUNCHER_ATTACK: AttackFrameData = {
  startup: 0.10,
  active: 0.09,
  recovery: 0.26,
  range: 115,
  arcAngle: Math.PI * 0.75,
  damage: 25,
  knockback: 110,
  lungeSpeed: 280,
  launchVz: 560,
};

export const PROJECTILE_CONFIG = {
  radius: 10,
  lifetime: 0.85,
  trailLength: 6,
};

export const SKILL_CONFIG = {
  pierceDash: {
    speed: 1200,
    duration: 0.17,
    cooldown: 2.8,
    hitRadius: 46,
    damage: 32,
    knockback: 140,
  },
  swordVolley: {
    startup: 0.09,
    recovery: 0.18,
    cooldown: 3.2,
    projectileSpeed: 820,
    damage: 14,
    knockback: 90,
    spreadAngle: 0.22, // Góc xòe giữa 3 phi kiếm
  },
};

export const DUMMY_ATTACK: AttackFrameData = {
  startup: 0.45,
  active: 0.10,
  recovery: 0.40,
  range: 115,
  arcAngle: Math.PI * 0.85,
  damage: 20,
  knockback: 380,
  lungeSpeed: 180,
};

export const PARRY_CONFIG = {
  activeDuration: 0.18,
  recoveryDuration: 0.28,
  cooldown: 0.45,
  staggerInflicted: 0.85,
};

export type ParryPhase = 'PARRY_ACTIVE' | 'PARRY_RECOVERY';

export function isParryPhase(value: unknown): value is ParryPhase {
  return value === 'PARRY_ACTIVE' || value === 'PARRY_RECOVERY';
}

export const JUMP_CONFIG = {
  velocity: 540,        // Lực bật nhảy theo trục Z
  airSpeedMult: 0.92,   // Tốc độ di chuyển ngang khi đang trên không (92% so với mặt đất)
};
