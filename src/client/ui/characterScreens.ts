import { checkCharacterName, type CharacterClass, type CharacterDetails, type CharacterRealm,
  type CharacterSummary } from '../../shared/characters.ts';
import type { Application, ScreenModel } from './Application.ts';
import type { CharacterFlow, CharacterView } from './CharacterFlow.ts';
import { button, composeSafely, link, node } from './dom.ts';
import { characterAttributes } from './characterPresentation.ts';
import { CLASS_PROFILES, isClassCode } from '../../shared/classCombat.ts';

const classShape: Record<string, string> = {
  SWORD_CULTIVATOR: 'M64 13 113 102H15Z M64 37 92 89H36Z M64 22V110 M22 98 106 98',
  SPELL_CULTIVATOR: 'M64 21a43 43 0 1 0 0 86 43 43 0 1 0 0-86Z M64 36a28 28 0 1 0 0 56 28 28 0 1 0 0-56Z M64 12v104M12 64h104',
  FORMATION_MASTER: 'M64 13 108 39v50L64 115 20 89V39Z M64 30 94 47v34L64 98 34 81V47Z M20 39l88 50m0-50L20 89M64 13v102',
};

export function classPreview(code?: string) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 128 128');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('class-preview');
  if (code === 'SPELL_CULTIVATOR') svg.classList.add('spell-preview');
  if (code === 'FORMATION_MASTER') svg.classList.add('formation-preview');
  const path = document.createElementNS(svg.namespaceURI!, 'path');
  path.setAttribute('d', code && Object.hasOwn(classShape, code) ? classShape[code] : 'M64 16 112 64 64 112 16 64Z');
  svg.append(path);
  return svg;
}

function classFor(view: CharacterView, id: number) {
  return view.classes?.find(item => item.id === id);
}

function realmLabel(view: CharacterView, character: CharacterSummary) {
  const realm = view.realms?.find(item => item.id === character.realmId);
  return (realm?.name ?? 'Cảnh giới chưa xác định') + ' · Tầng ' + character.realmStage;
}

function renderDetails(target: HTMLElement, view: CharacterView, detail: CharacterDetails) {
  const school = classFor(view, detail.classId);
  const hero = node('div', 'character-detail-title');
  const identity = node('div');
  identity.append(node('h2', 'character-name', detail.name),
    node('p', 'panel-copy', school?.name ?? 'Hệ phái chưa xác định'), node('p', 'panel-copy', realmLabel(view, detail)));
  hero.append(classPreview(school?.code), identity);
  if (school && isClassCode(school.code) && school.code !== 'SWORD_CULTIVATOR') {
    identity.append(node('p', 'field-hint', 'Chơi tại Bích Lâm · Đấu trường dành cho Kiếm Tu.'));
  }
  const attributes = node('dl', 'character-stats');
  for (const [label, value] of characterAttributes(detail)) {
    const entry = node('div');
    entry.append(node('dt', undefined, label), node('dd', undefined, value));
    attributes.append(entry);
  }
  target.replaceChildren(hero, node('h3', 'character-subheading', 'Thuộc tính gốc'), attributes);
}

