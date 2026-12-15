import { cultivationBonus, type CultivationPosition, type RealmCode } from './cultivation.ts';
import type { ClassCode } from './classCombat.ts';
export const RPG_PROFILE = {
  levelCap: 100,
  firstLevelExp: 40n,
  expPerLevel: 20n,
  hpPerLevel: 6,
  mpPerLevel: 4,
  attackPerLevel: 2,
  defensePerLevel: 1,
  mpPerSecond: 8,
  swordVolleyCost: 24,
} as const;

export const MAX_EXPERIENCE = 9_223_372_036_854_775_807n;
export interface Progress { level: number; experience: string }
export interface BaseStats {
  baseHp: number; baseMp: number; baseAttack: number; baseDefense: number;
  criticalRate: number; criticalDamage: number; moveSpeed: number;
}
export interface CharacterProgress extends Progress {
  name: string;
  realm: string;
  realmStage: number;
  realmCode?: RealmCode;
  classCode?: ClassCode;
  nextLevelExp: string | null;
  base: BaseStats;
  effective: EffectiveStats;
}
export interface EffectiveStats { maxHp: number; maxMp: number; attack: number; defense: number; moveSpeed: number }

export function validExperience(value: unknown): value is string {
  return typeof value === 'string' && /^(0|[1-9]\d{0,18})$/.test(value) && BigInt(value) <= MAX_EXPERIENCE;
}

export function validLevel(value: unknown): value is number {
  // Existing characters above the provisional cap retain their stored levels.
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 2_147_483_647;
}

export function validBaseStats(stats: BaseStats) {
  return [stats.baseHp, stats.baseMp, stats.baseAttack, stats.baseDefense].every(
    value => Number.isInteger(value) && value >= 0 && value <= 2_147_483_647) &&
    stats.baseHp > 0 && stats.criticalRate >= 0 && stats.criticalRate <= 1 &&
    stats.criticalDamage >= 1 && stats.criticalDamage <= 999.999 &&
    Number.isFinite(stats.moveSpeed) && stats.moveSpeed > 0;
}

export function requiredExperience(level: number): bigint | null {
  if (!validLevel(level)) throw new RangeError('Invalid level');
  return level >= RPG_PROFILE.levelCap ? null : RPG_PROFILE.firstLevelExp + BigInt(level - 1) * RPG_PROFILE.expPerLevel;
}

export function awardExperience(progress: Progress, reward: bigint): Progress {
  if (!validExperience(progress.experience) || !validLevel(progress.level) || reward <= 0n) {
    throw new RangeError('Invalid progression');
  }
  let level = progress.level;
  let exp = BigInt(progress.experience) + reward;
  for (let required = requiredExperience(level); required !== null && exp >= required; required = requiredExperience(level)) {
    exp -= required;
    level++;
  }
  return { level, experience: (exp > MAX_EXPERIENCE ? MAX_EXPERIENCE : exp).toString() };
}

export function experienceDifference(before: Progress, after: Progress): bigint {
  let difference = BigInt(after.experience) - BigInt(before.experience);
  for (let level = before.level; level < after.level && level < RPG_PROFILE.levelCap; level++) {
    difference += requiredExperience(level)!;
  }
  return difference;
}

export function effectiveStats(base: BaseStats, level: number, bonus: Partial<EffectiveStats> = {},
  cultivation?: CultivationPosition): EffectiveStats {
  const growth = Math.min(level, RPG_PROFILE.levelCap) - 1;
  const realm = cultivation ? cultivationBonus(cultivation) : undefined;
  return {
    maxHp: Math.max(1, Math.round(base.baseHp + growth * RPG_PROFILE.hpPerLevel + (bonus.maxHp ?? 0) + (realm?.maxHp ?? 0))),
    maxMp: Math.max(0, Math.round(base.baseMp + growth * RPG_PROFILE.mpPerLevel + (bonus.maxMp ?? 0) + (realm?.maxMp ?? 0))),
    attack: Math.max(0, base.baseAttack + growth * RPG_PROFILE.attackPerLevel + (bonus.attack ?? 0) + (realm?.attack ?? 0)),
    defense: Math.max(0, base.baseDefense + growth * RPG_PROFILE.defensePerLevel + (bonus.defense ?? 0) + (realm?.defense ?? 0)),
    moveSpeed: Math.max(1, Math.min(900, base.moveSpeed + (bonus.moveSpeed ?? 0))),
  };
}
