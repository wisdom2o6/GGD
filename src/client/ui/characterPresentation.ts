import type { CharacterDetails } from '../../shared/characters.ts';

export function characterAttributes({ level, experience, stats }: CharacterDetails) {
  return [
    ['Cấp độ', String(level)],
    ['Kinh nghiệm', experience],
    ['Sinh lực cơ bản', String(stats.baseHp)],
    ['Linh lực cơ bản', String(stats.baseMp)],
    ['Tấn công cơ bản', String(stats.baseAttack)],
    ['Phòng thủ cơ bản', String(stats.baseDefense)],
    ['Tỷ lệ chí mạng (0–1)', stats.criticalRate],
    ['Hệ số sát thương chí mạng', '×' + stats.criticalDamage],
    ['Tốc độ di chuyển', String(stats.moveSpeed)],
  ];
}
