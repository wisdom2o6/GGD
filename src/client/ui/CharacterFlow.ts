import { checkCharacterName, type CharacterClass, type CharacterDetails, type CharacterRealm,
  type CharacterRoster } from '../../shared/characters.ts';
import { AuthRequestError, LoginRequired } from '../network/AuthClient.ts';
import { CharacterRequestError, type CharacterClient } from '../network/CharacterClient.ts';
import { authFeedback } from './authFeedback.ts';

export type CharacterApi = Pick<CharacterClient, 'roster' | 'classes' | 'realms' | 'details' | 'create'>;
export type CharacterScreen = 'CHARACTER_LOADING' | 'CHARACTER_SELECT' | 'CHARACTER_CREATE';
type CreationState = 'idle' | 'pending' | 'reconcile';

export interface CharacterView {
  screen: CharacterScreen;
  roster?: CharacterRoster;
  classes?: CharacterClass[];
  realms?: CharacterRealm[];
  selectedId?: string;
  detail?: CharacterDetails;
  loadingDetail: boolean;
  detailError?: string;
  pending: boolean;
  creation: CreationState;
  error?: string;
  notice?: string;
  retryAt?: number;
}

export interface SelectedCharacter {
  readonly accountId: string;
  readonly characterId: string;
}

const messages = {
  INVALID_CHARACTER: 'Thông tin tạo nhân vật chưa hợp lệ.',
  INVALID_CHARACTER_NAME: 'Tên nhân vật chưa hợp lệ.',
  CHARACTER_NAME_CONFLICT: 'Tên nhân vật đã được sử dụng.',
  CHARACTER_QUOTA: 'Tài khoản đã đạt giới hạn nhân vật.',
  CLASS_UNAVAILABLE: 'Hệ phái này hiện chưa mở tạo.',
  CHARACTER_PROFILE_DISABLED: 'Tính năng tạo nhân vật đang tắt.',
  CHARACTER_PROFILE_INVALID: 'Cấu hình khởi tạo nhân vật hiện chưa khả dụng.',
  CHARACTER_NOT_FOUND: 'Nhân vật không còn khả dụng trong tài khoản này.',
  CHARACTER_REQUEST_FAILED: 'Không thể tải dữ liệu nhân vật. Hãy thử lại.',
} as const;

function feedback(error: unknown) {
  const code = error instanceof AuthRequestError ? error.code : '';
  return Object.hasOwn(messages, code) ? messages[code as keyof typeof messages] : authFeedback(error).message;
}

export class CharacterFlow {
  private api: CharacterApi;
  private changed: () => void;
  private rejected: () => void;
  private lifetime = new AbortController();
  private accountId?: string;
  private wantedDetail?: string;
  private detailWorker = false;
  private createdId?: string;
  private creationRetryAt?: number;
  private view: CharacterView = this.initial();

  constructor(api: CharacterApi, changed: () => void, rejected: () => void) {
    this.api = api;
    this.changed = changed;
    this.rejected = rejected;
  }

  get model(): CharacterView { return this.view; }

  get selection(): SelectedCharacter | undefined {
    const { detail, selectedId } = this.view;
    if (this.accountId && this.view.screen === 'CHARACTER_SELECT' && detail && detail.id === selectedId) {
      return { accountId: this.accountId, characterId: detail.id };
    }
  }

  start(accountId: string) {
    this.reset();
    this.accountId = accountId;
    return this.load();
  }

  reset() {
    this.lifetime.abort();
    this.lifetime = new AbortController();
    this.accountId = undefined;
    this.wantedDetail = undefined;
    this.detailWorker = false;
    this.createdId = undefined;
    this.creationRetryAt = undefined;
    this.view = this.initial();
  }

  reload() {
    if (!this.accountId || this.view.pending || (this.view.retryAt ?? 0) > Date.now() ||
        (this.view.screen === 'CHARACTER_CREATE' && this.view.creation !== 'reconcile')) return;
    return this.load();
  }

  openCreation() {
    if (this.view.screen !== 'CHARACTER_SELECT' || this.view.pending || !this.view.roster) return;
    this.wantedDetail = undefined;
    this.patch({ screen: 'CHARACTER_CREATE', detailError: undefined, loadingDetail: false,
      error: undefined, notice: undefined, retryAt: this.creationRetryAt });
  }

  closeCreation() {
    if (this.view.screen !== 'CHARACTER_CREATE' || this.view.creation !== 'idle') return;
    this.patch({ screen: 'CHARACTER_SELECT', error: undefined });
    if (this.view.selectedId && !this.view.detail) void this.select(this.view.selectedId);
  }

  select(id: string) {
    if (this.view.screen !== 'CHARACTER_SELECT' || !this.view.roster?.characters.some(character => character.id === id) ||
        (this.view.selectedId === id && (this.view.loadingDetail || this.view.detail?.id === id))) return;
    this.wantedDetail = id;
    this.patch({ selectedId: id, detail: undefined, detailError: undefined, loadingDetail: true });
    if (!this.detailWorker) return this.readDetails();
  }

