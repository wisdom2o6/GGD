import type { Application, ScreenModel } from './Application.ts';
import { button, node } from './dom.ts';

export function mountWorldScreen(root: HTMLElement, model: ScreenModel, application: Application) {
  const scope = new AbortController();
  const { signal } = scope;
  const stage = node('div', 'world-stage');
  stage.dataset.screen = model.screen;
  const status = node('p', 'world-status');
  status.setAttribute('role', 'status');
  const logout = button('Đăng xuất', () => void application.logout(), 'button secondary', signal);
  const leave = button(model.screen === 'WORLD_LOADING' ? 'Hủy vào thế giới' : 'Về danh sách nhân vật',
    () => application.leaveWorld(), 'button secondary', signal);
  let dialog: HTMLDialogElement | undefined;
  let focus: HTMLElement | undefined;
  let menuOpener: HTMLElement | undefined;
  let admission: HTMLElement | undefined;

  if (model.screen === 'IN_WORLD') {
    const hud = node('header', 'world-hud');
    const character = node('div', 'world-identity');
    admission = node('p', 'field-hint world-admission');
    if (!model.world?.destination) character.append(node('strong', undefined, model.world?.name));
    character.append(status, admission);
    const menuButton = button('Trình đơn', () => {
      menuOpener = menuButton;
      application.world?.setMenu(true);
    }, 'button secondary', signal);
    menuButton.setAttribute('aria-haspopup', 'dialog');
    hud.append(character, menuButton);
    dialog = node('dialog', 'world-dialog panel');
    dialog.setAttribute('aria-labelledby', 'world-menu-title');
    const title = node('h2', 'panel-title', 'Trình đơn');
    title.id = 'world-menu-title';
    const description = node('p', 'panel-copy', 'Thế giới tiếp tục mô phỏng khi mở trình đơn.');
    description.id = 'world-menu-description';
    dialog.setAttribute('aria-describedby', description.id);
    const resume = button('Tiếp tục chơi', () => application.world?.setMenu(false), 'button primary', signal);
    resume.autofocus = true;
    const controls = node('details', 'world-controls');
    controls.append(node('summary', undefined, 'Điều khiển'));
    const keys = node('ul');
    for (const text of ['WASD hoặc phím mũi tên · Di chuyển', 'Space · Nhảy', 'Shift · Dash',
      'Chuột trái · Chém', 'E hoặc chuột phải · Parry', '2 · Tam Kiếm Trận',
      ...(model.world?.destination ? ['F · Tương tác', 'J · Nhật ký nhiệm vụ', 'G · Nhặt', 'B · Túi đồ', 'C · Trang bị'] : [])]) keys.append(node('li', undefined, text));
    controls.append(keys);
    const actions = node('div', 'actions');
    actions.append(resume, controls, leave, logout);
    dialog.append(title, description, actions);
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      application.world?.setMenu(false);
    }, { signal });
    window.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.repeat || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      const world = application.world?.model;
      if (world && !world.menu) {
        const focused = document.activeElement;
        menuOpener = focused === menuButton ? menuButton : undefined;
      }
      if (world) application.world?.setMenu(!world.menu);
    }, { signal });
    stage.append(hud, dialog);
  } else {
    const reconnect = model.screen === 'RECONNECTING';
    const failed = model.screen === 'WORLD_FAILED';
    const panel = reconnect ? node('dialog', 'world-dialog panel') : node('section', 'world-gate panel');
    const title = node('h1', 'panel-title', reconnect ? 'Mất kết nối' : failed ? 'Chưa thể vào thế giới' : 'Vào thế giới');
    title.id = 'world-progress-title';
    title.tabIndex = -1;
    panel.setAttribute('aria-labelledby', title.id);
    panel.append(title, node('p', 'panel-copy', model.world?.name), status);
    if (reconnect) {
      const retention = node('p', 'world-retention',
        'Điều khiển đã tắt. Nhân vật có thể còn trong thế giới và vẫn nhận sát thương.');
      retention.id = 'world-reconnect-description';
      panel.append(retention);
      panel.setAttribute('aria-describedby', retention.id);
      dialog = panel as HTMLDialogElement;
      dialog.addEventListener('cancel', event => event.preventDefault(), { signal });
    }
    if (failed) {
      status.setAttribute('role', 'alert');
      panel.append(node('p', 'panel-copy', 'Về danh sách để kiểm tra nhân vật và thử vào lại.'));
    }
    const actions = node('div', 'actions');
    actions.append(leave, logout);
    panel.append(actions);
    stage.append(panel);
    focus = title;
  }

  root.replaceChildren(stage);
  if (model.screen === 'RECONNECTING') dialog?.showModal();
  if (model.screen === 'IN_WORLD') document.querySelector<HTMLCanvasElement>('#gameCanvas')?.focus();
  else focus?.focus();
  return {
    update(current: ScreenModel) {
      const world = current.world;
      if (!world) return;
      const text = world.status + (world.retryDelayMs !== undefined
        ? ' Lần thử tiếp theo sau khoảng ' + Math.ceil(world.retryDelayMs / 1000) + ' giây.' : '');
      if (status.textContent !== text) status.textContent = text;
      if (admission) admission.textContent = world.admission === 'resumed' ? 'Đã nối lại cùng nhân vật trong thế giới'
        : world.admission === 'fresh' ? 'Đã vào thế giới với thực thể mới' : '';
      if (current.screen === 'IN_WORLD' && dialog) {
        if (world.menu && !dialog.open) dialog.showModal();
        else if (!world.menu && dialog.open) {
          dialog.close();
          (menuOpener ?? document.querySelector<HTMLCanvasElement>('#gameCanvas'))?.focus();
          menuOpener = undefined;
        }
      }
      logout.disabled = current.pending;
      leave.disabled = current.pending;
    },
    unmount() {
      scope.abort();
      if (dialog?.open) dialog.close();
      stage.remove();
    },
  };
}
