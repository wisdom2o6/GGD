import { randomBytes } from 'node:crypto';
import type { Database } from '../db/database.ts';
import { DatabaseError } from '../db/database.ts';
import { createAccountRepository, createAuthSessionRepository } from '../db/repositories.ts';
import type { AuthConfig } from './config.ts';
import { PasswordService } from './password.ts';
import { AuthError, loginFields, registrationFields, unauthorized } from './policy.ts';
import { createAccessTokens, createRefreshSecret } from './tokens.ts';

export interface AuthMeasurements {
  hash?(ms: number): void;
  database?(ms: number): void;
  response?(route: string, status: number, ms: number, code?: string): void;
}

export interface SessionIdentity { accountId: string; sessionId: string }

export interface AccessIdentity extends SessionIdentity { accessExpiresAt: number }

export async function createAuthService(database: Database, config: AuthConfig, measurements?: AuthMeasurements) {
  const passwords = new PasswordService(config, measurements?.hash);
  const dummy = await passwords.hash(randomBytes(32).toString('base64url'));
  const jwt = createAccessTokens(config);
  const accounts = createAccountRepository(database);
  const sessions = createAuthSessionRepository(database);

  async function query<T>(operation: () => Promise<T>) {
    const start = performance.now();
    try {
      return await operation();
    } finally {
      measurements?.database?.(performance.now() - start);
    }
  }

  async function credentials(accountId: string, sessionId: string, secret: string, expiresAt: Date) {
    return { body: await jwt.issue(accountId, sessionId, expiresAt), cookie: `${sessionId}.${secret}`, expiresAt };
  }

  async function validate(identity: SessionIdentity) {
    const active = await query(() => sessions.findActive(identity.sessionId, identity.accountId));
    if (!active) throw unauthorized();
    return { accountId: active.id, sessionId: identity.sessionId, username: active.username, expiresAt: active.expires_at };
  }

  return {
    authorization: {
      identify: jwt.verify,
      validate,
      batch: (identities: SessionIdentity[]) => query(() => sessions.findActiveBatch(identities)),
    },
    hashUsage: () => passwords.usage,
    async register(body: unknown, signal: AbortSignal) {
      const { username, email, password } = registrationFields(body);
      const passwordHash = await passwords.hash(password, signal);
      signal.throwIfAborted();
      try {
        const account = await query(() => accounts.create({ username, email, passwordHash }));
        return { accountId: account.id, username: account.username };
      } catch (error) {
        if (error instanceof DatabaseError && error.code === '23505') throw new AuthError(409, 'ACCOUNT_CONFLICT');
        throw error;
      }
    },
    async login(input: ReturnType<typeof loginFields>, signal: AbortSignal) {
      const { identifier, byEmail, password } = input;
      const account = await query(() => byEmail ? accounts.findByEmail(identifier) : accounts.findByUsername(identifier));
      const valid = await passwords.verify(account?.password_hash ?? dummy, password, signal);
      if (!valid || account?.status !== 'ACTIVE') throw new AuthError(401, 'INVALID_CREDENTIALS');
      const refresh = createRefreshSecret();
      signal.throwIfAborted();
      const session = await query(() => database.transaction(async client => {
        if (!await createAccountRepository(client).lockActive(account.id, account.password_hash) || signal.aborted) return null;
        return createAuthSessionRepository(client).create({
          accountId: account.id, refreshTokenHash: refresh.digest, expiresAt: new Date(Date.now() + config.refreshTtl * 1000),
        });
      }));
      if (!session) throw new AuthError(401, 'INVALID_CREDENTIALS');
      return credentials(account.id, session.id, refresh.secret, session.expires_at);
    },
    async refresh(input: { id: string; digest: string }, signal: AbortSignal, admit?: () => void) {
      const refresh = createRefreshSecret();
      let admissionError: AuthError | undefined;
      const result = await query(() => database.transaction(async client => {
        const repository = createAuthSessionRepository(client);
        const owner = await repository.lockActiveOwner(input.id);
        if (!owner || signal.aborted) return null;
        const session = await repository.rotate(input.id, owner.id, input.digest, refresh.digest);
        signal.throwIfAborted();
        // Keep the digest unchanged if the correct credential exceeds its session quota.
        if (session) {
          try { admit?.(); }
          catch (error) {
            if (error instanceof AuthError) admissionError = error;
            throw error;
          }
        }
        return session && { owner, session };
      })).catch(error => { throw admissionError ?? error; });
      if (!result) throw unauthorized();
      return credentials(result.owner.id, input.id, refresh.secret, result.session.expires_at);
    },
    async logout(header: string | undefined, signal: AbortSignal) {
      const identity = await jwt.verify(header);
      if (!identity) throw unauthorized();
      signal.throwIfAborted();
      await query(() => sessions.revoke(identity.sessionId, identity.accountId));
      return identity;
    },
    async authenticate(header: string | undefined, signal: AbortSignal) {
      const identity = await jwt.verify(header);
      if (!identity) throw unauthorized();
      signal.throwIfAborted();
      return validate(identity);
    },
  };
}

export type SessionAuthorization = Awaited<ReturnType<typeof createAuthService>>['authorization'];
