import { HUYEN_CO_RUINS, type EnemyDefinitionId } from '../../shared/worldMap.ts';
import { createHash, randomInt } from 'node:crypto';
import type { ItemCode, LootCode } from '../../shared/items.ts';
import type { Vec2 } from '../../shared/math.ts';
import type { ClassCode } from '../../shared/classCombat.ts';

export const LOOT_RULES = { lifetimeMs: 30_000, stone: 5, herb: 1, coreChance: 350, pillChance: 300,
  consumableCooldownMs: 1800 } as const;

const starterWeapons: Record<ClassCode, ItemCode> = {
  SWORD_CULTIVATOR: 'THANH_PHONG_KIEM', SPELL_CULTIVATOR: 'THANH_LINH_TRUONG', FORMATION_MASTER: 'HUYEN_TRAN_BAN',
};
const sharedSupplies: readonly { code: ItemCode; quantity: number }[] = [
  { code: 'THANH_MOC_Y', quantity: 1 },
  { code: 'TU_LINH_NGOC', quantity: 1 }, { code: 'HOI_SINH_DAN', quantity: 1 }, { code: 'HOI_LINH_DAN', quantity: 1 },
];
export const starterSupplies = (classCode: ClassCode) => [{ code: starterWeapons[classCode], quantity: 1 }, ...sharedSupplies];
export interface LootOutcome { mapId?: string; position: Vec2; drops: { id: string; code: LootCode; quantity: number }[] }

function dropIdentity(source: string, ordinal: number) {
  const hex = createHash('sha256').update('ggd:forest:drop:v1:' + source + ':' + ordinal).digest('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), '5' + hex.slice(13, 16),
    'a' + hex.slice(17, 20), hex.slice(20, 32)].join('-');
}

export function rollBeastLoot(source: string, position: Vec2, roll = () => randomInt(1000)): LootOutcome {
  const entries: Omit<LootOutcome['drops'][number], 'id'>[] = [
    { code: 'LINH_THACH', quantity: LOOT_RULES.stone }, { code: 'LINH_THAO', quantity: LOOT_RULES.herb },
  ];
  if (roll() < LOOT_RULES.coreChance) entries.push({ code: 'LINH_THU_HACH', quantity: 1 });
  if (roll() < LOOT_RULES.pillChance) entries.push({ code: roll() < 500 ? 'HOI_SINH_DAN' : 'HOI_LINH_DAN', quantity: 1 });
  return { position: { ...position }, drops: entries.map((entry, ordinal) => ({ ...entry, id: dropIdentity(source, ordinal) })) };
}

export function rollEnemyLoot(enemy: EnemyDefinitionId, source: string, position: Vec2): LootOutcome {
  if (enemy === 'JADE_BEAST') return rollBeastLoot(source, position);
  const boss = enemy === 'RUIN_BOSS';
  const elite = enemy === 'RUIN_ELITE';
  return { mapId: HUYEN_CO_RUINS.id, position: { ...position }, drops: [
    { id: dropIdentity(source, 0), code: 'LINH_THACH', quantity: boss ? 30 : elite ? 12 : 8 },
    { id: dropIdentity(source, 1), code: 'LINH_THU_HACH', quantity: boss ? 3 : 1 },
  ] };
}
