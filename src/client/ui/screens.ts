import type { RegistrationFields } from '../../shared/authFields.ts';
import type { Application, ScreenModel } from './Application.ts';
import { passwordHint, usernameHint, validateLogin, validateRegistration } from './authFeedback.ts';

import { button, composeSafely, link, node } from './dom.ts';
import { mountWorldScreen } from './worldScreens.ts';

interface FieldDefinition {
  name: keyof RegistrationFields | 'identifier';
  label: string;
  type: 'text' | 'email' | 'password';
  autocomplete: string;
  hint?: string;
}

const loginFields: FieldDefinition[] = [
  { name: 'identifier', label: 'Tên đăng nhập hoặc email', type: 'text', autocomplete: 'username' },
  { name: 'password', label: 'Mật khẩu', type: 'password', autocomplete: 'current-password' },
];
const registerFields: FieldDefinition[] = [
  { name: 'username', label: 'Tên đăng nhập', type: 'text', autocomplete: 'username', hint: usernameHint },
  { name: 'email', label: 'Email', type: 'email', autocomplete: 'email' },
  { name: 'password', label: 'Mật khẩu', type: 'password', autocomplete: 'new-password', hint: passwordHint },
  { name: 'confirmPassword', label: 'Xác nhận mật khẩu', type: 'password', autocomplete: 'new-password' },
];

function formField(definition: FieldDefinition, signal: AbortSignal) {
  const group = node('div', 'field');
  const id = 'auth-' + definition.name;
  const label = node('label', undefined, definition.label);
  label.htmlFor = id;
  const control = node('div', 'field-control');
  const input = node('input');
  input.id = id;
  input.name = definition.name;
  input.type = definition.type;
  input.setAttribute('autocomplete', definition.autocomplete);
  input.required = true;
  input.spellcheck = false;
  input.autocapitalize = 'none';
  if (definition.name === 'identifier') input.inputMode = 'email';
  const error = node('p', 'field-error');
  error.id = id + '-error';
  error.hidden = true;
  control.append(input);
  if (definition.type === 'password') {
    const toggle = button('Hiện', () => {
      const visible = input.type === 'password';
      input.type = visible ? 'text' : 'password';
      toggle.textContent = visible ? 'Ẩn' : 'Hiện';
      toggle.setAttribute('aria-label', (visible ? 'Ẩn ' : 'Hiện ') + definition.label.toLowerCase());
    }, 'reveal', signal);
    toggle.setAttribute('aria-label', 'Hiện ' + definition.label.toLowerCase());
    toggle.setAttribute('aria-controls', id);
    control.append(toggle);
  }
  group.append(label, control);
  if (definition.hint) {
    const hint = node('p', 'field-hint', definition.hint);
    hint.id = id + '-hint';
    group.append(hint);
  }
  function validate(message: string) {
    error.hidden = !message;
    error.textContent = message;
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    const describedBy = [definition.hint && id + '-hint', message && error.id].filter(Boolean).join(' ');
    if (describedBy) input.setAttribute('aria-describedby', describedBy);
    else input.removeAttribute('aria-describedby');
  }
  group.append(error);
  validate('');
  input.addEventListener('input', () => validate(''), { signal });
  return { group, input, validate };
}

