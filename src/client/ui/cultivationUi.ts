import { MERIDIANS, REALM_NAMES, type CultivationPosition } from '../../shared/cultivation.ts';
import { parseCultivationClient, type CultivationAction, type CultivationFailure, type CultivationOrder,
  type CultivationServerMessage, type CultivationView } from '../../shared/cultivationProtocol.ts';
import type { InventoryView, ItemCode } from '../../shared/items.ts';
import { button, node } from './dom.ts';
import { inventoryIcon } from './inventoryUi.ts';

const errors: Record<CultivationFailure, string> = {
  DENIED: 'Hãy đứng gần Linh Đài và chờ ít nhất 3 giây sau giao tranh.',
  QUEST: 'Cần hoàn thành Q003 · Cảm ứng linh lực.',
  LEVEL: 'Nhân vật chưa đạt cấp yêu cầu.',
  MATERIALS: 'Thiếu nguyên liệu tu luyện.',
  FUNDS: 'Không đủ Linh Thạch.',
  STALE: 'Cảnh giới đã thay đổi. Hãy mở lại Linh Đài.',
  MAXIMUM: 'Đã đạt cảnh giới tối đa.',
  CONFLICT: 'Mã giao dịch đã được dùng cho thao tác khác.',
  BUSY: 'Máy chủ đang xử lý. Hãy kiểm tra biên nhận.',
  UNCONFIRMED: 'Chưa xác nhận kết quả. Hãy kiểm tra biên nhận.',
  NO_RECEIPT: 'Chưa có biên nhận. Có thể gửi lại cùng giao dịch.',
};
const location = ({ realm, stage }: CultivationPosition) => REALM_NAMES[realm] + ' · Tầng ' + stage;
const number = (value: string | number) => BigInt(value).toLocaleString('vi-VN');

