import { ITEMS, type ItemCode } from '../../shared/items.ts';
import { MOC_LINH_SHOP, parseShopClient, type Purchase, type ShopAction, type ShopFailure,
  type ShopProduct, type ShopServerMessage } from '../../shared/shopProtocol.ts';
import { button, node } from './dom.ts';
import { inventoryIcon, rarity } from './inventoryUi.ts';

const feedback: Record<ShopFailure, string> = {
  DENIED: 'Hãy đứng gần Mộc Linh để mua hàng.',
  INVALID_PRODUCT: 'Vật phẩm hiện không được bán.',
  INVALID_QUANTITY: 'Số lượng mua không hợp lệ.',
  LEVEL_REQUIRED: 'Nhân vật chưa đạt cấp yêu cầu.',
  FUNDS: 'Không đủ Linh Thạch.',
  FULL: 'Túi đồ đầy.',
  CONFLICT: 'Mã giao dịch đã được dùng cho lượt mua khác.',
  BUSY: 'Máy chủ đang xử lý giao dịch. Hãy kiểm tra lại.',
  UNCONFIRMED: 'Chưa xác nhận được kết quả. Hãy kiểm tra giao dịch.',
  NO_RECEIPT: 'Chưa có biên nhận. Bạn có thể gửi lại cùng giao dịch.',
};
const money = (amount: bigint | string) => BigInt(amount).toLocaleString('vi-VN') + ' Linh Thạch';
const shop = MOC_LINH_SHOP;

