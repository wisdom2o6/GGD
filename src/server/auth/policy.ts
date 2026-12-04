import { canonicalIdentity } from '../db/repositories.ts';

export class AuthError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfter?: number;

  constructor(status: number, code: string, retryAfter?: number) {
    super(code);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export function unauthorized() {
  return new AuthError(401, 'UNAUTHORIZED');
}

function invalid() {
  return new AuthError(400, 'INVALID_FIELDS');
}

function fields(value: unknown, names: string[]): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== names.length ||
      !names.every(key => Object.hasOwn(value, key) && typeof (value as Record<string, unknown>)[key] === 'string')) {
    throw invalid();
  }
  return value as Record<string, string>;
}

function username(value: string) {
  if (!/^[A-Za-z0-9_]{4,32}$/.test(value)) throw invalid();
  return canonicalIdentity(value);
}

function email(value: string) {
  const [local, domain, extra] = value.split('@');
  if (value.length > 254 || !local || local.length > 64 || !domain || extra !== undefined ||
      !/^[A-Za-z0-9!#$%&'*+\/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+\/=?^_`{|}~-]+)*$/.test(local) ||
      !domain.includes('.') || !domain.split('.').every(label => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label))) {
    throw invalid();
  }
  return canonicalIdentity(value);
}

function password(value: string) {
  if (value.length < 15 || value.length > 256 || /[\uD800-\uDFFF]/u.test(value)) throw invalid();
  const length = [...value].length;
  if (length < 15 || length > 128) throw invalid();
  return value;
}

export function registrationFields(body: unknown) {
  const data = fields(body, ['username', 'email', 'password', 'confirmPassword']);
  if (data.password !== data.confirmPassword) throw invalid();
  return { username: username(data.username), email: email(data.email), password: password(data.password) };
}

export function loginFields(body: unknown) {
  const data = fields(body, ['identifier', 'password']);
  const byEmail = data.identifier.includes('@');
  return { identifier: byEmail ? email(data.identifier) : username(data.identifier), byEmail, password: password(data.password) };
}

interface Window {
  count: number;
  expires: number;
}

export class RateLimiter {
  private readonly keys = new Map<string, Window>();
  private readonly maximumKeys: number;
  private readonly now: () => number;
  private nextSweep = 0;

  constructor(maximumKeys: number, now = () => performance.now()) {
    this.maximumKeys = maximumKeys;
    this.now = now;
  }

  // A pending login reserves a failure slot. A successful attempt releases its own slot.
  hit(key: string, limit: number, duration: number) {
    const now = this.now();
    if (now >= this.nextSweep) {
      for (const [id, window] of this.keys) {
        if (window.expires <= now) this.keys.delete(id);
      }
      this.nextSweep = now + 1000;
    }
    let window = this.keys.get(key);
    if (!window || window.expires <= now) {
      if (!window && this.keys.size >= this.maximumKeys) throw new AuthError(429, 'RATE_LIMITED', 1);
      window = { count: 0, expires: now + duration };
      this.keys.set(key, window);
    }
    if (window.count >= limit) throw new AuthError(429, 'RATE_LIMITED', Math.ceil((window.expires - now) / 1000));
    window.count++;
    const reservation = window;
    return () => {
      if (this.keys.get(key) === reservation && --reservation.count === 0) this.keys.delete(key);
    };
  }
}
