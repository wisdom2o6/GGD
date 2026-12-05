import { CHARACTER_PATH, isCharacterId } from '../../shared/characters.ts';
import type { CharacterClass, CharacterDetails, CharacterRealm, CharacterSummary } from '../../shared/characters.ts';
import { LoginRequired, type AuthClient } from './AuthClient.ts';

export class CharacterRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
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

  classes() { return this.request<CharacterClass[]>('/classes'); }
  realms() { return this.request<CharacterRealm[]>('/realms'); }
  list() { return this.request<CharacterSummary[]>(''); }
  details(id: string) {
    if (!isCharacterId(id)) throw new TypeError('Invalid Character ID');
    return this.request<CharacterDetails>('/' + id);
  }
  create(name: string, classId: number) {
    return this.request<CharacterDetails>('', JSON.stringify({ name, classId }));
  }

  private async request<T>(path: string, body?: string): Promise<T> {
    const { token, generation } = await this.auth.getTokenContext();
    const send = (access: string) => {
      if (generation !== this.auth.identityGeneration) throw new LoginRequired();
      return fetch(CHARACTER_PATH + path, {
        method: body === undefined ? 'GET' : 'POST',
        credentials: 'same-origin',
        headers: { Authorization: `Bearer ${access}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body, signal: AbortSignal.timeout(5000),
      });
    };
    let response = await send(token);
    if (response.status === 401) {
      response = await send(await this.auth.refresh());
    }
    const result = await response.json();
    if (generation !== this.auth.identityGeneration) throw new LoginRequired();
    if (!response.ok) {
      const code = result && typeof result === 'object' && 'error' in result && typeof result.error === 'string'
        ? result.error : 'CHARACTER_REQUEST_FAILED';
      throw new CharacterRequestError(response.status, code);
    }
    return result as T;
  }
}
