import type { Vec2 } from './math.ts';
import { JADE_FOREST, REGIONS, obstacleTime, type RegionCode, type EnemyDefinitionId } from './worldMap.ts';

export type QuestId = 'Q001' | 'Q002' | 'Q003' | 'Q005' | 'Q006' | 'Q007';
export type TargetId = 'moc-linh' | 'guide-station' | 'spirit-altar' | 'city-guide' | 'city-merchant' | 'ruins-guide';

interface Interactable extends Vec2 {
  map: RegionCode; name: string; radius: number;
  kind: 'npc' | 'checkpoint' | 'altar'; dialogue: string; offerings: readonly QuestId[];
}
export const INTERACTABLES: Record<TargetId, Interactable> = {
  'moc-linh': { map: 'JADE_FOREST', x: 340, y: 385, radius: 98, kind: 'npc', name: 'Mộc Linh',
    dialogue: 'Hãy làm quen với Trạm dẫn đường. Khi sẵn sàng, ta có việc cần nhờ.', offerings: ['Q001', 'Q002', 'Q003', 'Q005'] },
  'guide-station': { map: 'JADE_FOREST', x: 360, y: 460, radius: 44, kind: 'checkpoint', name: 'Trạm dẫn đường',
    dialogue: 'Ấn dẫn đường đánh dấu bước đầu tu luyện tại Bích Lâm.', offerings: [] },
  'spirit-altar': { map: 'JADE_FOREST', x: 1260, y: 595, radius: 70, kind: 'altar', name: 'Linh Đài',
    dialogue: 'Linh khí tụ lại quanh đài đá.', offerings: [] },
  'city-guide': { map: 'THIEN_CO_CITY', x: 1190, y: 1150, radius: 98, kind: 'npc', name: 'Tư Nam',
    dialogue: 'Thiên Cơ Thành là khu an toàn. Lối phía đông Bích Lâm dẫn đến Huyền Cơ Di Tích.',
    offerings: ['Q005', 'Q006', 'Q007'] },
  'city-merchant': { map: 'THIEN_CO_CITY', x: 1120, y: 1270, radius: 90, kind: 'npc', name: 'Thương nhân Thiên Cơ',
    dialogue: 'Dược phẩm và trang bị dùng chung bảng giá của Mộc Linh.', offerings: [] },
  'ruins-guide': { map: 'HUYEN_CO_RUINS', x: 505, y: 1485, radius: 84, kind: 'npc', name: 'Trạm khảo sát',
    dialogue: 'Hãy tránh vùng cảnh báo khi cổ máy chuẩn bị tấn công.', offerings: [] },
};
export type Objective = { count: number; text: string } & (
  { kind: 'interact'; target: TargetId } |
  { kind: 'defeat'; enemy: EnemyDefinitionId | readonly EnemyDefinitionId[]; map: RegionCode }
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
  Q005: { name: 'Đường đến Thiên Cơ Thành', description: 'Qua cổng phía tây Bích Lâm rồi gặp Tư Nam.',
    requires: ['Q003'], giver: 'moc-linh', turnIn: 'city-guide', experience: 30n,
    objectives: [{ kind: 'interact', target: 'city-guide', text: 'Gặp Tư Nam tại Thiên Cơ Thành', count: 1 }] },
  Q006: { name: 'Bí mật Huyền Cơ', description: 'Hạ ba vệ binh hoặc tinh anh ở di tích rồi trở về gặp Tư Nam.',
    requires: ['Q003', 'Q005'], giver: 'city-guide', turnIn: 'city-guide', experience: 120n,
    objectives: [{ kind: 'defeat', enemy: ['RUIN_GUARD', 'RUIN_ELITE'], map: 'HUYEN_CO_RUINS', text: 'Hạ vệ binh di tích', count: 3 }] },
  Q007: { name: 'Huyền Cơ thức tỉnh', description: 'Kết liễu Huyền Cơ Khôi Lỗi và báo lại cho Tư Nam.',
    requires: ['Q006'], giver: 'city-guide', turnIn: 'city-guide', experience: 200n,
    objectives: [{ kind: 'defeat', enemy: 'RUIN_BOSS', map: 'HUYEN_CO_RUINS', text: 'Kết liễu Huyền Cơ Khôi Lỗi', count: 1 }] },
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
    obstacleTime(REGIONS[object.map], player, object) === Infinity;
}

export function nearestInteraction(player: Vec2 & { z: number; hp: number }, map: RegionCode = JADE_FOREST.code) {
  let nearest: TargetId | undefined;
  let best = Infinity;
  for (const id of TARGET_IDS) {
    if (!withinInteraction(map, id, player)) continue;
    const object = INTERACTABLES[id];
    const gap = Math.hypot(player.x - object.x, player.y - object.y);
    if (gap < best) { nearest = id; best = gap; }
  }
  return nearest;
}