function rosterPanel(body: HTMLElement, actions: HTMLElement, flow: CharacterFlow, application: Application, signal: AbortSignal) {
  const grid = node('div', 'character-roster-grid');
  const roster = node('section', 'character-roster');
  const count = node('h2', 'character-subheading');
  const list = node('ul', 'character-list');
  const empty = node('p', 'panel-copy', 'Tài khoản chưa có nhân vật.');
  const quota = node('p', 'character-quota', 'Đã đạt giới hạn nhân vật.');
  const details = node('section', 'character-details');
  details.setAttribute('aria-label', 'Chi tiết nhân vật');
  const detailStatus = node('p', 'panel-copy');
  detailStatus.setAttribute('role', 'status');
  const detailError = node('p', 'feedback error');
  detailError.setAttribute('role', 'alert');
  const detailContent = node('div');
  const retryDetail = button('Thử tải chi tiết lại', () => {
    if (flow.model.selectedId) void flow.select(flow.model.selectedId);
  }, 'text-button', signal);
  const enter = button('Vào thế giới', () => void application.enterWorld(), 'button primary', signal);
  const forest = button('Vào Bích Lâm', () => void application.enterWorld('JADE_FOREST'), 'button secondary', signal);
  const create = button('Tạo nhân vật', () => flow.openCreation(), 'button secondary', signal);
  const refresh = button('Tải lại danh sách', () => void flow.reload(), 'button secondary', signal);
  roster.append(count, list, empty, quota);
  details.append(detailStatus, detailError, detailContent, retryDetail);
  grid.append(roster, details);
  body.append(grid);
  actions.append(enter, forest, create, refresh);
  let renderedRows: CharacterSummary[] | undefined;
  let renderedDetail: CharacterDetails | undefined;
  let choices = new Map<string, HTMLButtonElement>();
  return (view: CharacterView, blocked: boolean) => {
    const rows = view.roster?.characters;
    const limit = view.roster?.quota;
    const full = limit !== undefined && (rows?.length ?? 0) >= limit;
    const school = view.detail && classFor(view, view.detail.classId);
    enter.disabled = blocked || !flow.selection || !!school && school.code !== 'SWORD_CULTIVATOR';
    forest.disabled = blocked || !flow.selection;
    count.textContent = 'Nhân vật · ' + (rows?.length ?? 0) + (limit === undefined ? '' : '/' + limit);
    empty.hidden = !rows || rows.length > 0;
    quota.hidden = !full;
    create.disabled = blocked || full;
    refresh.disabled = blocked || view.loadingDetail;
    if (rows !== renderedRows) {
      renderedRows = rows;
      choices = new Map();
      list.replaceChildren();
      for (const character of rows ?? []) {
        const item = node('li');
        const choice = button('', () => void flow.select(character.id), 'character-choice', signal);
        const school = classFor(view, character.classId);
        const text = node('span');
        const selected = node('span', 'selection-label', 'Đang chọn');
        selected.hidden = true;
        text.append(node('strong', undefined, character.name),
          node('span', 'field-hint', (school?.name ?? 'Hệ phái chưa xác định') + ' · Cấp ' + character.level),
          node('span', 'field-hint', realmLabel(view, character)), selected);
        choice.append(classPreview(school?.code), text);
        choices.set(character.id, choice);
        item.append(choice);
        list.append(item);
      }
    }
    for (const [id, choice] of choices) {
      choice.disabled = blocked;
      choice.setAttribute('aria-pressed', String(id === view.selectedId));
      choice.querySelector<HTMLElement>('.selection-label')!.hidden = id !== view.selectedId;
    }
    const message = view.loadingDetail ? 'Đang tải chi tiết…' :
      view.detail || view.detailError ? '' : rows?.length ? 'Chọn một nhân vật để xem chi tiết.' : '';
    if (detailStatus.textContent !== message) detailStatus.textContent = message;
    if (detailError.textContent !== (view.detailError ?? '')) detailError.textContent = view.detailError ?? '';
    retryDetail.hidden = !view.detailError || !view.selectedId;
    retryDetail.disabled = blocked;
    if (view.detail !== renderedDetail) {
      renderedDetail = view.detail;
      if (renderedDetail) renderDetails(detailContent, view, renderedDetail);
      else detailContent.replaceChildren();
    }
  };
}

