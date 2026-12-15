import type { PlayerSnapshot } from '../../shared/protocol.ts';
import type { CharacterProgress } from '../../shared/rpg.ts';
import { MERIDIANS, cultivationBonus, isCultivationPosition, unlockedMeridians } from '../../shared/cultivation.ts';
import { JADE_FOREST } from '../../shared/worldMap.ts';
import { node } from './dom.ts';
import { ADVANCED_SKILLS, CLASS_BINDINGS, CLASS_PROFILES, type ClassCombatView } from '../../shared/classCombat.ts';
import { RPG_PROFILE } from '../../shared/rpg.ts';

function resource(label: string) {
  const row = node('label', 'rpg-meter');
  const text = node('span', undefined, label);
  const meter = node('progress');
  meter.max = 1000;
  meter.value = 0;
  row.append(text, meter);
  return {
    row,
    set(display: string, ratio: number) {
      const title = label + ' · ' + display;
      if (text.textContent !== title) text.textContent = title;
      const value = Math.round(Math.max(0, Math.min(1, ratio)) * meter.max);
      if (meter.value !== value) meter.value = value;
    },
  };
}

export function createRpgHud(name: string, expanded = false) {
  const element = node('aside', 'rpg-hud');
  element.setAttribute('aria-label', 'Chỉ số trong thế giới');
  const identity = node('strong', undefined, name);
  const realm = node('p');
  const location = node('p', 'rpg-location', JADE_FOREST.name);
  location.hidden = expanded;
  const school = node('p', 'rpg-school');
  const skills = node('p', 'field-hint');
  const status = node('p', 'field-hint');
  const hp = resource('Sinh lực');
  const mp = resource('Linh lực');
  const exp = resource('Kinh nghiệm');
  const panel = node('details');
  const list = node('dl');
  panel.append(node('summary', undefined, 'Chỉ số nhân vật'), list);
  const notice = node('p', 'rpg-notice');
  notice.setAttribute('role', 'status');
  element.append(identity, school, realm, location, hp.row, mp.row, exp.row, skills, status, panel, notice);

  let previous: CharacterProgress | undefined;
  function text(el: HTMLElement, value: string) {
    if (el.textContent !== value) el.textContent = value;
  }
  return {
    element,
    render(progress: CharacterProgress | undefined, player: PlayerSnapshot | undefined,
      feedback: { expiresAt: number; text: string } | undefined, now: number, combat?: ClassCombatView['players'][number], safe = false) {
      text(notice, feedback && feedback.expiresAt > now ? feedback.text : '');
      if (player?.hp !== undefined && player.maxHp !== undefined) {
        hp.set(player.hp + '/' + player.maxHp, player.hp / player.maxHp);
      }
      if (player?.rpg) {
        const { mp: current, maxMp } = player.rpg;
        mp.set(current + '/' + maxMp, maxMp ? current / maxMp : 0);
      }
      const code = progress?.classCode;
      if (code) {
        const profile = CLASS_PROFILES[code];
        const cost = code === 'SWORD_CULTIVATOR' ? RPG_PROFILE.swordVolleyCost : ADVANCED_SKILLS[CLASS_BINDINGS[code].SKILL_2].mp;
        const cooldown = (ms: number | undefined) => ms ? ' · ' + (Math.ceil(ms / 100) / 10).toLocaleString('vi-VN') + ' giây' : '';
        text(school, profile.name);
        skills.hidden = safe;
        text(skills, 'Chuột trái · ' + profile.primary + cooldown(combat?.primaryMs) +
          ' | 2 · ' + profile.signature + ' · ' + cost + ' MP' + cooldown(combat?.skillMs));
        text(status, combat?.shielded ? 'Hộ Linh Trận đang giảm sát thương' : '');
      }
      if (!progress || progress === previous) return;
      previous = progress;
      text(identity, progress.name + ' · Cấp ' + progress.level);
      text(realm, progress.realm + ' · Tầng ' + progress.realmStage);
      const required = progress.nextLevelExp && BigInt(progress.nextLevelExp);
      const available = BigInt(progress.experience);
      exp.set(required ? progress.experience + '/' + required : progress.experience + ' · Cấp tối đa',
        required ? Number(available < required ? available : required) / Number(required) : 1);
      const { base, effective } = progress;
      const cultivation = { realm: progress.realmCode, stage: progress.realmStage };
      const cultivationRows = [];
      if (isCultivationPosition(cultivation)) {
        const bonus = cultivationBonus(cultivation);
        cultivationRows.push(
          ['Tu luyện', '+' + bonus.maxHp + ' HP · +' + bonus.maxMp + ' MP · +' + bonus.attack + ' Công · +' + bonus.defense + ' Thủ'],
          ['Mốc kinh mạch', unlockedMeridians(cultivation).length + '/' + MERIDIANS.length],
        );
      }
      list.replaceChildren(...[
        ['Sinh lực gốc / tối đa', base.baseHp + ' / ' + effective.maxHp],
        ['Linh lực gốc / tối đa', base.baseMp + ' / ' + effective.maxMp],
        ['Công gốc / hiệu dụng', base.baseAttack + ' / ' + effective.attack],
        ['Thủ gốc / hiệu dụng', base.baseDefense + ' / ' + effective.defense],
        ['Tỷ lệ chí mạng', (base.criticalRate * 100).toLocaleString('vi-VN') + '%'],
        ['Hệ số chí mạng', base.criticalDamage.toLocaleString('vi-VN') + '×'],
        ['Tốc độ hiệu dụng', effective.moveSpeed.toLocaleString('vi-VN')],
        ...cultivationRows,
      ].flatMap(([label, value]) => [node('dt', undefined, label), node('dd', undefined, value)]));
    },
  };
}
