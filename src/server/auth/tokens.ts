import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import type { AuthConfig } from './config.ts';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const type = 'at+jwt';

export function createAccessTokens(config: AuthConfig, now = Date.now) {
  return {
    issue(accountId: string, sessionId: string, expiresAt: Date) {
      const iat = Math.floor(now() / 1000);
      const exp = Math.min(iat + config.accessTtl, Math.floor(expiresAt.getTime() / 1000));
      return new SignJWT({ sid: sessionId }).setProtectedHeader({ alg: 'HS256', typ: type })
        .setIssuer(config.issuer).setAudience(config.audience).setSubject(accountId)
        .setIssuedAt(iat).setExpirationTime(exp).setJti(randomUUID()).sign(config.secret)
        .then(accessToken => ({ accessToken, tokenType: 'Bearer', expiresIn: Math.max(0, exp - iat) }));
    },
    async verify(header: string | undefined) {
      const bearer = header && /^Bearer ([A-Za-z0-9._-]{1,2048})$/i.exec(header);
      if (!bearer) return null;
      const currentDate = new Date(now());
      try {
        const { payload } = await jwtVerify(bearer[1], config.secret, {
          algorithms: ['HS256'], typ: type, issuer: config.issuer, audience: config.audience,
          requiredClaims: ['sub', 'sid', 'exp', 'iat', 'jti'], clockTolerance: 0, currentDate,
        });
        const { sub, sid, iat, exp, jti, aud } = payload;
        if (typeof sub !== 'string' || !uuid.test(sub) || typeof sid !== 'string' || !uuid.test(sid) ||
            typeof jti !== 'string' || !uuid.test(jti) || aud !== config.audience ||
            typeof iat !== 'number' || typeof exp !== 'number' || !Number.isSafeInteger(iat) ||
            !Number.isSafeInteger(exp) || iat > Math.floor(currentDate.getTime() / 1000) ||
            exp <= iat || exp - iat > config.accessTtl) return null;
        return { accountId: sub, sessionId: sid, accessExpiresAt: exp * 1000 };
      } catch {
        return null;
      }
    },
  };
}

export function createRefreshSecret() {
  const secret = randomBytes(32).toString('base64url');
  return { secret, digest: refreshDigest(secret) };
}

function refreshDigest(secret: string) {
  return createHash('sha256').update(secret, 'ascii').digest('hex');
}

export function parseRefreshCookie(cookie: string | undefined) {
  const values = cookie?.split(';').map(part => part.trim()).filter(part => part.startsWith('ggd_refresh='));
  if (values?.length !== 1) return null;
  const [id, secret, extra] = values[0].slice('ggd_refresh='.length).split('.');
  if (!uuid.test(id) || !secret || !/^[A-Za-z0-9_-]{43}$/.test(secret) || extra !== undefined ||
      Buffer.from(secret, 'base64url').toString('base64url') !== secret) return null;
  return { id, digest: refreshDigest(secret) };
}

export function refreshCookie(config: AuthConfig, value: string, expiresAt?: Date) {
  const maxAge = expiresAt ? Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000)) : 0;
  return `ggd_refresh=${value}; Path=/api/auth; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${config.secure ? '; Secure' : ''}`;
}
