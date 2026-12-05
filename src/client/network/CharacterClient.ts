import { CHARACTER_PATH, CHARACTER_QUOTA_HEADER, isCharacterId } from '../../shared/characters.ts';
import type { CharacterClass, CharacterDetails, CharacterRealm, CharacterRoster, CharacterSummary } from '../../shared/characters.ts';
import { AuthRequestError, LoginRequired, type AuthClient } from './AuthClient.ts';

export class CharacterRequestError extends AuthRequestError {
  readonly status: number;

  constructor(status: number, code: string, retryAt?: number) {
    super(code, retryAt);
    this.status = status;
  }
}

export class CharacterClient {
  private selection?: string;
  private listeners = new Set<() => void>();
  private auth: AuthClient;

  constructor(auth: AuthClient) {
    this.auth = auth;
    auth.onIdentityChange(() => this.select(undefined));
  }

  get selectedId() { return this.selection; }

  select(id: string | undefined) {
    if (id !== undefined && !isCharacterId(id)) throw new TypeError('Invalid Character ID');
    const canonical = id?.toLowerCase();
    if (canonical === this.selection) return;
    this.selection = canonical;
    for (const listener of this.listeners) listener();
  }

  onSelectionChange(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  classes(signal?: AbortSignal) { return this.data<CharacterClass[]>('/classes', signal); }
  realms(signal?: AbortSignal) { return this.data<CharacterRealm[]>('/realms', signal); }
  list() { return this.data<CharacterSummary[]>(''); }
  async roster(signal?: AbortSignal): Promise<CharacterRoster> {
    const { result, headers } = await this.request<CharacterSummary[]>('', signal);
    const quota = Number(headers.get(CHARACTER_QUOTA_HEADER));
    return { characters: result, quota: Number.isSafeInteger(quota) && quota > 0 ? quota : undefined };
  }
  details(id: string, signal?: AbortSignal) {
    if (!isCharacterId(id)) throw new TypeError('Invalid Character ID');
    return this.data<CharacterDetails>('/' + id, signal);
  }
  create(name: string, classId: number, signal?: AbortSignal) {
    return this.data<CharacterDetails>('', signal, JSON.stringify({ name, classId }));
  }

  private async data<T>(path: string, signal?: AbortSignal, body?: string) {
    return (await this.request<T>(path, signal, body)).result;
  }

  private async request<T>(path: string, lifecycle?: AbortSignal, body?: string) {
    lifecycle?.throwIfAborted();
    const { token, generation } = await this.auth.getTokenContext();
    const ensureCurrent = () => {
      lifecycle?.throwIfAborted();
      if (generation !== this.auth.identityGeneration) throw new LoginRequired();
    };
    const send = async (access: string) => {
      ensureCurrent();
      const timeout = AbortSignal.timeout(5000);
      const signal = lifecycle ? AbortSignal.any([lifecycle, timeout]) : timeout;
      try {
        const response = await fetch(CHARACTER_PATH + path, {
          method: body === undefined ? 'GET' : 'POST',
          credentials: 'same-origin',
          headers: { Authorization: `Bearer ${access}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
          body, signal,
        });
        const result: unknown = await response.json().catch(error => {
          if (error instanceof SyntaxError) {
            if (!response.ok) return undefined;
            throw new CharacterRequestError(response.status, 'CHARACTER_REQUEST_FAILED');
          }
          throw error;
        });
        ensureCurrent();
        return { response, result };
      } catch (error) {
        if (error instanceof AuthRequestError || lifecycle?.aborted) throw error;
        throw new CharacterRequestError(0, timeout.aborted ? 'REQUEST_TIMEOUT' : 'NETWORK_FAILURE');
      }
    };

    let { response, result } = await send(token);
    if (response.status === 401 && body === undefined) {
      ({ response, result } = await send(await this.auth.refresh()));
    }
    if (response.status === 401) throw new LoginRequired();
    if (!response.ok) {
      const code = result && typeof result === 'object' && 'error' in result && typeof result.error === 'string'
        ? result.error : response.status === 408 ? 'REQUEST_TIMEOUT' : 'CHARACTER_REQUEST_FAILED';
      const retry = response.headers.get('Retry-After');
      const deadline = retry && /^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry ?? '');
      throw new CharacterRequestError(response.status, code, Number.isSafeInteger(deadline) ? deadline : undefined);
    }
    return { result: result as T, headers: response.headers };
  }
}