export function createCultivationUi(root: HTMLElement, canvas: HTMLCanvasElement, characterId: string,
  send: (action: CultivationAction) => boolean, lockInput: (open: boolean) => void, level: () => number | undefined) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const key = 'wql:cultivation-pending:' + characterId;
  let pending = restore();
  let enabled = true;
  let opened = false;
  let busy = false;
  let retryAllowed = false;
  let view: CultivationView | undefined;
  let inventory: InventoryView | undefined;
  let questDone: boolean | undefined;
  let timer: number | undefined;
  let openTimer: number | undefined;
  let toastTimer: number | undefined;

  const panel = node('dialog', 'world-dialog panel cultivation-panel');
  const title = node('h2', 'panel-title', 'Tu luyện tại Linh Đài');
  title.id = 'cultivation-title';
  panel.setAttribute('aria-labelledby', title.id);
  const current = node('p', 'inventory-wallet');
  const stages = node('ol', 'cultivation-stages');
  stages.setAttribute('aria-label', 'Chín tầng của cảnh giới hiện tại');
  const requirements = node('ul', 'cultivation-requirements');
  const preview = node('p', 'field-hint');
  const meridians = node('ol', 'cultivation-meridians');
  meridians.setAttribute('aria-label', 'Các mốc kinh mạch');
  const feedback = node('p', 'quest-feedback');
  feedback.setAttribute('role', 'status');
  const advance = button('Tu luyện', () => {
    if (!opened || !view?.next || pending) return;
    pending = { requestId: crypto.randomUUID(), source: view.current, config: view.config };
    persist();
    dispatch('cultivation_advance');
    if (busy) close.focus();
  }, 'button primary', signal);
  const check = button('Kiểm tra biên nhận', () => dispatch('cultivation_status'), 'button secondary', signal);
  const retry = button('Gửi lại giao dịch', () => dispatch('cultivation_advance'), 'button secondary', signal);
  const close = button('Đóng', () => hide(true), 'button secondary', signal);
  close.autofocus = true;
  const controls = node('div', 'inventory-actions');
  controls.append(advance, check, retry, close);
  panel.append(title, current, stages, requirements, preview, node('h3', undefined, 'Mốc kinh mạch'), meridians, feedback, controls);
  const toast = node('p', 'loot-toast');
  toast.setAttribute('role', 'status');
  toast.hidden = true;
  root.append(panel, toast);

  function restore(): CultivationOrder | undefined {
    try {
      const raw = sessionStorage.getItem(key);
      const stored = raw && parseCultivationClient(JSON.parse(raw));
      if (stored && stored.type === 'cultivation_advance') {
        return { requestId: stored.requestId, config: stored.config, source: stored.source };
      }
    } catch { /* Keep the request in memory when storage is unavailable. */ }
  }

  function persist() {
    try {
      if (pending) sessionStorage.setItem(key, JSON.stringify({ version: 1, type: 'cultivation_advance', ...pending }));
      else sessionStorage.removeItem(key);
    } catch { /* Keep the request in memory when storage is unavailable. */ }
  }

  function count(code: ItemCode) {
    return inventory?.items.reduce((sum, item) => sum + (item.slot !== null && item.code === code ? item.quantity : 0), 0);
  }

  function material(code: ItemCode, text: string, required: number) {
    const row = node('li', undefined, text + ' · ' + (count(code) ?? '…') + '/' + required);
    row.prepend(inventoryIcon(code));
    return row;
  }

  function render() {
    if (!panel.open) return;
    current.textContent = view ? location(view.current) : 'Đang đồng bộ cảnh giới…';
    stages.replaceChildren();
    if (view) for (let stage = 1; stage <= 9; stage++) {
      const mark = node('li', undefined, String(stage));
      if (stage <= view.current.stage) mark.dataset.reached = 'true';
      if (stage === view.current.stage) mark.setAttribute('aria-current', 'step');
      stages.append(mark);
    }
    meridians.replaceChildren(...MERIDIANS.map(milestone => {
      const unlocked = view?.unlocked.includes(milestone.id);
      const item = node('li', undefined, milestone.name + ' · ' + (unlocked ? 'Đã mở' : 'Chưa mở'));
      item.dataset.unlocked = String(!!unlocked);
      item.append(node('small', undefined, location(milestone.at)));
      return item;
    }));
    const next = view?.next;
    const quest = questDone === undefined ? 'Đang đồng bộ Q003' : questDone ? 'Đã hoàn thành Q003' : errors.QUEST;
    requirements.replaceChildren(node('li', undefined, quest));
    if (next) {
      requirements.append(node('li', undefined, 'Cấp nhân vật · ' + (level() ?? '…') + '/' + next.costs.level),
        material('LINH_THAO', 'Linh Thảo', next.costs.herb),
        material('LINH_THU_HACH', 'Linh Thú Hạch', next.costs.core),
        node('li', undefined, 'Linh Thạch · ' + (inventory ? number(inventory.balance) : '…') + '/' + number(next.costs.stones)));
      const { maxHp, maxMp, attack, defense } = next.gain;
      preview.textContent = 'Sau khi lên ' + location(next.next) + ' · +' + maxHp + ' Sinh lực tối đa · +' + maxMp +
        ' Linh lực tối đa · +' + attack + ' Công · +' + defense + ' Thủ';
    } else preview.textContent = view ? errors.MAXIMUM : '';
    advance.textContent = next?.major ? 'Đột phá' : 'Tu luyện';
    advance.hidden = !opened || !next || !!pending;
    check.hidden = !pending || busy;
    retry.hidden = !pending || busy || !retryAllowed || !opened;
  }

  function announce(text: string) {
    feedback.textContent = text;
    if (panel.open) return;
    toast.textContent = text;
    toast.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => { toast.hidden = true; }, 4500);
  }

  function dispatch(type: 'cultivation_advance' | 'cultivation_status') {
    if (!pending || busy) return;
    if (!send({ ...pending, type })) { announce(errors.UNCONFIRMED); render(); return; }
    busy = true;
    retryAllowed = false;
    announce(type === 'cultivation_advance' ? 'Đang xác nhận tu luyện…' : 'Đang kiểm tra biên nhận…');
    render();
    timer = window.setTimeout(() => {
      busy = false;
      announce(errors.UNCONFIRMED);
      render();
    }, 6000);
  }

  function hide(focus: boolean) {
    if (!panel.open) return;
    window.clearTimeout(openTimer);
    send({ type: 'cultivation_close' });
    opened = false;
    panel.close();
    lockInput(false);
    if (focus) canvas.focus();
  }

  panel.addEventListener('cancel', event => { event.preventDefault(); hide(true); }, { signal });
  window.addEventListener('keydown', event => {
    if (!panel.open || event.code !== 'Escape' || event.repeat || event.isComposing) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    hide(true);
  }, { signal, capture: true });

  return {
    open() {
      if (!enabled || panel.open || document.querySelector('dialog[open]')) return;
      lockInput(true);
      panel.showModal();
      close.focus();
      announce('Đang xác nhận tương tác với Linh Đài…');
      render();
      if (!send({ type: 'cultivation_open' })) announce(errors.UNCONFIRMED);
      openTimer = window.setTimeout(() => { if (!opened) announce(errors.UNCONFIRMED); }, 6000);
    },
    setQuest(completed: boolean) { questDone = completed; render(); },
    setInventory(next: InventoryView) { inventory = next; render(); },
    refresh: render,
    receive(message: CultivationServerMessage) {
      if (message.type === 'cultivation_closed') {
        if (panel.open) { hide(true); announce(errors.DENIED); }
        return;
      }
      if (message.type === 'cultivation_state') {
        view = message.view;
        if (message.opened && panel.open) {
          opened = true;
          window.clearTimeout(openTimer);
          announce('');
          if (pending && !busy) dispatch('cultivation_status');
        }
        render();
        return;
      }
      if (message.requestId !== pending?.requestId) return;
      window.clearTimeout(timer);
      busy = false;
      retryAllowed = false;
      if (message.status === 'committed') {
        pending = undefined;
        persist();
        announce('Đã tu luyện thành công · ' + location(message.destination));
      } else {
        retryAllowed = message.reason === 'NO_RECEIPT';
        if (!retryAllowed && message.reason !== 'BUSY' && message.reason !== 'UNCONFIRMED') {
          pending = undefined;
          persist();
        }
        announce(errors[message.reason]);
      }
      render();
    },
    enable(next: boolean) {
      enabled = next;
      if (!next) { hide(false); window.clearTimeout(timer); busy = false; }
    },
    stop() {
      hide(false);
      lifetime.abort();
      window.clearTimeout(timer);
      window.clearTimeout(toastTimer);
      panel.remove();
      toast.remove();
    },
  };
}
