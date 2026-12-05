import { isAccessToken } from '../../shared/authProtocol.ts';

export class LoginRequired extends Error {}
export class AuthTemporarilyUnavailable extends Error {}

export class AuthClient {
  private access?: { value: string; deadline: number };
  private refreshing?: Promise<string>;
  private changing = false;
  private generation = 0;

  getToken() {
    if (!this.changing && this.access && this.access.deadline - performance.now() > 5000) {
      return Promise.resolve(this.access.value);
    }
    return this.refresh();
  }

  refresh() {
    if (this.changing) return Promise.reject(new LoginRequired());
    const generation = this.generation;
    this.refreshing ??= this.withCookieLock(async () => {
      try {
        return await this.receiveAccess(await this.request('refresh'), generation);
      } catch (error) {
        if (!(error instanceof AuthTemporarilyUnavailable)) this.access = undefined;
        throw error;
      }
    }).finally(() => { this.refreshing = undefined; });
    return this.refreshing;
  }

  async login(identifier: string, password: string) {
    if (this.changing) throw new AuthTemporarilyUnavailable();
    this.changing = true;
    try {
      await this.refreshing?.catch(() => {});
      return await this.withCookieLock(async () => {
        this.access = undefined;
        return this.receiveAccess(await this.request('login', JSON.stringify({ identifier, password })));
      });
    } finally {
      this.changing = false;
    }
  }

  async logout() {
    if (this.changing) throw new AuthTemporarilyUnavailable();
    this.changing = true;
    try {
      await this.refreshing?.catch(() => {});
      await this.withCookieLock(async () => {
        const token = this.access && this.access.deadline - performance.now() > 2000
          ? this.access.value : await this.receiveAccess(await this.request('refresh'));
        await this.request('logout', undefined, token);
        this.access = undefined;
      });
    } finally {
      this.changing = false;
    }
  }

  clearAccess() {
    this.generation++;
    this.access = undefined;
  }

  private async withCookieLock<T>(operation: () => Promise<T>) {
    if (!navigator.locks) return operation();
    const signal = AbortSignal.timeout(6000);
    try {
      return await navigator.locks.request('ggd-auth-cookie', { signal }, operation);
    } catch (error) {
      if (signal.aborted && error === signal.reason) throw new AuthTemporarilyUnavailable();
      throw error;
    }
  }

  private async request(route: 'login' | 'refresh' | 'logout', body?: string, token?: string) {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    let response: Response;
    try {
      response = await fetch(`/api/auth/${route}`, {
        method: 'POST', body, headers, credentials: 'same-origin', signal: AbortSignal.timeout(5000),
      });
    } catch {
      // The server may already have rotated a cookie whose response was lost.
      throw new LoginRequired();
    }
    if (response.status === 429 || response.status >= 500) throw new AuthTemporarilyUnavailable();
    if (!response.ok) throw new LoginRequired();
    return response;
  }

  private async receiveAccess(response: Response, generation = this.generation) {
    const body = await response.json().catch(() => null) as { accessToken?: unknown; expiresIn?: unknown } | null;
    if (generation !== this.generation || !body || !isAccessToken(body.accessToken) || typeof body.expiresIn !== 'number' ||
        !Number.isSafeInteger(body.expiresIn) || body.expiresIn <= 0 || body.expiresIn > 900) throw new LoginRequired();
    this.access = { value: body.accessToken, deadline: performance.now() + body.expiresIn * 1000 };
    return body.accessToken;
  }
}
