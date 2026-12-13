import type { ConnectionEvent } from '../network/connectionEvents.ts';
import { LoginRequired } from '../network/AuthClient.ts';
import type { SelectedCharacter } from './CharacterFlow.ts';

export interface WorldEntry extends SelectedCharacter {
  name: string;
  accountGeneration: number;
  destination?: 'JADE_FOREST';
}

export type WorldScreen = 'WORLD_LOADING' | 'IN_WORLD' | 'RECONNECTING' | 'WORLD_FAILED';
export interface WorldView {
  screen: WorldScreen;
  destination?: WorldEntry['destination'];
  name: string;
  status: string;
  menu: boolean;
  admission?: 'fresh' | 'resumed';
  retryDelayMs?: number;
}

export interface WorldRuntime {
  stop(): void;
  setMenu(open: boolean): void;
}

export type StartWorld = (entry: WorldEntry, signal: AbortSignal, observe: (event: ConnectionEvent) => void) => Promise<WorldRuntime>;

const stages = {
  connecting: 'Đang kết nối với máy chủ…',
  authenticating: 'Đang xác thực phiên…',
  joining: 'Đang nạp nhân vật…',
  synchronizing: 'Đang đồng bộ thế giới…',
};

const messages: Record<string, string> = {
  SERVER_FULL: 'Máy chủ đang đầy.',
  CHARACTER_NOT_FOUND: 'Nhân vật không còn khả dụng trong tài khoản này.',
  CHARACTER_UNAVAILABLE: 'Nhân vật chưa thể vào thế giới.',
  CONTROLLER_EXISTS: 'Tài khoản đang có nhân vật được điều khiển hoặc còn được giữ trong thế giới.',
  CHARACTER_SAVE_PENDING: 'Máy chủ đang xử lý lượt lưu trước của tài khoản. Hãy chờ trước khi vào lại.',
  CHARACTER_RETENTION_EXPIRED: 'Đã hết thời gian giữ nhân vật. Máy chủ sẽ quyết định lượt vào mới.',
  DB_BUSY: 'Dịch vụ dữ liệu đang bận.',
  CHARACTER_DB_UNAVAILABLE: 'Tạm thời không thể nạp dữ liệu nhân vật.',
  AUTH_BUSY: 'Dịch vụ xác thực đang bận.',
  AUTH_UNAVAILABLE: 'Tạm thời không thể kiểm tra quyền kết nối.',
  AUTH_RATE_LIMITED: 'Máy chủ đang giới hạn tần suất xác thực.',
  AUTH_TIMEOUT: 'Vào thế giới quá thời gian chờ.',
  AUTH_EXPIRED: 'Phiên xác thực trong thế giới đã hết hạn.',
  AUTH_REVOKED: 'Phiên đã bị thu hồi.',
  AUTH_INVALID: 'Phiên không còn hợp lệ. Hãy đăng nhập lại.',
  INVALID_SYNC: 'Không thể hoàn tất đồng bộ ban đầu.',
  SYNC_REQUIRED: 'Máy chủ chưa xác nhận đồng bộ ban đầu.',
  'sync-timeout': 'Đồng bộ ban đầu quá thời gian chờ.',
  'connect-timeout': 'Kết nối quá thời gian chờ.',
  protocol: 'Giao thức máy khách và máy chủ không tương thích.',
  'invalid-url': 'Địa chỉ kết nối không hợp lệ.',
  'runtime-load': 'Không thể mở tài nguyên gameplay. Hãy thử vào lại.',
};

function feedback(reason: string) {
  return Object.hasOwn(messages, reason) ? messages[reason] : 'Kết nối với máy chủ bị gián đoạn.';
}

export class WorldFlow {
  private attempt?: AbortController;
  private runtime?: WorldRuntime;
  private view?: WorldView;
  private entered = false;
  private launch: StartWorld;
  private changed: () => void;
  private rejected: (notice: string) => void;

  constructor(launch: StartWorld, changed: () => void, rejected: (notice: string) => void) {
    this.launch = launch;
    this.changed = changed;
    this.rejected = rejected;
  }

  get model() { return this.view; }

  async enter(entry: WorldEntry) {
    if (this.view) return;
    const attempt = new AbortController();
    this.attempt = attempt;
    this.view = { screen: 'WORLD_LOADING', ...(entry.destination ? { destination: entry.destination } : {}), name: entry.name, status: 'Đang chuẩn bị tài nguyên gameplay…', menu: false };
    this.changed();
    try {
      if (attempt.signal.aborted) return;
      const runtime = await this.launch(entry, attempt.signal, event => {
        if (this.attempt === attempt && !attempt.signal.aborted) this.onConnection(event);
      });
      if (attempt.signal.aborted) runtime.stop();
      else {
        this.runtime = runtime;
        if (this.view?.menu) runtime.setMenu(true);
      }
    } catch (error) {
      if (attempt.signal.aborted) return;
      if (error instanceof LoginRequired) this.onConnection({ phase: 'unauthorized', reason: 'AUTH_INVALID' });
      else this.onConnection({ phase: 'failed', reason: 'runtime-load' });
    }
  }

  setMenu(open: boolean) {
    if (this.view?.screen !== 'IN_WORLD' || this.view.menu === open) return;
    this.runtime?.setMenu(open);
    this.patch({ menu: open });
  }

  stop() {
    this.stopRuntime();
    this.entered = false;
    this.view = undefined;
  }

  private stopRuntime() {
    const attempt = this.attempt;
    const runtime = this.runtime;
    this.attempt = undefined;
    this.runtime = undefined;
    attempt?.abort();
    runtime?.stop();
  }

  private patch(update: Partial<WorldView>) {
    if (!this.view) return;
    this.view = { ...this.view, ...update };
    this.changed();
  }

  private onConnection(event: ConnectionEvent) {
    switch (event.phase) {
      case 'unauthorized':
        this.rejected(feedback(event.reason));
        break;
      case 'failed':
        this.stopRuntime();
        this.patch({ screen: 'WORLD_FAILED', menu: false,
          status: feedback(event.reason) + (event.exhausted ? ' Đã hết lượt thử lại.' : ''), retryDelayMs: undefined });
        break;
      case 'retrying':
        this.patch({ screen: this.entered ? 'RECONNECTING' : 'WORLD_LOADING', menu: false,
          status: feedback(event.reason) + ' Đang chờ thử lại…', retryDelayMs: event.delayMs });
        break;
      case 'ready':
        this.entered = true;
        this.patch({ screen: 'IN_WORLD', status: 'Đã kết nối · Đã đồng bộ', menu: false,
          admission: event.admission, retryDelayMs: undefined });
        break;
      case 'renewing':
        if (this.view?.screen === 'IN_WORLD') this.patch({ status: 'Đã đồng bộ · Đang gia hạn phiên…' });
        break;
      case 'renewed':
        if (this.view?.screen === 'IN_WORLD') this.patch({ status: 'Đã kết nối · Đã đồng bộ' });
        break;
      default:
        this.patch({ status: stages[event.phase], retryDelayMs: undefined });
    }
  }
}