export function createShopUi(root: HTMLElement, canvas: HTMLCanvasElement, characterId: string,
  send: (action: ShopAction) => boolean, lockInput: (open: boolean) => void) {
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  const storageKey = 'wql:shop-pending:' + characterId;
  let pending = restore();
  let busy = false;
  let missingReceipt = false;
  let enabled = true;
  let loaded = false;
  let selected: ShopProduct | undefined;
  let review: Purchase | undefined;
  let balance: string | undefined;
  let timer: number | undefined;
  let openTimer: number | undefined;
  let toastTimer: number | undefined;
  let catalogControls: AbortController | undefined;
  const buttons = new Map<ItemCode, HTMLButtonElement>();

  const panel = node('dialog', 'world-dialog panel shop-panel');
  const title = node('h2', 'panel-title', 'Cửa hàng Mộc Linh');
  title.id = 'shop-title';
  panel.setAttribute('aria-labelledby', title.id);
  const wallet = node('p', 'inventory-wallet');
  const list = node('div', 'shop-products');
  const form = node('form', 'shop-order');
  const label = node('label', undefined, 'Số lượng');
  const quantity = node('input');
  quantity.type = 'number';
  quantity.min = '1';
  quantity.step = '1';
  quantity.value = '1';
  quantity.required = true;
  label.append(quantity);
  const total = node('p', 'field-hint');
  const submit = node('button', 'button primary', 'Xem lại đơn mua');
  submit.type = 'submit';
  form.append(label, total, submit);
  const status = node('p', 'quest-feedback');
  status.setAttribute('role', 'status');
  const actions = node('div', 'inventory-actions');
  const check = button('Kiểm tra giao dịch', () => dispatch('shop_status'), 'button secondary', signal);
  const retry = button('Gửi lại giao dịch', () => dispatch('shop_buy'), 'button secondary', signal);
  const close = button('Đóng', () => hide(true), 'button secondary', signal);
  close.autofocus = true;
  actions.append(check, retry, close);
  const toast = node('p', 'loot-toast shop-toast');
  toast.setAttribute('role', 'status');
  toast.hidden = true;
  panel.append(title, wallet, list, form, status, actions);
  root.append(panel, toast);

  function restore(): Purchase | undefined {
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (!raw) return;
      const saved = parseShopClient(JSON.parse(raw));
      if (saved?.type === 'shop_buy') return {
        requestId: saved.requestId, shop: saved.shop, item: saved.item, quantity: saved.quantity,
      };
    } catch { /* The open page can still retain a pending request in memory. */ }
  }

  function persist() {
    try {
      if (pending) sessionStorage.setItem(storageKey, JSON.stringify({ version: 1, type: 'shop_buy', ...pending }));
      else sessionStorage.removeItem(storageKey);
    } catch { /* Keep the request in memory if browser storage is unavailable. */ }
  }

  function announce(message: string) {
    status.textContent = message;
    if (panel.open) return;
    toast.textContent = message;
    toast.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => { toast.hidden = true; }, 5000);
  }

  function render() {
    wallet.textContent = balance === undefined ? 'Đang tải số dư…' : 'Số dư · ' + money(balance);
    for (const [item, control] of buttons) {
      control.setAttribute('aria-pressed', String(selected?.item === item));
      control.disabled = !!pending;
    }
    form.hidden = !selected || !!pending;
    const amount = quantity.valueAsNumber;
    const valid = selected && quantity.validity.valid;
    total.textContent = selected && valid ? 'Tổng cộng · ' + money(BigInt(selected.unitPrice) * BigInt(amount)) : '';
    submit.disabled = !valid;
    submit.textContent = review ? 'Xác nhận mua' : 'Xem lại đơn mua';
    check.hidden = !pending || busy;
    retry.hidden = !pending || busy || !missingReceipt || !loaded;
  }

  function choose(product: ShopProduct) {
    selected = product;
    review = undefined;
    quantity.value = '1';
    quantity.max = String(product.maxQuantity);
    quantity.readOnly = product.maxQuantity === 1;
    status.textContent = '';
    render();
  }

  function hide(focus: boolean) {
    if (!panel.open) return;
    window.clearTimeout(openTimer);
    send({ type: 'shop_close', shop });
    panel.close();
    lockInput(false);
    if (focus) canvas.focus();
  }

  function dispatch(type: 'shop_buy' | 'shop_status') {
    if (!pending || busy) return;
    if (!send({ ...pending, type })) {
      announce(feedback.UNCONFIRMED);
      render();
      return;
    }
    busy = true;
    missingReceipt = false;
    announce(type === 'shop_buy' ? 'Đang xác nhận lượt mua…' : 'Đang kiểm tra biên nhận…');
    render();
    timer = window.setTimeout(() => {
      busy = false;
      announce(feedback.UNCONFIRMED);
      render();
    }, 6000);
  }

  quantity.addEventListener('input', () => { review = undefined; status.textContent = ''; render(); }, { signal });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!selected || !quantity.validity.valid || pending || !loaded) return;
    if (!review) {
      review = { shop, item: selected.item, quantity: quantity.valueAsNumber, requestId: crypto.randomUUID() };
      announce('Mua ' + review.quantity + ' × ' + ITEMS[review.item].name + ' với giá ' +
        money(BigInt(selected.unitPrice) * BigInt(review.quantity)) + '.');
      render();
      return;
    }
    pending = review;
    review = undefined;
    persist();
    dispatch('shop_buy');
    if (busy) close.focus();
  }, { signal });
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
      loaded = false;
      selected = undefined;
      review = undefined;
      buttons.clear();
      catalogControls?.abort();
      list.replaceChildren();
      lockInput(true);
      panel.showModal();
      close.focus();
      announce('Đang tải cửa hàng…');
      render();
      if (!send({ type: 'shop_open', shop })) announce('Cửa hàng chưa sẵn sàng.');
      openTimer = window.setTimeout(() => {
        if (!loaded) announce('Chưa tải được cửa hàng. Hãy mở lại.');
      }, 6000);
    },
    updateBalance(next: string) { balance = next; if (panel.open) render(); },
    receive(message: ShopServerMessage) {
      if (message.type === 'shop_closed') {
        if (panel.open) {
          hide(true);
          announce(message.reason === 'DENIED' ? feedback.DENIED : 'Cửa hàng tạm đóng.');
        }
        return;
      }
      if (message.type === 'shop_catalog') {
        if (!panel.open) return;
        window.clearTimeout(openTimer);
        loaded = message.available;
        catalogControls?.abort();
        catalogControls = new AbortController();
        list.replaceChildren();
        buttons.clear();
        for (const product of message.products) {
          const item = ITEMS[product.item];
          const row = node('article', 'quest-entry shop-product');
          const control = button(item.name, () => choose(product), 'button secondary', catalogControls.signal);
          control.prepend(inventoryIcon(product.item));
          buttons.set(product.item, control);
          row.append(control, node('p', 'field-hint', rarity[item.rarity] + ' · ' + money(product.unitPrice)),
            node('p', undefined, item.description));
          if (product.minLevel) row.append(node('p', 'field-hint', 'Cấp yêu cầu ' + product.minLevel));
          list.append(row);
        }
        announce(loaded ? '' : 'Cửa hàng tạm đóng.');
        if (loaded && message.products[0] && !pending) choose(message.products[0]);
        if (pending && !busy) dispatch('shop_status');
        render();
        return;
      }
      if (message.requestId !== pending?.requestId) return;
      window.clearTimeout(timer);
      busy = false;
      missingReceipt = false;
      if (message.status === 'committed') {
        pending = undefined;
        persist();
        announce('Đã mua ' + message.quantity + ' × ' + ITEMS[message.item].name + ' · ' + money(message.total) + '.');
      } else {
        const { reason } = message;
        missingReceipt = reason === 'NO_RECEIPT';
        if (!missingReceipt && reason !== 'BUSY' && reason !== 'UNCONFIRMED') {
          pending = undefined;
          persist();
        }
        announce(feedback[reason]);
      }
      render();
    },
    enable(next: boolean) {
      enabled = next;
      if (!next) {
        hide(false);
        window.clearTimeout(timer);
        busy = false;
      }
    },
    stop() {
      hide(false);
      lifecycle.abort();
      catalogControls?.abort();
      window.clearTimeout(timer);
      window.clearTimeout(openTimer);
      window.clearTimeout(toastTimer);
      panel.remove();
      toast.remove();
    },
  };
}
