import type { EffectiveStats } from './rpg.ts';

export const CULTIVATION_VERSION = 1;
export const CULTIVATION_QUIET_MS = 3000;
export const REALM_CODES = ['QI_REFINING', 'FOUNDATION_ESTABLISHMENT', 'GOLDEN_CORE'] as const;
export type RealmCode = typeof REALM_CODES[number];
export interface CultivationPosition { realm: RealmCode; stage: number }
export interface CultivationCosts { level: number; herb: number; core: number; stones: string }
export type CultivationBonus = Omit<EffectiveStats, 'moveSpeed'>;
export const REALM_NAMES: Record<RealmCode, string> = {
  QI_REFINING: 'Luyện Khí', FOUNDATION_ESTABLISHMENT: 'Trúc Cơ', GOLDEN_CORE: 'Kim Đan',
};

export function isRealmCode(value: unknown): value is RealmCode {
  return typeof value === 'string' && REALM_CODES.some(code => code === value);
}

export function isCultivationPosition(value: unknown): value is CultivationPosition {
  if (!value || typeof value !== 'object') return false;
  const { realm, stage } = value as CultivationPosition;
  return Object.keys(value).length === 2 && isRealmCode(realm) && Number.isInteger(stage) && stage >= 1 && stage <= 9;
}

export const cultivationStep = ({ realm, stage }: CultivationPosition) => REALM_CODES.indexOf(realm) * 9 + stage - 1;

export function cultivationBonus(position: CultivationPosition): CultivationBonus {
  const t = cultivationStep(position);
  const b = REALM_CODES.indexOf(position.realm);
  return { maxHp: 3 * t + 10 * b, maxMp: 2 * t + 5 * b, attack: Math.floor(t / 2) + 2 * b, defense: Math.floor(t / 3) + b };
}

export function nextCultivation(source: CultivationPosition) {
  if (!isCultivationPosition(source)) return;
  const rank = REALM_CODES.indexOf(source.realm);
  const major = source.stage === 9;
  if (major && rank === REALM_CODES.length - 1) return;
  const next: CultivationPosition = major ? { realm: REALM_CODES[rank + 1], stage: 1 } :
    { realm: source.realm, stage: source.stage + 1 };
  const band = Math.floor((source.stage - 1) / 3);
  const costs: CultivationCosts = major ?
    { level: rank ? 20 : 10, herb: rank ? 10 : 5, core: rank ? 3 : 2, stones: rank ? '60' : '30' } :
    { level: 2 + band + 3 * rank, herb: 1 + band + rank, core: 0, stones: String(5 * (rank + 1) + 2 * (source.stage - 1)) };
  const before = cultivationBonus(source);
  const after = cultivationBonus(next);
  const gain: CultivationBonus = { maxHp: after.maxHp - before.maxHp, maxMp: after.maxMp - before.maxMp,
    attack: after.attack - before.attack, defense: after.defense - before.defense };
  return { next, major, costs, gain };
}

export const MERIDIANS = [
  { id: 'dan-dien', name: 'Đan Điền', at: { realm: 'QI_REFINING', stage: 1 }, requires: [] },
  { id: 'nham-mach', name: 'Nhâm Mạch', at: { realm: 'QI_REFINING', stage: 2 }, requires: ['dan-dien'] },
  { id: 'doc-mach', name: 'Đốc Mạch', at: { realm: 'QI_REFINING', stage: 5 }, requires: ['nham-mach'] },
  { id: 'xung-mach', name: 'Xung Mạch', at: { realm: 'FOUNDATION_ESTABLISHMENT', stage: 1 }, requires: ['doc-mach'] },
  { id: 'dai-mach', name: 'Đới Mạch', at: { realm: 'GOLDEN_CORE', stage: 1 }, requires: ['xung-mach'] },
  { id: 'chu-thien', name: 'Chu Thiên', at: { realm: 'GOLDEN_CORE', stage: 9 }, requires: ['dai-mach'] },
] as const satisfies readonly { id: string; name: string; at: CultivationPosition; requires: readonly string[] }[];

export function unlockedMeridians(position: CultivationPosition) {
  const unlocked = new Set<string>();
  for (const node of MERIDIANS) {
    if (cultivationStep(node.at) <= cultivationStep(position) && node.requires.every(id => unlocked.has(id))) unlocked.add(node.id);
  }
  return [...unlocked];
}
