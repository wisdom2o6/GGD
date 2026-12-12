import { normalizeAddress, type TrustedProxy } from './proxy.ts';

export function isLoopback(host: string) {
  return ['127.0.0.1', '::1', '[::1]'].includes(host);
}

export function readAuthConfig(env: NodeJS.ProcessEnv, bindHost: string) {
  function flag(key: string, fallback: boolean) {
    const value = env[key];
    if (value === undefined) return fallback;
    if (value === 'true' || value === 'false') return value === 'true';
    throw new Error(`${key} must be true or false`);
  }
  if (!flag('AUTH_ENABLED', false)) return undefined;
  // A public deployment must terminate HTTPS/WSS at a reverse proxy.
  if (!isLoopback(bindHost)) throw new Error('Authentication requires a loopback backend bind');
  const secure = flag('AUTH_COOKIE_SECURE', true);
  const origin = env.AUTH_ALLOWED_ORIGIN ?? '';
  const url = URL.parse(origin);
  if (!url || url.origin !== origin ||
      (secure ? url.protocol !== 'https:' : url.protocol !== 'http:' ||
        !(isLoopback(url.hostname) || url.hostname === 'localhost'))) {
    throw new Error('AUTH_ALLOWED_ORIGIN must be an exact HTTPS origin or an explicit loopback HTTP origin');
  }
  const encoded = env.JWT_SECRET ?? '';
  const secret = Buffer.from(encoded, 'base64url');
  if (!/^[A-Za-z0-9_-]{43,86}$/.test(encoded) || secret.toString('base64url') !== encoded || secret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 random bytes encoded as base64url');
  }
  const proxyAddress = env.AUTH_TRUSTED_PROXY_IP;
  const proxyKey = env.AUTH_TRUSTED_PROXY_KEY;
  let trustedProxy: TrustedProxy | undefined;
  if (proxyAddress !== undefined || proxyKey !== undefined) {
    const peer = normalizeAddress(proxyAddress ?? '');
    if (!peer || !isLoopback(peer) || !proxyKey || !/^[A-Za-z0-9_-]{43}$/.test(proxyKey) ||
        Buffer.from(proxyKey, 'base64url').toString('base64url') !== proxyKey || proxyKey === encoded) {
      throw Error('Trusted proxy requires an exact loopback IP and a distinct 32-byte base64url key');
    }
    trustedProxy = { peer, key: proxyKey, protocol: secure ? 'https' : 'http' };
  }

  function label(key: string) {
    const value = env[key];
    if (!value || !/^[!-~]{1,128}$/.test(value)) throw new Error(`${key} must be an explicit identifier`);
    return value;
  }
  function integer(key: string, fallback: number, min: number, max: number) {
    const value = env[key] ?? String(fallback);
    const parsed = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
      throw new Error(`${key} must be an integer from ${min} to ${max}`);
    }
    return parsed;
  }
  const accessTtl = integer('ACCESS_TOKEN_TTL_SECONDS', 900, 30, 900);
  return {
    secret, origin, secure, trustedProxy, accessTtl, issuer: label('JWT_ISSUER'), audience: label('JWT_AUDIENCE'),
    refreshTtl: integer('REFRESH_TOKEN_TTL_SECONDS', 604800, accessTtl, 604800),
    memoryCost: integer('ARGON2_MEMORY_KIB', 19456, 19456, 65536),
    timeCost: integer('ARGON2_TIME_COST', 2, 2, 4),
    parallelism: integer('ARGON2_PARALLELISM', 1, 1, 1),
    hashConcurrency: integer('AUTH_HASH_CONCURRENCY', 2, 1, 4),
    hashQueueMax: integer('AUTH_HASH_QUEUE_MAX', 8, 0, 32),
    loginIdentifierLimit: integer('AUTH_LOGIN_IDENTIFIER_LIMIT', 5, 1, 60),
    loginIpLimit: integer('AUTH_LOGIN_IP_LIMIT', 30, 1, 240),
    registerIpLimit: integer('AUTH_REGISTER_IP_LIMIT', 5, 1, 60),
    refreshSessionLimit: integer('AUTH_REFRESH_SESSION_LIMIT', 30, 1, 120),
  };
}

export type AuthConfig = NonNullable<ReturnType<typeof readAuthConfig>>;
