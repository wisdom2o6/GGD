import { EQUIPMENT_SLOTS, INVENTORY_CAPACITY, ITEMS, PICKUP_RADIUS, itemIcon, lootName,
  type GroundDrop, type InventoryView, type ItemCode, type OwnedItem } from '../../shared/items.ts';
import type { InventoryOperation, InventoryServerMessage } from '../../shared/inventoryProtocol.ts';
import type { PlayerSnapshot } from '../../shared/protocol.ts';
import type { CharacterProgress } from '../../shared/rpg.ts';
import { JADE_FOREST, obstacleTime } from '../../shared/worldMap.ts';
import { withinInteraction } from '../../shared/quests.ts';
import { button, node } from './dom.ts';

const slotLabels = { WEAPON: 'Vũ khí', ARMOR: 'Áo giáp', ACCESSORY: 'Phụ kiện' };
export const rarity = { COMMON: 'Phổ thông', UNCOMMON: 'Không phổ thông', RARE: 'Hiếm', EPIC: 'Sử thi' };
const feedbackText = { DENIED: 'Thao tác không hợp lệ hoặc đã hết hạn.', FULL: 'Túi đồ đầy.',
  COOLDOWN: 'Đan dược đang hồi.', FULL_RESOURCE: 'Chỉ số này đang đầy.', BUSY: 'Đang lưu. Hãy thử lại.',
  UNAVAILABLE: 'Chưa xác nhận được thao tác. Có thể thử lại.' };
type Mode = 'bag' | 'equipment';
type Request = { id: string; operation: InventoryOperation };

export function inventoryIcon(code: ItemCode) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  shape.setAttribute('href', itemIcon(code));
  svg.append(shape);
  return svg;
}

