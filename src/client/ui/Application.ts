import type { RegistrationFields } from '../../shared/authFields.ts';
import { AuthRequestError, LoginRequired, type AccountSession, type AuthClient } from '../network/AuthClient.ts';
import { authFeedback, validateLogin, validateRegistration } from './authFeedback.ts';
import { CharacterFlow, type CharacterScreen, type CharacterView } from './CharacterFlow.ts';
import { WorldFlow, type StartWorld, type WorldEntry, type WorldScreen, type WorldView } from './WorldFlow.ts';

const transitions = {
  BOOTSTRAP: ['WELCOME', 'AUTHENTICATED_LOBBY'],
  WELCOME: ['LOGIN', 'REGISTER', 'BOOTSTRAP'],
  LOGIN: ['WELCOME', 'REGISTER', 'AUTHENTICATED_LOBBY'],
  REGISTER: ['WELCOME', 'LOGIN'],
  AUTHENTICATED_LOBBY: ['WELCOME', 'SESSION_EXPIRED'],
  SESSION_EXPIRED: ['WELCOME', 'LOGIN'],
} as const;

type AccountScreen = keyof typeof transitions;
export type Screen = AccountScreen | CharacterScreen | WorldScreen;
type Operation = 'restore' | 'login' | 'register' | 'logout';

export function canTransition(from: AccountScreen, to: AccountScreen) {
  const allowed: readonly AccountScreen[] = transitions[from];
  return allowed.includes(to);
}

export interface ScreenModel {
  screen: Screen;
  pending: boolean;
  retryAt?: number;
  notice?: string;
  error?: string;
  account?: AccountSession;
  retrySession: boolean;
  characters?: CharacterView;
  world?: WorldView;
}

const operations: Partial<Record<AccountScreen, Operation>> = {
  WELCOME: 'restore', LOGIN: 'login', REGISTER: 'register', AUTHENTICATED_LOBBY: 'logout',
};

type ApplicationAuth = Pick<AuthClient, 'register' | 'login' | 'session' | 'logout' | 'clearAccess'> &
  Partial<Pick<AuthClient, 'onIdentityChange' | 'identityGeneration'>>;
export class Application {
  private auth?: ApplicationAuth;
  private screen: AccountScreen = 'BOOTSTRAP';
  private operation?: Operation;
  private revision = 0;
  private disposed = false;
  private notice?: string;
  private error?: string;
  private account?: AccountSession;
  private retrySession = false;
  private cooldown: Partial<Record<Operation, number>> = {};
  private timer?: ReturnType<typeof setTimeout>;
  private listeners = new Set<(model: ScreenModel) => void>();
  private unsubscribeIdentity?: () => void;
  readonly characters?: CharacterFlow;
  readonly world?: WorldFlow;

  constructor(auth?: ApplicationAuth, characters?: ConstructorParameters<typeof CharacterFlow>[0], launchWorld?: StartWorld) {
    this.auth = auth;
    if (auth && characters) {
      if (launchWorld) this.world = new WorldFlow(launchWorld, () => this.publish(), reason => this.endSession(reason));
      this.characters = new CharacterFlow(characters, () => this.publish(), () => this.endSession());
      this.unsubscribeIdentity = auth.onIdentityChange?.(() => {
        if (this.operation !== 'logout') this.endSession();
      });
    }
  }
  get authenticatedMode() { return !!this.auth; }

  subscribe(listener: (model: ScreenModel) => void) {
    if (this.disposed) return () => {};
    this.listeners.add(listener);
    listener(this.model());
    return () => { this.listeners.delete(listener); };
  }

  start() {
    if (this.screen !== 'BOOTSTRAP' || this.operation || this.disposed) return;
    if (!this.auth) { this.transition('WELCOME'); return; }
    this.retrySession = false;
    return this.run('restore', async auth => auth.session(), account => this.enterLobby(account),
      error => {
        if (error instanceof LoginRequired && error.code === 'UNAUTHORIZED') {
          this.transition('WELCOME', 'Chưa có phiên hợp lệ. Hãy đăng nhập nếu phiên trước đã hết hạn.');
        } else {
          this.retrySession = true;
          this.transition('WELCOME', undefined, authFeedback(error).message);
        }
      });
  }

