import type { NetworkClient } from '../network/NetworkClient.ts';
import type { EnemySnapshot, PlayerSnapshot } from '../../shared/protocol.ts';
import type { QuestJournal } from '../../shared/quests.ts';
import { ENEMY_DEFINITIONS, PORTALS, PORTAL_IDS, PORTAL_RADIUS, REGIONS, RUIN_REQUIREMENTS,
  canEnterRuins, obstacleTime, type PortalId } from '../../shared/worldMap.ts';
import { node } from './dom.ts';

const failures = {
  DENIED: 'Cổng không khả dụng trong phiên hiện tại.',
  POSITION_OR_COMBAT: 'Hãy đến gần cổng và đợi 5 giây sau giao tranh.',
  BUSY: 'Đang ghi tiến độ. Hãy thử lại sau khi đồng bộ.',
  LOCKED: RUIN_REQUIREMENTS,
  UNAVAILABLE: 'Điểm đến hiện không còn chỗ hoặc chưa sẵn sàng.',
};

export function createWorldMapUi(root: HTMLElement, canvas: HTMLCanvasElement, network: NetworkClient,
  lockInput: (open: boolean) => void) {
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  const tools = node('aside', 'region-tools');
  const name = node('strong');
  const open = node('button', 'button', 'Bản đồ · M');
  const portal = node('button', 'button primary');
  const status = node('p');
  status.setAttribute('aria-live', 'polite');
  tools.append(name, open, portal, status);

  const boss = node('section', 'region-boss');
  const bossName = node('strong');
  const health = node('progress');
  health.setAttribute('aria-label', 'Sinh lực Huyền Cơ Khôi Lỗi');
  boss.append(bossName, health);
  boss.hidden = true;

  const panel = node('dialog', 'world-dialog panel');
  const title = node('h2', undefined, 'Bản đồ thế giới');
  title.id = 'region-panel-title';
  panel.setAttribute('aria-labelledby', title.id);
  const list = node('ol');
  const close = node('button', 'button', 'Đóng · Esc');
  panel.append(title, list, close);
  root.append(tools, boss, panel);
  let enabled = true;
  let nearby: PortalId | undefined;
  let renderedMap = '';
  let defeatedAt = 0;
  let defeatText = '';
  const alive = new Set<string>();

  function travel() {
    if (!enabled || !nearby || panel.open || !network.travel(nearby)) return false;
    return true;
  }
  function hide() {
    if (!panel.open) return;
    panel.close();
    lockInput(false);
    canvas.focus();
  }
  function show() {
    if (!enabled || panel.open || document.querySelector('dialog[open]')) return;
    panel.showModal();
    lockInput(true);
    close.focus();
  }
  open.addEventListener('click', show, { signal });
  close.addEventListener('click', hide, { signal });
  portal.addEventListener('click', travel, { signal });
  panel.addEventListener('cancel', event => { event.preventDefault(); hide(); }, { signal });
  window.addEventListener('keydown', event => {
    if (!enabled || event.defaultPrevented || event.repeat || event.isComposing) return;
    if ((event.code === 'Escape' || event.code === 'KeyM') && panel.open) {
      event.preventDefault();
      event.stopImmediatePropagation();
      hide();
    } else if (event.code === 'KeyM' && !document.querySelector('dialog[open]')) {
      event.preventDefault();
      show();
    }
  }, { signal, capture: true });

  const setText = (element: HTMLElement, text: string) => {
    if (element.textContent !== text) element.textContent = text;
  };
  return {
    travel,
    render(own?: PlayerSnapshot, enemies: readonly EnemySnapshot[] = [], journal: QuestJournal = [], now = 0) {
      const map = network.region && REGIONS[network.region];
      const unlocked = canEnterRuins(network.progress, journal.some(entry => entry.id === 'Q003' && entry.state === 'COMPLETED'));
      const mapKey = (map?.code ?? '') + unlocked;
      if (mapKey !== renderedMap) {
        renderedMap = mapKey;
        list.replaceChildren(...[REGIONS.THIEN_CO_CITY, REGIONS.JADE_FOREST, REGIONS.HUYEN_CO_RUINS].map(region =>
          node('li', undefined, region.name + (region === map ? ' · Vị trí hiện tại' :
            region.code === 'HUYEN_CO_RUINS' && !unlocked ? ' · Đã khóa · ' + RUIN_REQUIREMENTS : ''))));
      }
      nearby = enabled && !network.travelingTo && map && own?.hp && (own.z ?? 0) <= 1 ? PORTAL_IDS.find(id => {
        const entry = PORTALS[id];
        return entry.from === map.code && Math.hypot(entry.x - own.x, entry.y - own.y) <= PORTAL_RADIUS &&
          obstacleTime(map, own, entry) === Infinity;
      }) : undefined;
      const destination = nearby && REGIONS[PORTALS[nearby].to];
      portal.hidden = !destination;
      if (destination) setText(portal, 'F · ' + destination.name +
        (destination.code === 'HUYEN_CO_RUINS' && !unlocked ? ' · Đã khóa' : ''));
      setText(name, map ? map.name + (map.combat === 'SAFE' ? ' · Khu an toàn' : '') : '');
      const living = new Set<string>();
      for (const enemy of enemies) {
        if (enemy.hp) living.add(enemy.generation);
        else if (alive.has(enemy.generation)) {
          defeatText = 'Đã hạ ' + ENEMY_DEFINITIONS[enemy.definition].name;
          defeatedAt = now;
        }
      }
      alive.clear();
      for (const generation of living) alive.add(generation);
      const target = enemies.find(enemy => enemy.definition === 'RUIN_BOSS');
      boss.hidden = !target || !own || Math.hypot(target.x - own.x, target.y - own.y) > 720;
      if (target && !boss.hidden) {
        setText(bossName, target.hp ? 'Huyền Cơ Khôi Lỗi · Pha ' + target.phase +
          (target.warning?.kind === 'shockwave' ? ' · Sóng xung kích' : '') : 'Huyền Cơ Khôi Lỗi · Đang hồi sinh');
        health.max = target.maxHp;
        health.value = target.hp;
      }
      setText(status, network.travelingTo ? 'Đang đồng bộ ' + REGIONS[network.travelingTo].name + '…' :
        network.travelFailure ? failures[network.travelFailure] :
        destination?.code === 'HUYEN_CO_RUINS' && !unlocked ? RUIN_REQUIREMENTS :
        defeatText && now - defeatedAt < 3000 ? defeatText : '');
    },
    enable(next: boolean) { enabled = next; if (!next) hide(); },
    stop() { lifecycle.abort(); hide(); tools.remove(); boss.remove(); panel.remove(); },
  };
}