  async create(value: string, classId: number) {
    const name = checkCharacterName(value);
    const { roster, classes, screen, creation, retryAt } = this.view;
    if (!this.accountId || screen !== 'CHARACTER_CREATE' || creation !== 'idle' || !name.valid || !roster ||
        (roster.quota !== undefined && roster.characters.length >= roster.quota) ||
        (retryAt ?? 0) > Date.now() || !classes?.some(item => item.id === classId && item.creationAvailable)) return;

    const { signal } = this.lifetime;
    this.patch({ creation: 'pending', error: undefined, notice: undefined });
    try {
      const created = await this.api.create(name.name, classId, signal);
      if (signal.aborted) return;
      this.createdId = created.id;
      await this.load('Đã tạo nhân vật.');
    } catch (error) {
      if (signal.aborted || this.sessionRejected(error)) return;
      const code = error instanceof AuthRequestError ? error.code : '';
      if (code === 'CHARACTER_QUOTA') {
        await this.load(feedback(error));
        return;
      }
      const knownRejection = error instanceof CharacterRequestError &&
        ((error.status >= 400 && error.status < 500 && error.status !== 408) ||
         ['CHARACTER_PROFILE_DISABLED', 'CHARACTER_PROFILE_INVALID', 'DB_BUSY', 'AUTH_HTTP_BUSY'].includes(code));
      let catalog = classes;
      if (['CLASS_UNAVAILABLE', 'CHARACTER_PROFILE_DISABLED'].includes(code)) {
        try {
          catalog = await this.api.classes(signal);
        } catch (catalogError) {
          if (signal.aborted || this.sessionRejected(catalogError)) return;
          catalog = classes.map(item => item.id === classId || code === 'CHARACTER_PROFILE_DISABLED'
            ? { ...item, creationAvailable: false } : item);
        }
      }
      if (signal.aborted) return;
      this.creationRetryAt = error instanceof AuthRequestError ? error.retryAt : undefined;
      this.patch({
        classes: catalog,
        creation: knownRejection ? 'idle' : 'reconcile',
        error: knownRejection ? feedback(error) :
          'Chưa xác nhận được kết quả tạo nhân vật. Tải lại danh sách trước khi gửi yêu cầu mới. ' + feedback(error),
        retryAt: this.creationRetryAt,
      });
    }
  }

  private initial(): CharacterView {
    return { screen: 'CHARACTER_LOADING', loadingDetail: false, pending: false, creation: 'idle' };
  }

  private patch(update: Partial<CharacterView>) {
    this.view = { ...this.view, ...update };
    this.changed();
  }

  private sessionRejected(error: unknown) {
    if (!(error instanceof LoginRequired)) return false;
    this.rejected();
    return true;
  }

  private async load(notice = this.view.notice) {
    const { signal } = this.lifetime;
    const { classes, realms, selectedId } = this.view;
    this.wantedDetail = undefined;
    this.patch({ screen: 'CHARACTER_LOADING', pending: true, creation: 'idle', roster: undefined,
      detail: undefined, loadingDetail: false, detailError: undefined, error: undefined, notice, retryAt: undefined });
    try {
      const roster = await this.api.roster(signal);
      if (signal.aborted) return;
      let nextClasses = classes;
      let nextRealms = realms;
      if (!classes || !realms) {
        // Finish both bounded reads before offering retry or starting a detail request.
        const [classResult, realmResult] = await Promise.allSettled([
          classes ?? this.api.classes(signal), realms ?? this.api.realms(signal),
        ]);
        if (signal.aborted) return;
        if (classResult.status === 'fulfilled') nextClasses = classResult.value;
        if (realmResult.status === 'fulfilled') nextRealms = realmResult.value;
        this.patch({ classes: nextClasses, realms: nextRealms });
        const failures = [classResult, realmResult].filter(result => result.status === 'rejected');
        if (failures.length) throw (failures.find(result => result.reason instanceof LoginRequired) ?? failures[0]).reason;
      }
      const target = this.createdId ?? selectedId;
      this.createdId = undefined;
      this.patch({ screen: 'CHARACTER_SELECT', roster, classes: nextClasses, realms: nextRealms,
        pending: false, selectedId: undefined });
      if (target) void this.select(target);
    } catch (error) {
      if (signal.aborted || this.sessionRejected(error)) return;
      this.patch({ pending: false, error: feedback(error),
        retryAt: error instanceof AuthRequestError ? error.retryAt : undefined });
    }
  }

  private async readDetails() {
    const { signal } = this.lifetime;
    this.detailWorker = true;
    try {
      while (this.wantedDetail && !signal.aborted) {
        const id = this.wantedDetail;
        this.wantedDetail = undefined;
        const current = () => this.view.screen === 'CHARACTER_SELECT' && this.view.selectedId === id && !signal.aborted;
        try {
          const detail = await this.api.details(id, signal);
          if (current() && this.wantedDetail === id) this.wantedDetail = undefined;
          if (current() && detail.id === id) this.patch({ detail, loadingDetail: false });
          else if (current()) this.patch({ selectedId: undefined, detailError: messages.CHARACTER_NOT_FOUND, loadingDetail: false });
        } catch (error) {
          if (signal.aborted || this.sessionRejected(error)) return;
          if (!current()) continue;
          const missing = error instanceof CharacterRequestError && error.status === 404;
          const roster = this.view.roster;
          this.patch({
            detail: undefined, loadingDetail: false, detailError: feedback(error),
            ...(missing && {
              selectedId: undefined,
              roster: roster && { ...roster, characters: roster.characters.filter(character => character.id !== id) },
            }),
          });
        }
      }
    } finally {
      if (!signal.aborted) this.detailWorker = false;
    }
  }
}