function authForm(application: Application, register: boolean, signal: AbortSignal) {
  const form = node('form', 'auth-form');
  const fieldset = node('fieldset');
  const fields = new Map((register ? registerFields : loginFields)
    .map(definition => [definition.name, formField(definition, signal)]));
  for (const field of fields.values()) fieldset.append(field.group);
  const submit = node('button', 'button primary');
  submit.type = 'submit';
  fieldset.append(submit);
  form.noValidate = true;
  form.append(fieldset);
  const isComposing = composeSafely(form, signal);
  let pendingFocus: HTMLElement | undefined;
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (isComposing() || submit.disabled || fieldset.disabled) return;
    const read = (name: FieldDefinition['name']) => fields.get(name)?.input.value ?? '';
    const password = read('password');
    const identifier = read('identifier');
    const registration = {
      username: read('username'), email: read('email'), password, confirmPassword: read('confirmPassword'),
    };
    const errors = register ? validateRegistration(registration) : validateLogin(identifier, password);
    let first: HTMLInputElement | undefined;
    for (const [name, field] of fields) {
      const message = (errors as Partial<Record<FieldDefinition['name'], string>>)[name] ?? '';
      field.validate(message);
      if (message) first ??= field.input;
    }
    if (first) { first.focus(); return; }
    const focused = document.activeElement;
    pendingFocus = focused instanceof HTMLElement && form.contains(focused) ? focused : undefined;
    if (register) void application.register(registration);
    else void application.login(identifier, password);
  }, { signal });
  signal.addEventListener('abort', () => form.reset(), { once: true });
  return {
    form,
    update(model: ScreenModel) {
      fieldset.disabled = model.pending;
      submit.disabled = !!model.retryAt;
      submit.textContent = model.pending ? register ? 'Đang đăng ký…' : 'Đang đăng nhập…'
        : register ? 'Tạo tài khoản' : 'Đăng nhập';
      if (!model.pending && pendingFocus) {
        if (document.activeElement === document.body && !pendingFocus.matches(':disabled')) pendingFocus.focus();
        pendingFocus = undefined;
      }
    },
  };
}

