import { isAccessToken } from '../../shared/authProtocol.ts';
import { isUsername, type RegistrationFields } from '../../shared/authFields.ts';

export class AuthRequestError extends Error {
  readonly code: string;
  readonly retryAt?: number;

  constructor(code: string, retryAt?: number) {
    super('Authentication request failed');
    this.code = code;
    this.retryAt = retryAt;
  }
}

export class LoginRequired extends AuthRequestError {
  constructor(code = 'UNAUTHORIZED', retryAt?: number) { super(code, retryAt); }
}

export class AuthTemporarilyUnavailable extends AuthRequestError {
  constructor(code = 'AUTH_UNAVAILABLE', retryAt?: number) { super(code, retryAt); }
}

export interface AccountSession {
  accountId: string;
  username: string;
  expiresAt: string;
}

function retryAt(value: string | null) {
  if (!value) return;
  const deadline = /^\d+$/.test(value) ? Date.now() + Number(value) * 1000 : Date.parse(value);
  if (Number.isSafeInteger(deadline) && deadline > Date.now()) return deadline;
}

export class AuthClient {
  private access?: { value: string; deadline: number; sessionId: string };
  private accountId?: string;
  private identityListeners = new Set<() => void>();
  private refreshing?: Promise<string>;
  private changing = false;
  private generation = 0;

  getToken() {
    if (!this.changing && this.access && this.access.deadline - performance.now() > 5000) {
      return Promise.resolve(this.access.value);
    }
    return this.refresh();
  }

  async getTokenContext() {
    await this.getToken();
    if (this.changing || !this.access) throw new LoginRequired();
    return { token: this.access.value, generation: this.generation };
  }

  refresh() {
    if (this.changing) return Promise.reject(new LoginRequired());
    const generation = this.generation;
    this.refreshing ??= this.withCookieLock(async () => {
      try {
        return await this.receiveAccess(await this.request('refresh'), generation);
      } catch (error) {
        if (generation === this.generation && !(error instanceof AuthTemporarilyUnavailable)) this.clearAccess();
        throw error;
      }
    }).finally(() => { this.refreshing = undefined; });
    return this.refreshing;
  }

  async register(fields: RegistrationFields) {
    await this.request('register', JSON.stringify(fields));
  }

  async login(identifier: string, password: string) {
    if (this.changing) throw new AuthTemporarilyUnavailable();
    this.changing = true;
    try {
      await this.refreshing?.catch(() => {});
      return await this.withCookieLock(async () => {
        this.clearAccess();
        const generation = this.generation;
        return this.receiveAccess(await this.request('login', JSON.stringify({ identifier, password })), generation);
      });
    } finally {
      this.changing = false;
    }
  }

  async session(): Promise<AccountSession> {
    const { token, generation } = await this.getTokenContext();
    const body = await this.request('session', undefined, token) as Partial<AccountSession> | null;
    if (this.changing || generation !== this.generation) throw new LoginRequired();
    if (!body || typeof body.accountId !== 'string' || body.accountId !== this.accountId || typeof body.username !== 'string' ||
        !isUsername(body.username) || typeof body.expiresAt !== 'string' || !Number.isFinite(Date.parse(body.expiresAt))) {
      throw new AuthTemporarilyUnavailable('AUTH_INTERNAL');
    }
    return { accountId: body.accountId, username: body.username, expiresAt: body.expiresAt };
  }

  async logout() {
    if (this.changing) throw new AuthTemporarilyUnavailable();
    const expectedSessionId = this.access?.sessionId;
    this.changing = true;
    try {
      await this.refreshing?.catch(() => {});
      await this.withCookieLock(async () => {
        const generation = this.generation;
        const access = this.access;
        // A protected read may have been refreshing a cookie changed by a different tab.
        if (access && expectedSessionId && access.sessionId !== expectedSessionId) throw new LoginRequired();
        const token = access && access.deadline - performance.now() > 2000
          ? access.value : this.receiveAccess(await this.request('refresh'), generation, expectedSessionId);
        await this.request('logout', undefined, token);
        this.clearAccess();
      });
    } finally {
      this.changing = false;
    }
  }

  clearAccess() {
    this.generation++;
    this.access = undefined;
    this.setAccount(undefined);
  }

  onIdentityChange(listener: () => void) {
    this.identityListeners.add(listener);
    return () => { this.identityListeners.delete(listener); };
  }

  get identityGeneration() { return this.generation; }

  private setAccount(accountId: string | undefined) {
    if (this.accountId === accountId) return;
    this.accountId = accountId;
    this.generation++;
    for (const listener of this.identityListeners) listener();
  }

  private async withCookieLock<T>(operation: () => Promise<T>) {
    if (!navigator.locks) return operation();
    const signal = AbortSignal.timeout(6000);
    try {
      return await navigator.locks.request('ggd-auth-cookie', { signal }, operation);
    } catch (error) {
      if (signal.aborted && error === signal.reason) throw new AuthTemporarilyUnavailable('REQUEST_TIMEOUT');
      throw error;
    }
  }

  private async request(route: 'register' | 'login' | 'refresh' | 'logout' | 'session', body?: string, token?: string) {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const signal = AbortSignal.timeout(5000);
    let response: Response;
    let result: unknown;
    try {
      response = await fetch(`/api/auth/${route}`, {
        method: route === 'session' ? 'GET' : 'POST', body, headers, credentials: 'same-origin', signal,
      });
      if (response.status !== 204) {
        result = await response.json().catch(error => {
          if (!(error instanceof SyntaxError)) throw error;
          return null;
        });
      }
    } catch {
      throw new AuthRequestError(signal.aborted ? 'REQUEST_TIMEOUT' : 'NETWORK_FAILURE');
    }
    const expected = route === 'logout' ? 204 : route === 'register' ? 201 : 200;
    if (response.status === expected) return result;
    const code = result && typeof result === 'object' && 'error' in result && typeof result.error === 'string'
      ? result.error : ({ 401: 'UNAUTHORIZED', 408: 'REQUEST_TIMEOUT', 429: 'RATE_LIMITED' }[response.status] ?? 'AUTH_INTERNAL');
    const deadline = retryAt(response.headers.get('Retry-After'));
    if (response.status === 429 || response.status >= 500) {
      throw new AuthTemporarilyUnavailable(code, deadline);
    }
    if (response.status === 401) throw new LoginRequired(code, deadline);
    throw new AuthRequestError(code, deadline);
  }

  private receiveAccess(result: unknown, generation: number, expectedSessionId?: string) {
    const body = result as { accessToken?: unknown; expiresIn?: unknown } | null;
    if (generation !== this.generation) throw new LoginRequired();
    if (!body || !isAccessToken(body.accessToken) || typeof body.expiresIn !== 'number' ||
        !Number.isSafeInteger(body.expiresIn) || body.expiresIn <= 0 || body.expiresIn > 900) {
      throw new AuthRequestError('AUTH_INTERNAL');
    }
    let claims: { sub?: unknown; sid?: unknown } | null;
    try {
      // These claims scope local state and logout. The server verifies the bearer.
      claims = JSON.parse(atob(body.accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    } catch { throw new LoginRequired(); }
    if (!claims || typeof claims.sub !== 'string' || typeof claims.sid !== 'string' ||
        (expectedSessionId !== undefined && claims.sid !== expectedSessionId)) throw new LoginRequired();
    this.access = { value: body.accessToken, deadline: performance.now() + body.expiresIn * 1000, sessionId: claims.sid };
    this.setAccount(claims.sub);
    return body.accessToken;
  }
}
