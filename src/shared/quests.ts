import type { Vec2 } from './math.ts';
import { JADE_FOREST, obstacleTime, type EnemyDefinitionId } from './worldMap.ts';

export type QuestId = 'Q001' | 'Q002' | 'Q003';
export type TargetId = 'moc-linh' | 'guide-station' | 'spirit-altar';

interface Interactable extends Vec2 {
  map: typeof JADE_FOREST.code; name: string; radius: number;
  kind: 'npc' | 'checkpoint' | 'altar'; dialogue: string; offerings: readonly QuestId[];
}
export const INTERACTABLES: Record<TargetId, Interactable> = {
  'moc-linh': { map: 'JADE_FOREST', x: 340, y: 385, radius: 98, kind: 'npc', name: 'Mộc Linh',
    dialogue: 'Hãy làm quen với Trạm dẫn đường. Khi sẵn sàng, ta có việc cần nhờ.', offerings: ['Q001', 'Q002', 'Q003'] },
  'guide-station': { map: 'JADE_FOREST', x: 360, y: 460, radius: 44, kind: 'checkpoint', name: 'Trạm dẫn đường',
    dialogue: 'Ấn dẫn đường đánh dấu bước đầu tu luyện tại Bích Lâm.', offerings: [] },
  'spirit-altar': { map: 'JADE_FOREST', x: 1260, y: 595, radius: 70, kind: 'altar', name: 'Linh Đài',
    dialogue: 'Linh khí tụ lại quanh đài đá.', offerings: [] },
};
export type Objective = { count: number; text: string } & (
  { kind: 'interact'; target: TargetId } |
  { kind: 'defeat'; enemy: EnemyDefinitionId; map: typeof JADE_FOREST.code }
);
interface QuestDefinition {
  name: string; description: string; requires: readonly QuestId[];
  giver: TargetId; turnIn: TargetId; objectives: readonly Objective[]; experience: bigint;
}
export const QUESTS: Record<QuestId, QuestDefinition> = {
  Q001: { name: 'Bước chân tu luyện', description: 'Kích hoạt Trạm dẫn đường, rồi báo lại cho Mộc Linh.',
    requires: [], giver: 'moc-linh', turnIn: 'moc-linh', experience: 20n,
    objectives: [{ kind: 'interact', target: 'guide-station', text: 'Kích hoạt Trạm dẫn đường', count: 1 }] },
  Q002: { name: 'Linh Thú náo loạn', description: 'Hạ ba Linh Thú tại Bích Lâm và trở về gặp Mộc Linh.',
    requires: ['Q001'], giver: 'moc-linh', turnIn: 'moc-linh', experience: 80n,
    objectives: [{ kind: 'defeat', enemy: 'JADE_BEAST', map: 'JADE_FOREST', text: 'Hạ Linh Thú Bích Lâm', count: 3 }] },
  Q003: { name: 'Cảm ứng linh lực', description: 'Tìm Linh Đài dọc đường phía đông, cảm ứng linh khí rồi trở về gặp Mộc Linh.',
    requires: ['Q002'], giver: 'moc-linh', turnIn: 'moc-linh', experience: 120n,
    objectives: [{ kind: 'interact', target: 'spirit-altar', text: 'Cảm ứng tại Linh Đài', count: 1 }] },
};
export const QUEST_IDS = Object.keys(QUESTS) as QuestId[];
export const TARGET_IDS = Object.keys(INTERACTABLES) as TargetId[];
export const isQuestId = (id: unknown): id is QuestId => typeof id === 'string' && Object.hasOwn(QUESTS, id);
export const isTargetId = (id: unknown): id is TargetId => typeof id === 'string' && Object.hasOwn(INTERACTABLES, id);

export interface QuestEntry { id: QuestId; state: 'AVAILABLE' | 'ACTIVE' | 'READY' | 'COMPLETED'; counts: number[] }
export type QuestJournal = QuestEntry[];

export function nextObjective(id: QuestId, counts: readonly number[]) {
  return QUESTS[id].objectives.findIndex((objective, index) => counts[index] < objective.count);
}

export function validCounts(id: QuestId, value: unknown): value is number[] {
  const objectives = QUESTS[id].objectives;
  return Array.isArray(value) && value.length === objectives.length &&
    value.every((count, index) => Number.isInteger(count) && count >= 0 && count <= objectives[index].count);
}

export function withinInteraction(map: string, target: TargetId, player: Vec2 & { z: number; hp: number }) {
  const object = INTERACTABLES[target];
  return map === object.map && player.hp > 0 && player.z <= 24 &&
    Math.hypot(player.x - object.x, player.y - object.y) <= object.radius &&
    obstacleTime(JADE_FOREST, player, object) === Infinity;
}

export function nearestInteraction(player: Vec2 & { z: number; hp: number }) {
  let nearest: TargetId | undefined;
  let best = Infinity;
  for (const id of TARGET_IDS) {
    if (!withinInteraction(JADE_FOREST.code, id, player)) continue;
    const object = INTERACTABLES[id];
    const gap = Math.hypot(player.x - object.x, player.y - object.y);
    if (gap < best) { nearest = id; best = gap; }
  }
  return nearest;
}