function mountScreen(root: HTMLElement, model: ScreenModel, application: Application, development: boolean) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const stage = node('div', 'app-shell');
  stage.dataset.screen = model.screen;
  const masthead = node('header', 'masthead');
  const brand = node('div', 'brand', 'WQL');
  masthead.append(brand);
  if (development) masthead.append(node('span', 'build-label', 'Bản phát triển'));
  const layout = node('div', 'app-layout');
  const hero = node('div', 'identity');
  const art = document.querySelector<HTMLTemplateElement>('#cultivation-seal');
  if (art) hero.append(art.content.cloneNode(true));
  const landing = model.screen === 'WELCOME' || model.screen === 'BOOTSTRAP';
  const identity = node('div', 'identity-title');
  const subtitle = node('p', 'game-subtitle', 'Aether-Tech Cultivation');
  subtitle.lang = 'en';
  identity.append(node(landing ? 'h1' : 'p', 'game-title', 'Linh Cơ Giới'), subtitle);
  hero.append(identity);
  const panel = node('section', 'panel');
  const heading = node(landing ? 'h2' : 'h1', 'panel-title');
  heading.id = 'screen-title';
  heading.tabIndex = -1;
  panel.setAttribute('aria-labelledby', heading.id);
  const notice = node('p', 'feedback notice');
  notice.setAttribute('role', 'status');
  const alert = node('p', 'feedback error');
  alert.setAttribute('role', 'alert');
  const progress = node('p', 'progress');
  progress.setAttribute('role', 'status');
  const body = node('div', 'panel-body');
  const actions = node('div', 'actions');
  const footer = node('div', 'screen-footer');
  panel.append(heading, notice, alert, body, actions, progress, footer);
  layout.append(hero, panel);
  stage.append(masthead, layout);
  const offline = () => link('?mode=offline', 'Luyện tập offline', 'button secondary', signal);
  const back = () => button('Về trang chính', () => application.navigate('WELCOME'), 'text-button', signal);
  let latestModel = model;
  let updateControls: (current: ScreenModel) => void = () => {};
  switch (model.screen) {
    case 'CHARACTER_LOADING':
    case 'CHARACTER_SELECT':
    case 'CHARACTER_CREATE':
      heading.textContent = model.screen === 'CHARACTER_CREATE' ? 'Tạo nhân vật' : 'Chọn nhân vật';
      body.append(node('p', 'panel-copy', 'Đang mở màn hình nhân vật…'));
      void import('./characterScreens.ts').then(({ characterPanel }) => {
        if (signal.aborted) return;
        body.replaceChildren();
        updateControls = characterPanel(latestModel, application, body, actions, footer, signal);
        updateControls(latestModel);
        stage.dataset.ready = 'true';
      }).catch(() => {
        if (signal.aborted) return;
        body.textContent = 'Không thể mở màn hình nhân vật. Hãy tải lại trang.';
        footer.append(offline(), link(location.href, 'Tải lại trang', 'button secondary', signal));
      });
      break;
    case 'BOOTSTRAP':
      heading.textContent = 'Đang kiểm tra phiên';
      actions.append(offline());
      break;
    case 'WELCOME': {
      heading.textContent = 'Chọn cách chơi';
      if (application.authenticatedMode) {
        actions.append(button('Đăng nhập', () => application.navigate('LOGIN'), 'button primary', signal),
          button('Đăng ký', () => application.navigate('REGISTER'), 'button secondary', signal));
      } else {
        actions.append(link('?mode=guest', 'Chơi online với tư cách khách', 'button primary', signal));
      }
      actions.append(offline());
      const restore = button('Thử khôi phục phiên', () => void application.restore(), 'text-button', signal);
      footer.append(restore);
      updateControls = current => {
        restore.hidden = !current.retrySession;
        restore.disabled = current.pending || !!current.retryAt;
        actions.querySelector('a')?.setAttribute('aria-disabled', String(current.pending));
      };
      break;
    }
    case 'LOGIN':
    case 'REGISTER': {
      const register = model.screen === 'REGISTER';
      heading.textContent = register ? 'Tạo tài khoản' : 'Đăng nhập';
      const form = authForm(application, register, signal);
      body.append(form.form);
      footer.append(button(register ? 'Đã có tài khoản? Đăng nhập' : 'Chưa có tài khoản? Đăng ký',
        () => application.navigate(register ? 'LOGIN' : 'REGISTER'), 'text-button', signal), back());
      updateControls = form.update;
      break;
    }
    case 'AUTHENTICATED_LOBBY': {
      heading.textContent = 'Sảnh tu luyện';
      const username = node('strong', 'account-name', model.account?.username);
      const identity = node('div', 'account');
      identity.append(node('span', 'account-status', 'Đã đăng nhập'), username);
      body.append(identity, node('p', 'panel-copy', 'Khu vực chọn nhân vật sẽ mở trong bản cập nhật sau.'));
      const logout = button('Đăng xuất', () => void application.logout(), 'button primary', signal);
      const practice = offline();
      actions.append(logout, practice);
      updateControls = current => {
        logout.disabled = current.pending || !!current.retryAt;
        logout.textContent = current.pending ? 'Đang đăng xuất…' : 'Đăng xuất';
        practice.setAttribute('aria-disabled', String(current.pending));
      };
      break;
    }
    case 'SESSION_EXPIRED':
      heading.textContent = 'Phiên đã hết hạn';
      body.append(node('p', 'panel-copy', 'Đăng nhập lại để tiếp tục.'));
      actions.append(button('Đăng nhập', () => application.navigate('LOGIN'), 'button primary', signal));
      footer.append(back());
      break;
  }
  root.replaceChildren(stage);
  heading.focus();
  return {
    update(current: ScreenModel) {
      latestModel = current;
      if (notice.textContent !== (current.notice ?? '')) notice.textContent = current.notice ?? '';
      if (alert.textContent !== (current.error ?? '')) alert.textContent = current.error ?? '';
      const message = current.retryAt
        ? 'Có thể thử lại từ ' + new Date(current.retryAt).toLocaleTimeString('vi-VN') + '.'
        : current.pending ? 'Đang xử lý yêu cầu…' : '';
      if (progress.textContent !== message) progress.textContent = message;
      updateControls(current);
    },
    unmount() { lifetime.abort(); stage.remove(); },
  };
}

export function mountApplication(root: HTMLElement, application: Application, development: boolean) {
  let active: ReturnType<typeof mountScreen> | undefined;
  let screen: ScreenModel['screen'] | undefined;
  const unsubscribe = application.subscribe(model => {
    if (screen !== model.screen) {
      active?.unmount();
      active = model.world ? mountWorldScreen(root, model, application) : mountScreen(root, model, application, development);
      screen = model.screen;
    }
    active?.update(model);
  });
  return () => {
    unsubscribe();
    active?.unmount();
    active = undefined;
    application.dispose();
  };
}
