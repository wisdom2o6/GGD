import { PLAYER_GROUND_MAX_SPEED } from './config.ts';

export const CLASS_PROFILES = {
  SWORD_CULTIVATOR: {
    name: 'Kiếm Tu', style: 'Cận chiến, liên kích và phản đòn', primary: 'Kiếm kích', signature: 'Tam Kiếm Trận',
    stats: { base_hp: 100, base_mp: 100, base_attack: 10, base_defense: 5, move_speed: PLAYER_GROUND_MAX_SPEED },
  },
  SPELL_CULTIVATOR: {
    name: 'Pháp Tu', style: 'Phép tầm xa, sát thương vùng và làm chậm', primary: 'Linh Quang', signature: 'Huyền Linh Bạo',
    stats: { base_hp: 80, base_mp: 140, base_attack: 10, base_defense: 3, move_speed: 320 },
  },
  FORMATION_MASTER: {
    name: 'Trận Sư', style: 'Ấn tầm gần và trận phòng hộ cho bản thân', primary: 'Trận Ấn', signature: 'Hộ Linh Trận',
    stats: { base_hp: 125, base_mp: 110, base_attack: 8, base_defense: 8, move_speed: 300 },
  },
} as const;
export type ClassCode = keyof typeof CLASS_PROFILES;
export type AdvancedClass = Exclude<ClassCode, 'SWORD_CULTIVATOR'>;
export const isClassCode = (value: unknown): value is ClassCode => typeof value === 'string' && Object.hasOwn(CLASS_PROFILES, value);
export const ADVANCED_SKILLS = {
  LINH_QUANG: { classCode: 'SPELL_CULTIVATOR', binding: 'ATTACK', mp: 0, startup: .12, recovery: .53, cooldown: .65,
    kind: 'bolt', range: 430, speed: 780, radius: 9, damage: 17 },
  HUYEN_LINH_BAO: { classCode: 'SPELL_CULTIVATOR', binding: 'SKILL_2', mp: 20, startup: .22, recovery: .22, cooldown: 4,
    kind: 'blast', range: 470, speed: 660, radius: 12, damage: 32, explosionRadius: 100, slow: .25, slowSeconds: 2 },
  TRAN_AN: { classCode: 'FORMATION_MASTER', binding: 'ATTACK', mp: 0, startup: .15, recovery: .55, cooldown: .7,
    kind: 'sigil', range: 116, damage: 21 },
  HO_LINH_TRAN: { classCode: 'FORMATION_MASTER', binding: 'SKILL_2', mp: 25, startup: .18, recovery: .24, cooldown: 8,
    kind: 'ward', range: 110, duration: 3, mitigation: .35 },
} as const;
export type AdvancedSkill = keyof typeof ADVANCED_SKILLS;
export type BoltKind = 'bolt' | 'blast';
export const CLASS_BINDINGS = {
  SPELL_CULTIVATOR: { ATTACK: 'LINH_QUANG', SKILL_2: 'HUYEN_LINH_BAO' },
  FORMATION_MASTER: { ATTACK: 'TRAN_AN', SKILL_2: 'HO_LINH_TRAN' },
} as const satisfies Record<AdvancedClass, Record<'ATTACK' | 'SKILL_2', AdvancedSkill>>;

export const MAX_CLASS_FLASHES = 64;
export interface ClassCombatView {
  players: { ownerId: string; classCode: ClassCode; primaryMs: number; skillMs: number; shielded: boolean }[];
  bolts: { id: number; kind: BoltKind }[];
  fields: { ownerId: string; x: number; y: number; remainingMs: number }[];
  flashes: { kind: 'sigil' | 'explosion'; x: number; y: number; remainingMs: number }[];
}