  restore() {
    if (this.screen !== 'WELCOME' || !this.retrySession || !this.available('restore')) return;
    this.transition('BOOTSTRAP');
    return this.start();
  }

  navigate(to: 'WELCOME' | 'LOGIN' | 'REGISTER') {
    if (this.disposed || this.operation === 'logout' ||
        (this.screen !== 'WELCOME' && this.screen !== 'LOGIN' && this.screen !== 'REGISTER' && this.screen !== 'SESSION_EXPIRED') ||
        (!this.auth && to !== 'WELCOME') || !canTransition(this.screen, to)) return false;
    return this.transition(to);
  }

  login(identifier: string, password: string) {
    if (this.screen !== 'LOGIN' || !this.available('login') ||
        Object.values(validateLogin(identifier, password)).some(Boolean)) return;
    let loggedIn = false;
    return this.run('login', async (auth, current) => {
      await auth.login(identifier, password);
      loggedIn = true;
      if (current()) return auth.session();
    }, account => {
      if (account) this.enterLobby(account);
    }, error => {
      if (loggedIn && !(error instanceof LoginRequired)) {
        this.cooldown.restore = authFeedback(error).retryAt;
        this.retrySession = true;
        this.transition('WELCOME', undefined, authFeedback(error).message);
        return;
      }
      if (loggedIn) this.auth?.clearAccess();
      this.error = authFeedback(error).message;
    }, async auth => {
      if (loggedIn) {
        try {
          await auth.logout();
        } catch {
          auth.clearAccess();
          return 'Đã đóng phiên trên trang này. Chưa xác nhận được việc thu hồi trên máy chủ.';
        }
      }
    });
  }

  register(fields: RegistrationFields) {
    if (this.screen !== 'REGISTER' || !this.available('register') ||
        Object.values(validateRegistration(fields)).some(Boolean)) return;
    return this.run('register', auth => auth.register(fields),
      () => this.transition('LOGIN', 'Đã tạo tài khoản. Bạn có thể đăng nhập.'),
      error => {
        this.error = authFeedback(error).message;
        if (error instanceof AuthRequestError && ['NETWORK_FAILURE', 'REQUEST_TIMEOUT'].includes(error.code)) {
          this.error += ' Kết quả đăng ký chưa được xác nhận. Nếu đã tạo tài khoản, hãy thử đăng nhập.';
        }
      });
  }

  logout() {
    if (this.screen !== 'AUTHENTICATED_LOBBY' || !this.available('logout')) return;
    return this.run('logout', auth => {
      this.world?.stop();
      this.characters?.reset();
      this.publish();
      return auth.logout();
    },
      () => this.transition('WELCOME', 'Đã đăng xuất.'),
      error => {
        this.auth?.clearAccess();
        this.transition('WELCOME', undefined, 'Đã đăng xuất trên trang này. ' +
          'Chưa xác nhận được việc thu hồi phiên trên máy chủ. ' + authFeedback(error).message);
      });
  }

  enterWorld(destination?: WorldEntry['destination']) {
    const selection = this.characters?.selection;
    const name = this.characters?.model.detail?.name;
    const accountGeneration = this.auth?.identityGeneration;
    if (this.screen !== 'AUTHENTICATED_LOBBY' || this.operation || this.disposed || !this.account ||
        !selection || selection.accountId !== this.account.accountId || name === undefined || accountGeneration === undefined) return;
    if (Date.parse(this.account.expiresAt) <= Date.now()) return this.expireSession();
    return this.world?.enter({ ...selection, name, accountGeneration, ...(destination ? { destination } : {}) });
  }

  leaveWorld() {
    if (this.disposed || this.operation || !this.world?.model) return;
    this.world.stop();
    void this.characters?.reload();
    this.publish();
  }