function creationPanel(body: HTMLElement, actions: HTMLElement, flow: CharacterFlow, signal: AbortSignal) {
  const form = node('form', 'character-creation');
  form.noValidate = true;
  const fieldset = node('fieldset');
  const legend = node('legend', 'character-subheading', 'Hệ phái');
  const catalog = node('div', 'class-options');
  const preview = node('div', 'class-description');
  const profile = node('p', 'character-quota', 'Hiện chưa có hệ phái nào mở tạo nhân vật.');
  const field = node('div', 'field');
  const label = node('label', undefined, 'Tên nhân vật');
  label.htmlFor = 'character-name';
  const input = node('input');
  input.id = label.htmlFor;
  input.name = 'characterName';
  input.required = true;
  input.autocomplete = 'off';
  input.setAttribute('aria-describedby', 'character-name-help character-name-count character-name-error');
  const hint = node('p', 'field-hint', 'Dùng 3–32 ký tự. Bắt đầu bằng chữ cái, có thể dùng chữ số, dấu cách, dấu gạch nối hoặc dấu nháy đơn.');
  hint.id = 'character-name-help';
  const count = node('p', 'field-hint', '0 / 32 ký tự');
  count.id = 'character-name-count';
  const error = node('p', 'field-error');
  error.id = 'character-name-error';
  error.setAttribute('role', 'alert');
  const submit = node('button', 'button primary', 'Xác nhận tạo nhân vật');
  submit.type = 'submit';
  const back = button('Về danh sách nhân vật', () => flow.closeCreation(), 'text-button', signal);
  const reconcile = button('Tải lại danh sách', () => void flow.reload(), 'button secondary', signal);
  field.append(label, input, hint, count, error);
  fieldset.append(legend, catalog, preview, profile, field, submit);
  form.append(fieldset);
  body.append(form);
  actions.append(back, reconcile);

  const isComposing = composeSafely(form, signal);
  let inspectedId: number | undefined;
  let currentClasses: CharacterClass[] | undefined;
  let currentRealms: CharacterRealm[] | undefined;
  let updateAvailability = () => {};
  const classButtons = new Map<number, HTMLButtonElement>();

  function inspect() {
    const item = currentClasses?.find(option => option.id === inspectedId);
    for (const [id, choice] of classButtons) choice.setAttribute('aria-pressed', String(id === item?.id));
    const text = node('div');
    text.append(node('h3', 'character-subheading', item?.name ?? 'Chọn hệ phái'));
    if (item?.description) text.append(node('p', 'panel-copy', item.description));
    if (item && isClassCode(item.code)) {
      const { primary, signature, style } = CLASS_PROFILES[item.code];
      text.append(node('p', 'field-hint', style), node('p', 'panel-copy', 'Chuột trái · ' + primary + '   |   Phím 2 · ' + signature));
    }
    if (item?.base) {
      const { hp, mp, attack, defense, speed } = item.base;
      text.append(node('p', 'field-hint', 'Sinh lực ' + hp + ' · Linh lực ' + mp + ' · Công ' + attack + ' · Thủ ' + defense + ' · Tốc độ ' + speed));
    }
    if (item) text.append(node('p', 'field-hint',
      item.creationAvailable ? 'Có thể tạo với hệ phái này.' : 'Hệ phái chưa mở tạo.'));
    if (currentRealms?.length) {
      text.append(node('p', 'field-hint', 'Cảnh giới trong danh mục · ' + currentRealms.map(realm => realm.name).join(', ')));
    }
    preview.replaceChildren(classPreview(item?.code), text);
    updateAvailability();
  }

  input.addEventListener('compositionend', () => {
    count.textContent = checkCharacterName(input.value).length + ' / 32 ký tự';
  }, { signal });
  input.addEventListener('input', () => {
    count.textContent = checkCharacterName(input.value).length + ' / 32 ký tự';
    error.textContent = '';
    input.removeAttribute('aria-invalid');
  }, { signal });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (isComposing() || submit.disabled || fieldset.disabled) return;
    const name = checkCharacterName(input.value);
    if (!name.valid) {
      error.textContent = name.length < 3 || name.length > 32
        ? 'Tên cần có từ 3 đến 32 ký tự.' : 'Tên chứa ký tự hoặc dấu phân cách không hợp lệ.';
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return;
    }
    if (inspectedId !== undefined) void flow.create(input.value, inspectedId);
  }, { signal });
  signal.addEventListener('abort', () => form.reset(), { once: true });

  return (view: CharacterView, blocked: boolean) => {
    const waiting = (view.retryAt ?? 0) > Date.now();
    const pending = view.creation === 'pending';
    const needsRoster = view.creation === 'reconcile';
    profile.hidden = !!view.classes?.some(item => item.creationAvailable);
    fieldset.disabled = blocked || pending || needsRoster;
    back.hidden = needsRoster;
    back.disabled = blocked || pending;
    reconcile.hidden = !needsRoster;
    reconcile.disabled = blocked || waiting;
    submit.textContent = pending ? 'Đang tạo nhân vật…' : 'Xác nhận tạo nhân vật';
    updateAvailability = () => {
      submit.disabled = waiting || !currentClasses?.some(item => item.id === inspectedId && item.creationAvailable);
    };
    if (currentClasses !== view.classes || currentRealms !== view.realms) {
      currentClasses = view.classes;
      currentRealms = view.realms;
      classButtons.clear();
      catalog.replaceChildren();
      for (const item of currentClasses ?? []) {
        const choice = button('', () => {
          inspectedId = item.id;
          inspect();
        }, 'class-choice', signal);
        choice.append(classPreview(item.code), node('strong', undefined, item.name),
          node('span', 'field-hint', item.creationAvailable ? 'Mở tạo' : 'Chưa mở tạo'));
        classButtons.set(item.id, choice);
        catalog.append(choice);
      }
      inspect();
    } else {
      updateAvailability();
    }
  };
}

