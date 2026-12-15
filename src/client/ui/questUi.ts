import { mapPoint } from '../camera.ts';
import type { PlayerSnapshot } from '../../shared/protocol.ts';
import type { QuestOperation, QuestServerMessage } from '../../shared/questProtocol.ts';
import { INTERACTABLES, nearestInteraction, nextObjective, QUESTS, TARGET_IDS, withinInteraction,
  type QuestEntry, type QuestJournal, type TargetId } from '../../shared/quests.ts';
import { JADE_FOREST, PORTALS, PORTAL_IDS } from '../../shared/worldMap.ts';
import { button, node } from './dom.ts';

const statuses = { AVAILABLE: 'Có thể nhận', ACTIVE: 'Đang làm', READY: 'Sẵn sàng trả', COMPLETED: 'Đã hoàn thành' };
const errors = { DENIED: 'Tương tác không còn hợp lệ. Hãy kiểm tra khoảng cách và điều kiện nhiệm vụ.',
  BUSY: 'Đang lưu tiến độ. Hãy thử lại.', UNAVAILABLE: 'Chưa xác nhận được dữ liệu nhiệm vụ. Hãy thử lại.' };

export function createQuestUi(root: HTMLElement, canvas: HTMLCanvasElement, send: (action: QuestOperation) => number | undefined,
  lockInput: (open: boolean) => void, openShop?: () => void, openCultivation?: () => void, usePortal?: () => boolean) {
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  let enabled = true;
  let map = JADE_FOREST;
  let portals = false;
  let journal: QuestJournal = [];
  let loaded = false;
  let nearest: TargetId | undefined;
  let target: TargetId | undefined;
  let awaiting: TargetId | undefined;
  let pending: number | undefined;
  let requestTimeout: number | undefined;
  let panelButtons: AbortController | undefined;
  let feedbackUntil = 0;

  const sidebar = node('aside', 'quest-sidebar');
  sidebar.setAttribute('aria-label', 'Bản đồ nhỏ và theo dõi nhiệm vụ');
  const minimap = node('canvas');
  minimap.width = 160;
  minimap.height = 160;
  minimap.setAttribute('aria-label', 'Bản đồ nhỏ Bích Lâm');
  minimap.setAttribute('role', 'img');
  const ctx = minimap.getContext('2d');
  const tracking = node('p', 'quest-tracker', 'Đang tải nhiệm vụ…');
  const notice = node('p', 'quest-feedback');
  notice.setAttribute('role', 'status');
  notice.hidden = true;
  const journalButton = button('J · Nhật ký', () => show(), 'button secondary', signal);
  const prompt = button('', () => interact(), 'quest-prompt button secondary', signal);
  prompt.hidden = true;
  const panel = node('dialog', 'world-dialog panel quest-panel');
  const title = node('h2', 'panel-title');
  title.id = 'quest-panel-title';
  panel.setAttribute('aria-labelledby', title.id);
  const dialogue = node('p', 'panel-copy');
  const list = node('div', 'quest-list');
  const feedback = node('p', 'quest-feedback');
  feedback.setAttribute('role', 'status');
  const close = button('Đóng', () => hide(true), 'button secondary', signal);
  close.autofocus = true;
  panel.append(title, dialogue, list, feedback, close);
  sidebar.append(minimap, tracking, notice, journalButton);
  root.append(sidebar, prompt, panel);

  function announce(text: string) {
    if (panel.open) feedback.textContent = text;
    else {
      notice.hidden = false;
      notice.textContent = text;
      feedbackUntil = performance.now() + 4500;
    }
  }

  function request(action: QuestOperation) {
    if (!enabled || pending !== undefined) return;
    const requestId = send(action);
    if (requestId === undefined) { announce(errors.UNAVAILABLE); return; }
    pending = requestId;
    if (action.operation === 'interact') awaiting = action.target;
    if (panel.open) {
      feedback.textContent = 'Đang xác nhận…';
      for (const control of list.querySelectorAll('button')) control.disabled = true;
    }
    requestTimeout = window.setTimeout(() => {
      awaiting = undefined;
      pending = undefined;
      if (panel.open) renderPanel();
      announce(errors.UNAVAILABLE);
    }, 9000);
  }

  function interact() {
    if (nearest && !panel.open) request({ operation: 'interact', target: nearest });
  }

  function progressText(entry: QuestEntry) {
    return QUESTS[entry.id].objectives.map((item, index) => item.text + ' · ' + entry.counts[index] + '/' + item.count);
  }

  function submit(entry: QuestEntry, operation: 'accept' | 'turn_in') {
    if (target) request({ operation, target, quest: entry.id });
  }

  function renderPanel() {
    const object = target && INTERACTABLES[target];
    title.textContent = object ? object.name : 'Nhật ký nhiệm vụ';
    dialogue.textContent = object ? object.dialogue : loaded ? '' : 'Đang tải dữ liệu nhiệm vụ…';
    dialogue.hidden = !dialogue.textContent;
    const focused = (document.activeElement as HTMLElement | null)?.dataset.questAction;
    panelButtons?.abort();
    panelButtons = new AbortController();
    const rows = journal.filter(entry => !object || (object.kind === 'npc' ? object.offerings.includes(entry.id) :
      QUESTS[entry.id].objectives.some(item => item.kind === 'interact' && item.target === target && entry.state !== 'AVAILABLE')));
    list.replaceChildren(...rows.map(entry => {
      const definition = QUESTS[entry.id];
      const row = node('article', 'quest-entry');
      row.dataset.quest = entry.id;
      row.dataset.state = entry.state;
      row.append(node('strong', undefined, definition.name), node('p', 'field-hint', statuses[entry.state]),
        node('p', undefined, definition.description),
        ...progressText(entry).map(text => node('p', undefined, text)),
        node('p', 'field-hint', 'Thưởng ' + definition.experience + ' EXP'));
      const canAccept = target === definition.giver && entry.state === 'AVAILABLE';
      const canTurnIn = target === definition.turnIn && entry.state === 'READY';
      if (canAccept || canTurnIn) {
        const action = button(canAccept ? 'Nhận nhiệm vụ' : 'Trả nhiệm vụ',
          () => submit(entry, canAccept ? 'accept' : 'turn_in'), 'button primary', panelButtons!.signal);
        action.dataset.questAction = entry.id;
        action.disabled = pending !== undefined;
        row.append(action);
      }
      return row;
    }));
    if ((target === 'moc-linh' || target === 'city-merchant') && openShop) {
      const shop = button(target === 'city-merchant' ? 'Cửa hàng Thiên Cơ' : 'Cửa hàng Mộc Linh', () => {
        hide(false);
        openShop();
      }, 'button secondary', panelButtons.signal);
      shop.disabled = pending !== undefined;
      list.prepend(shop);
    }
    if (target === 'spirit-altar' && openCultivation) {
      const cultivate = button('Tu luyện tại Linh Đài', () => {
        hide(false);
        openCultivation();
      }, 'button secondary', panelButtons.signal);
      cultivate.disabled = pending !== undefined;
      list.prepend(cultivate);
    }
    if (focused) (list.querySelector<HTMLButtonElement>('[data-quest-action="' + focused + '"]') ?? close).focus();
  }

  function show(at?: TargetId) {
    if (!enabled || (!panel.open && document.querySelector('dialog[open]'))) return;
    target = at;
    feedback.textContent = '';
    renderPanel();
    if (!panel.open) {
      lockInput(true);
      panel.showModal();
      close.focus();
    }
  }

  function hide(focus: boolean) {
    if (!panel.open) return;
    panel.close();
    target = undefined;
    lockInput(false);
    if (focus) canvas.focus();
  }

  const key = (event: KeyboardEvent) => {
    if (!enabled || event.defaultPrevented || event.repeat || event.isComposing) return;
    if (panel.open && (event.code === 'Escape' || event.code === 'KeyJ')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      hide(true);
      return;
    }
    if (panel.open || (event.code !== 'KeyJ' && event.code !== 'KeyF')) return;
    if (document.querySelector('dialog[open]')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.code === 'KeyJ') show();
    else if (!usePortal?.()) interact();
  };
  window.addEventListener('keydown', key, { signal, capture: true });
  panel.addEventListener('cancel', event => { event.preventDefault(); hide(true); }, { signal });

  function drawMap(own?: PlayerSnapshot) {
    if (!ctx) return;
    const p = (position: { x: number; y: number }) => mapPoint(position, map, minimap);
    const scale = minimap.width / map.width;
    ctx.fillStyle = '#183a36';
    ctx.fillRect(0, 0, minimap.width, minimap.height);
    for (const tile of map.terrain) {
      const corner = p(tile);
      ctx.fillStyle = tile.kind === 'path' ? '#63715d' : '#285043';
      ctx.fillRect(corner.x, corner.y, tile.width * scale, tile.height * scale);
    }
    for (const box of map.obstacles) {
      const corner = p(box);
      ctx.fillStyle = box.kind === 'water' ? '#316179' : '#20332e';
      ctx.fillRect(corner.x, corner.y, box.width * scale, box.height * scale);
    }
    const objectives = new Set<TargetId>();
    let hunt = false;
    for (const entry of journal) {
      const definition = QUESTS[entry.id];
      if (entry.state === 'READY') objectives.add(definition.turnIn);
      if (entry.state === 'AVAILABLE') objectives.add(definition.giver);
      if (entry.state !== 'ACTIVE') continue;
      const objective = definition.objectives[nextObjective(entry.id, entry.counts)];
      if (objective?.kind === 'interact') objectives.add(objective.target);
      if (objective?.kind === 'defeat' && objective.map === map.code) hunt = true;
    }
    if (hunt) {
      ctx.fillStyle = '#d6a875';
      for (const spawn of map.enemies) {
        const point = p(spawn);
        ctx.fillRect(point.x - 2, point.y - 2, 4, 4);
      }
    }
    for (const id of TARGET_IDS) {
      if (INTERACTABLES[id].map !== map.code) continue;
      const point = p(INTERACTABLES[id]);
      ctx.fillStyle = objectives.has(id) ? '#ffe29e' : '#9bc8b9';
      ctx.fillRect(point.x - 2, point.y - 2, 5, 5);
    }
    if (portals) for (const id of PORTAL_IDS) {
      const portal = PORTALS[id];
      if (portal.from !== map.code) continue;
      const point = p(portal);
      ctx.strokeStyle = '#81d7ef';
      ctx.strokeRect(point.x - 2, point.y - 2, 5, 5);
    }
    if (!own) return;
    const point = p(own);
    ctx.fillStyle = '#74d8ff';
    ctx.beginPath(); ctx.arc(point.x, point.y, 3, 0, Math.PI * 2); ctx.fill();
  }

  let lastMap = { x: NaN, y: NaN, journal };
  return {
    get journal() { return journal; },
    receive(message: QuestServerMessage) {
      const matched = message.requestId !== undefined && message.requestId === pending;
      const requested = matched ? awaiting : undefined;
      if (matched) {
        clearTimeout(requestTimeout);
        awaiting = undefined;
        pending = undefined;
      }
      if (message.type === 'quest_rejected') {
        if (panel.open) renderPanel();
        announce(errors[message.reason]);
        return;
      }
      const previous = journal;
      journal = message.journal;
      loaded = true;
      const ready = journal.find(entry => entry.state === 'READY' &&
        previous.some(older => older.id === entry.id && older.state === 'ACTIVE'));
      const completed = journal.find(entry => entry.state === 'COMPLETED' &&
        previous.some(older => older.id === entry.id && older.state === 'READY'));
      if (requested && message.target === requested && nearest === requested) show(requested);
      if (panel.open) {
        renderPanel();
        if (matched) feedback.textContent = '';
      }
      if (ready) announce('Đã xong mục tiêu. Hãy gặp ' + INTERACTABLES[QUESTS[ready.id].turnIn].name + '.');
      if (completed) announce('Đã hoàn thành ' + QUESTS[completed.id].name);
    },
    render(player?: PlayerSnapshot, region = JADE_FOREST, expanded = false) {
      if (map !== region || portals !== expanded) {
        map = region;
        portals = expanded;
        lastMap.x = NaN;
        minimap.setAttribute('aria-label', 'Bản đồ nhỏ · ' + map.name);
      }
      const position = player && { x: player.x, y: player.y, hp: player.hp ?? 0, z: player.z ?? 0 };
      nearest = enabled && position ? nearestInteraction(position, map.code) : undefined;
      if (target && (!position || !withinInteraction(map.code, target, position))) {
        hide(true);
        announce('Đã rời phạm vi tương tác.');
      }
      prompt.hidden = !nearest || panel.open;
      const hint = nearest ? 'F · ' + INTERACTABLES[nearest].name : '';
      if (prompt.textContent !== hint) prompt.textContent = hint;
      const tracked = journal.find(entry => entry.state === 'READY' || entry.state === 'ACTIVE') ??
        journal.find(entry => entry.state === 'AVAILABLE');
      const summary = tracked ? QUESTS[tracked.id].name + ' · ' +
        (tracked.state === 'ACTIVE' ? progressText(tracked).join(' / ') : statuses[tracked.state]) :
        loaded ? 'Nhật ký đã đồng bộ' : 'Đang tải nhiệm vụ…';
      if (tracking.textContent !== summary) tracking.textContent = summary;
      if (!notice.hidden && performance.now() >= feedbackUntil) notice.hidden = true;
      if (lastMap.x !== (player?.x ?? 0) || lastMap.y !== (player?.y ?? 0) || lastMap.journal !== journal) {
        drawMap(player);
        lastMap = { x: player?.x ?? 0, y: player?.y ?? 0, journal };
      }
    },
    enable(next: boolean) {
      enabled = next;
      if (!next) {
        awaiting = undefined;
        pending = undefined;
        clearTimeout(requestTimeout);
        hide(false);
      }
    },
    stop() {
      clearTimeout(requestTimeout);
      panelButtons?.abort();
      lifecycle.abort();
      hide(false);
    },
  };
}