  expireSession() {
    if (this.disposed || this.screen !== 'AUTHENTICATED_LOBBY' || this.operation === 'logout' ||
        !this.account || Date.parse(this.account.expiresAt) > Date.now()) return;
    this.endSession();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.revision++;
    clearTimeout(this.timer);
    this.unsubscribeIdentity?.();
    this.world?.stop();
    this.characters?.reset();
    this.listeners.clear();
    if (this.operation !== 'login' && this.operation !== 'logout') this.auth?.clearAccess();
  }

  private enterLobby(account: AccountSession) {
    this.account = account;
    this.retrySession = false;
    this.transition('AUTHENTICATED_LOBBY');
    void this.characters?.start(account.accountId);
  }

  private endSession(reason?: string) {
    if (this.screen !== 'AUTHENTICATED_LOBBY' || this.operation === 'logout' || this.disposed) return;
    this.world?.stop();
    this.characters?.reset();
    this.transition('SESSION_EXPIRED', undefined, reason);
    this.auth?.clearAccess();
  }

  private available(operation: Operation) {
    return !this.disposed && !this.operation && (this.cooldown[operation] ?? 0) <= Date.now();
  }

  private async run<T>(operation: Operation, work: (auth: ApplicationAuth, current: () => boolean) => Promise<T>,
    success: (value: T) => void, failure: (error: unknown) => void,
    stale?: (auth: ApplicationAuth) => Promise<string | undefined>) {
    if (!this.auth || !this.available(operation)) return;
    const auth = this.auth;
    const revision = this.revision;
    const current = () => this.revision === revision;
    let handled = false;
    this.operation = operation;
    this.error = undefined;
    this.publish();
    try {
      const value = await work(auth, current);
      if (current()) {
        handled = true;
        success(value);
      }
    } catch (error) {
      const { retryAt } = authFeedback(error);
      if (retryAt) this.cooldown[operation] = retryAt;
      if (current()) {
        handled = true;
        failure(error);
      }
    } finally {
      if (!handled && stale) {
        const notice = await stale(auth);
        if (notice && !this.disposed) this.error = notice;
      }
      this.operation = undefined;
      if (!this.disposed) this.publish();
      else if (operation === 'logout' && !handled) auth.clearAccess();
    }
  }

  private transition(next: AccountScreen, notice?: string, error?: string) {
    if (!canTransition(this.screen, next)) return false;
    this.revision++;
    this.screen = next;
    this.notice = notice;
    this.error = error;
    if (next !== 'AUTHENTICATED_LOBBY') this.account = undefined;
    this.publish();
    return true;
  }

  private model(): ScreenModel {
    const action = operations[this.screen];
    const retryAt = action ? this.cooldown[action] : undefined;
    const characters = this.screen === 'AUTHENTICATED_LOBBY' ? this.characters?.model : undefined;
    const world = this.screen === 'AUTHENTICATED_LOBBY' ? this.world?.model : undefined;
    return {
      screen: world?.screen ?? characters?.screen ?? this.screen, pending: this.operation !== undefined,
      notice: this.notice, error: this.error, characters: world ? undefined : characters, world,
      retryAt: retryAt && retryAt > Date.now() ? retryAt : undefined,
      retrySession: this.retrySession, account: this.account,
    };
  }

  private publish() {
    if (this.disposed) return;
    clearTimeout(this.timer);
    const model = this.model();
    for (const listener of this.listeners) listener(model);
    const expiry = model.account ? Date.parse(model.account.expiresAt) : Infinity;
    const characterRetry = model.characters?.retryAt ?? 0;
    const deadline = Math.min(model.retryAt ?? Infinity, this.operation === 'logout' ? Infinity : expiry,
      characterRetry > Date.now() ? characterRetry : Infinity);
    if (Number.isFinite(deadline)) {
      this.timer = setTimeout(() => {
        this.expireSession();
        this.publish();
      }, Math.min(2_147_483_647, Math.max(0, deadline - Date.now())));
    }
  }
}