export function characterPanel(model: ScreenModel, application: Application, body: HTMLElement,
  actions: HTMLElement, footer: HTMLElement, signal: AbortSignal) {
  const flow = application.characters!;
  const identity = node('p', 'character-account', 'Tài khoản · ' + (model.account?.username ?? ''));
  const status = node('p', 'feedback notice');
  status.setAttribute('role', 'status');
  const error = node('p', 'feedback error character-error');
  error.setAttribute('role', 'alert');
  body.append(identity, status, error);
  const logout = button('Đăng xuất', () => void application.logout(), 'button secondary', signal);
  const offline = link('?mode=offline', 'Luyện tập offline', 'button secondary', signal);
  footer.append(offline, logout);
  let update: (view: CharacterView, blocked: boolean) => void;
  if (model.screen === 'CHARACTER_SELECT') {
    update = rosterPanel(body, actions, flow, application, signal);
  } else if (model.screen === 'CHARACTER_CREATE') {
    update = creationPanel(body, actions, flow, signal);
  } else {
    const retry = button('Thử tải lại', () => void flow.reload(), 'button primary', signal);
    actions.append(retry);
    update = (view, blocked) => {
      retry.hidden = view.pending || blocked;
      retry.disabled = (view.retryAt ?? 0) > Date.now();
    };
  }
  return (current: ScreenModel) => {
    const view = current.characters;
    if (!view) return;
    const retry = (view.retryAt ?? 0) > Date.now() ? ' Có thể thử lại từ ' +
      new Date(view.retryAt!).toLocaleTimeString('vi-VN') + '.' : '';
    const message = (view.error ?? '') + retry;
    if (error.textContent !== message) error.textContent = message;
    const info = view.pending ? 'Đang tải danh sách và danh mục…' : view.notice ?? '';
    if (status.textContent !== info) status.textContent = info;
    logout.disabled = current.pending || !!current.retryAt;
    logout.textContent = current.pending ? 'Đang xử lý…' : 'Đăng xuất';
    offline.setAttribute('aria-disabled', String(current.pending || view.creation === 'pending'));
    update(view, current.pending);
  };
}