export function createInventoryUi(root: HTMLElement, canvas: HTMLCanvasElement,
  send: (id: string, operation: InventoryOperation) => boolean, setOpen: (open: boolean) => void) {
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  let view: InventoryView | undefined;
  let drops: GroundDrop[] = [];
  let mode: Mode = 'bag';
  let selected: string | undefined;
  let moving = false;
  let enabled = true;
  let guide = false;
  let nearest: GroundDrop | undefined;
  let progress: CharacterProgress | undefined;
  let pending: Request | undefined;
  let retry: Request | undefined;
  let timeout: number | undefined;
  let noticeUntil = 0;
  let controls: AbortController | undefined;

  const shortcuts = node('div', 'inventory-shortcuts');
  shortcuts.append(button('B · Túi đồ', () => show('bag'), 'button secondary', signal),
    button('C · Trang bị', () => show('equipment'), 'button secondary', signal));
  const prompt = button('', () => pickup(), 'loot-prompt button secondary', signal);
  prompt.hidden = true;
  const toast = node('p', 'loot-toast');
  toast.setAttribute('role', 'status');
  toast.hidden = true;
  const panel = node('dialog', 'world-dialog panel inventory-panel');
  panel.setAttribute('aria-labelledby', 'inventory-title');
  const title = node('h2', 'panel-title');
  title.id = 'inventory-title';
  const wallet = node('p', 'inventory-wallet');
  const contents = node('div', 'inventory-contents');
  const feedback = node('p', 'quest-feedback');
  feedback.setAttribute('role', 'status');
  const close = button('Đóng', () => hide(true), 'button secondary', signal);
  const footer = node('div', 'inventory-actions');
  footer.append(button('Túi đồ', () => show('bag'), 'button secondary', signal),
    button('Trang bị', () => show('equipment'), 'button secondary', signal), close);
  panel.append(title, wallet, contents, feedback, footer);
  root.append(shortcuts, prompt, toast, panel);

  function announce(text: string) {
    if (panel.open) feedback.textContent = text;
    else {
      toast.textContent = text;
      toast.hidden = false;
      noticeUntil = performance.now() + 4000;
    }
  }

  function dispatch(request: Request) {
    if (pending || !enabled) return;
    if (!send(request.id, request.operation)) { announce(feedbackText.UNAVAILABLE); return; }
    pending = request;
    announce('Đang xác nhận…');
    if (panel.open) rebuild();
    timeout = window.setTimeout(() => {
      retry = pending;
      pending = undefined;
      if (panel.open) rebuild();
      announce(feedbackText.UNAVAILABLE);
    }, 9000);
  }

  function submit(operation: InventoryOperation) {
    const request = retry && JSON.stringify(retry.operation) === JSON.stringify(operation) ?
      retry : { id: crypto.randomUUID(), operation };
    dispatch(request);
  }

  function pickup() {
    if (nearest && !document.querySelector('dialog[open]')) submit({ operation: 'pickup', dropId: nearest.id });
  }

  function show(next: Mode) {
    if (!enabled || (!panel.open && document.querySelector('dialog[open]'))) return;
    mode = next;
    moving = false;
    feedback.textContent = '';
    rebuild();
    if (!panel.open) {
      setOpen(true);
      panel.showModal();
      close.focus();
    }
  }

  function hide(focus: boolean) {
    if (!panel.open) return;
    panel.close();
    setOpen(false);
    if (focus) canvas.focus();
  }

  function select(item?: OwnedItem) {
    selected = item?.id;
    moving = false;
    rebuild();
  }

  function rebuild() {
    const focus = (document.activeElement as HTMLElement | null)?.dataset.inventoryFocus;
    controls?.abort();
    controls = new AbortController();
    const action = (name: string, run: () => void, key: string) => {
      const control = button(name, run, 'button secondary', controls!.signal);
      control.disabled = !!pending;
      control.dataset.inventoryFocus = key;
      return control;
    };
    title.textContent = mode === 'bag' ? 'Túi đồ' : 'Trang bị';
    wallet.textContent = view ? 'Linh Thạch · ' + BigInt(view.balance).toLocaleString('vi-VN') : 'Đang tải túi đồ…';
    contents.replaceChildren();
    if (!view) return;
    const chosen = view.items.find(item => item.id === selected);
    if (mode === 'bag') {
      const grid = node('div', 'inventory-grid');
      grid.setAttribute('aria-label', '30 ô túi đồ');
      const bag = new Map(view.items.filter(item => item.slot !== null).map(item => [item.slot, item]));
      for (let index = 0; index < INVENTORY_CAPACITY; index++) {
        const item = bag.get(index);
        const cell = action('', () => {
          if (moving && chosen && chosen.slot !== index) submit({ operation: 'move', itemId: chosen.id, to: index });
          else select(item);
        }, 'slot-' + index);
        cell.className = 'inventory-cell';
        cell.dataset.slot = String(index);
        cell.setAttribute('aria-label', item ? ITEMS[item.code].name + ', ' + item.quantity + ', ô ' + (index + 1) : 'Ô trống ' + (index + 1));
        cell.setAttribute('aria-pressed', String(!!item && item.id === selected));
        if (item) {
          cell.dataset.item = item.code;
          cell.append(inventoryIcon(item.code), node('span', undefined, String(item.quantity)));
        }
        grid.append(cell);
      }
      contents.append(node('p', 'field-hint', bag.size + ' / ' + INVENTORY_CAPACITY + ' ô đã dùng'), grid);
      if (!view.starterClaimed && BigInt(view.balance) >= 5n) {
        const supply = action('Nhận hành trang từ Mộc Linh', () => submit({ operation: 'starter' }), 'starter');
        supply.disabled ||= !guide;
        contents.append(supply);
        if (!guide) contents.append(node('p', 'field-hint', 'Đến gần Mộc Linh để nhận hành trang.'));
      }
    } else {
      const equipment = node('div', 'inventory-equipment');
      for (const slot of EQUIPMENT_SLOTS) {
        const item = view.items.find(candidate => candidate.equipped === slot);
        const row = action(slotLabels[slot] + ' · ' + (item ? ITEMS[item.code].name : 'Trống'), () => select(item), slot);
        row.dataset.equipped = slot;
        if (item) row.prepend(inventoryIcon(item.code));
        equipment.append(row);
      }
      contents.append(equipment);
    }
    const stats = progress?.effective;
    if (stats && (mode === 'equipment' || chosen?.equipped || (chosen && ITEMS[chosen.code].slot))) {
      const next = chosen && ITEMS[chosen.code].slot ? ITEMS[chosen.code] : undefined;
      const replaced = next && !chosen?.equipped ? view.items.find(item => item.equipped === next.slot) : undefined;
      const base = replaced ? ITEMS[replaced.code].modifiers : undefined;
      const fields = [['attack', 'Công'], ['defense', 'Thủ'], ['maxHp', 'Sinh lực tối đa'], ['maxMp', 'Linh lực tối đa']] as const;
      const lines = fields.map(([key, name]) => {
        const difference = (chosen?.equipped ? -(next?.modifiers?.[key] ?? 0) :
          (next?.modifiers?.[key] ?? 0) - (base?.[key] ?? 0));
        return name + ' ' + stats[key] + (difference ? ' → ' + (stats[key] + difference) : '');
      });
      contents.append(node('p', 'inventory-stats', lines.join(' · ')));
    }
    if (chosen) {
      const definition = ITEMS[chosen.code];
      const detail = node('section', 'inventory-detail');
      detail.append(node('strong', undefined, definition.name), node('p', 'field-hint', rarity[definition.rarity]),
        node('p', undefined, definition.description));
      if (chosen.equipped) detail.append(action('Tháo', () => submit({ operation: 'unequip', itemId: chosen.id }), 'unequip'));
      else {
        if (definition.slot) {
          const equip = action('Trang bị', () => submit({ operation: 'equip', itemId: chosen.id }), 'equip');
          if (definition.allowedClass && progress?.classCode && definition.allowedClass !== progress.classCode) equip.disabled = true;
          detail.append(equip);
        }
        if (definition.effect) detail.append(action('Dùng', () => submit({ operation: 'use', itemId: chosen.id }), 'use'));
        detail.append(action(moving ? 'Chọn ô đích' : 'Đổi ô', () => { moving = !moving; rebuild(); }, 'move'));
      }
      contents.append(detail);
    }
    if (retry && !pending) contents.append(action('Thử lại thao tác', () => dispatch(retry!), 'retry'));
    if (focus) (contents.querySelector<HTMLButtonElement>('[data-inventory-focus="' + focus + '"]') ?? close).focus();
  }

  window.addEventListener('keydown', event => {
    if (!enabled || event.defaultPrevented || event.repeat || event.isComposing) return;
    if (panel.open && event.code === 'Escape') {
      event.preventDefault(); event.stopImmediatePropagation(); hide(true); return;
    }
    if (!panel.open && document.querySelector('dialog[open]')) return;
    if (!['KeyB', 'KeyC', 'KeyG'].includes(event.code)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.code === 'KeyG') pickup();
    else {
      const next = event.code === 'KeyB' ? 'bag' : 'equipment';
      if (panel.open && next === mode) hide(true);
      else show(next);
    }
  }, { signal, capture: true });
  panel.addEventListener('cancel', event => { event.preventDefault(); hide(true); }, { signal });

  return {
    get loot() { return drops; },
    receive(message: InventoryServerMessage) {
      const match = message.requestId !== undefined && message.requestId === pending?.id;
      if (match) {
        clearTimeout(timeout);
        pending = undefined;
        moving = false;
      }
      if (message.requestId === retry?.id) retry = undefined;
      if (message.type === 'inventory_rejected') {
        if (panel.open) rebuild();
        announce(feedbackText[message.reason]);
        return;
      }
      view = message.inventory;
      if (panel.open) rebuild();
      if (message.acquired) announce('Đã nhặt ' + message.acquired.quantity + ' ' + lootName(message.acquired.code));
      else if (match) announce('Đã xác nhận.');
    },
    render(own: PlayerSnapshot | undefined, latest: CharacterProgress | undefined, map = JADE_FOREST) {
      const now = Date.now();
      drops = enabled ? (view?.drops ?? []).filter(drop => drop.expiresAt > now && (drop.mapId ?? JADE_FOREST.id) === map.id) : [];
      const player = own && { x: own.x, y: own.y, hp: own.hp ?? 0, z: own.z ?? 0 };
      const nextGuide = !!player && withinInteraction(JADE_FOREST.code, 'moc-linh', player);
      if (nextGuide !== guide || latest !== progress) {
        guide = nextGuide;
        progress = latest;
        if (panel.open) rebuild();
      }
      nearest = undefined;
      let gap = Infinity;
      if (player?.hp && player.z <= 24) for (const drop of drops) {
        const distance = Math.hypot(player.x - drop.x, player.y - drop.y);
        if (distance > PICKUP_RADIUS || distance > gap || obstacleTime(map, player, drop) < Infinity) continue;
        if (distance === gap && nearest && (nearest.code === 'LINH_THACH' ||
            (drop.code !== 'LINH_THACH' && nearest.id < drop.id))) continue;
        nearest = drop;
        gap = distance;
      }
      prompt.hidden = !nearest || panel.open;
      const hint = nearest ? 'G · Nhặt ' + lootName(nearest.code) : '';
      if (prompt.textContent !== hint) prompt.textContent = hint;
      if (!toast.hidden && performance.now() >= noticeUntil) toast.hidden = true;
    },
    enable(next: boolean) {
      enabled = next;
      shortcuts.hidden = !next;
      if (!next) {
        hide(false);
        clearTimeout(timeout);
        if (pending) retry = pending;
        pending = undefined;
        drops = [];
      }
    },
    stop() {
      clearTimeout(timeout);
      hide(false);
      controls?.abort();
      lifecycle.abort();
    },
  };
}
