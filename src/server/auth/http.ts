import { randomUUID } from 'node:crypto';
import { STATUS_CODES } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CHARACTER_PATH, CHARACTER_QUOTA_HEADER } from '../../shared/characters.ts';
import { createCharacterService } from '../characters/service.ts';
import { DatabaseError } from '../db/database.ts';
import type { Database } from '../db/database.ts';
import type { AuthConfig } from './config.ts';
import { AuthError, loginFields, RateLimiter, unauthorized } from './policy.ts';
import { createAuthService } from './service.ts';
import type { AuthMeasurements } from './service.ts';
import { parseRefreshCookie, refreshCookie } from './tokens.ts';
import { requestClientAddress } from './proxy.ts';
import type { ReportSecurityEvent } from '../securityEvents.ts';

const maxBodyBytes = 8192;
const defaultDeadlineMs = 10_000;
const maxRequests = 32;
const minute = 60_000;
const routes = new Map([
  ['/api/auth/register', 'POST'], ['/api/auth/login', 'POST'], ['/api/auth/refresh', 'POST'],
  ['/api/auth/logout', 'POST'], ['/api/auth/session', 'GET'],
]);

function readBody(request: IncomingMessage, limit: number, signal: AbortSignal) {
  const length = request.headers['content-length'];
  if (length !== undefined && Number(length) > limit) throw new AuthError(413, 'BODY_TOO_LARGE');
  signal.throwIfAborted();
  return new Promise<Buffer>((resolve, reject) => {
    let received = 0;
    const chunks: Buffer[] = [];

    function cleanup() {
      request.off('data', data);
      request.off('end', end);
      signal.removeEventListener('abort', abort);
    }
    function data(chunk: Buffer) {
      received += chunk.length;
      if (received > limit) {
        request.pause();
        cleanup();
        reject(new AuthError(413, 'BODY_TOO_LARGE'));
      } else {
        chunks.push(chunk);
      }
    }
    function end() {
      cleanup();
      resolve(Buffer.concat(chunks, received));
    }
    function abort() {
      request.pause();
      cleanup();
      reject(signal.reason);
    }

    signal.addEventListener('abort', abort, { once: true });
    request.on('data', data);
    request.once('end', end);
  });
}

async function readJson(request: IncomingMessage, signal: AbortSignal) {
  if (!/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(request.headers['content-type'] ?? '') ||
      request.headers['content-encoding'] !== undefined) throw new AuthError(415, 'UNSUPPORTED_MEDIA_TYPE');
  const body = await readBody(request, maxBodyBytes, signal);
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)) as unknown;
  } catch {
    throw new AuthError(400, 'INVALID_JSON');
  }
}

function send(response: ServerResponse, status: number, body?: object) {
  response.statusCode = status;
  if (body) response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.end(body ? JSON.stringify(body) : undefined);
}

export async function createAuthHttp(database: Database, config: AuthConfig, options: {
  log?: (event: { requestId: string; code: string }) => void;
  securityEvent?: ReportSecurityEvent;
  measurements?: AuthMeasurements;
  deadlineMs?: number;
  onLogout?: (sessionId: string) => void;
  characterProfile?: boolean;
} = {}) {
  const auth = await createAuthService(database, config, options.measurements);
  const characters = createCharacterService(database, auth.authorization, options.characterProfile);
  const creationLimits = new RateLimiter(4096);
  const ipLimits = new RateLimiter(4096);
  const loginLimits = new RateLimiter(4096);
  const refreshLimits = new RateLimiter(4096);
  let active = 0;

  async function dispatch(request: IncomingMessage, response: ServerResponse, path: string, signal: AbortSignal, requestId: string) {
    const characterRoute = path === CHARACTER_PATH || path.startsWith(CHARACTER_PATH + '/');
    const method = path === CHARACTER_PATH && request.method === 'POST' ? 'POST' :
      characterRoute ? 'GET' : routes.get(path);
    if (!method) throw new AuthError(404, 'NOT_FOUND');
    if (request.method !== method) {
      response.setHeader('Allow', path === CHARACTER_PATH ? 'GET, POST' : method);
      throw new AuthError(405, 'METHOD_NOT_ALLOWED');
    }
    if (method === 'POST' && request.headers.origin !== config.origin) throw new AuthError(403, 'INVALID_ORIGIN');
    const ip = requestClientAddress(request, config.trustedProxy);
    if (!ip) throw new AuthError(403, 'INVALID_PROXY');
    const bearer = request.headers.authorization;
    if (characterRoute) {
      const body = method === 'POST' ? await readJson(request, signal) : await readBody(request, 0, signal);
      const result = await characters.http(bearer, signal, async identity => {
        if (method === 'POST') {
          creationLimits.hit(identity.accountId, 8, minute);
          return characters.create(identity, body, signal);
        }
        if (path === CHARACTER_PATH + '/classes') return characters.classes();
        if (path === CHARACTER_PATH + '/realms') return characters.realms();
        if (path === CHARACTER_PATH) return characters.list(identity.accountId);
        return characters.details(identity.accountId, path.slice(CHARACTER_PATH.length + 1));
      });
      signal.throwIfAborted();
      if (method === 'GET' && path === CHARACTER_PATH && characters.creationQuota !== undefined) {
        response.setHeader(CHARACTER_QUOTA_HEADER, String(characters.creationQuota));
      }
      send(response, method === 'POST' ? 201 : 200, result);
      return;
    }

    switch (path) {
      case '/api/auth/register': {
        ipLimits.hit(`register:${ip}`, config.registerIpLimit, 15 * minute);
        const registered = await auth.register(await readJson(request, signal), signal);
        signal.throwIfAborted();
        send(response, 201, registered);
        return;
      }
      case '/api/auth/login': {
        ipLimits.hit(`login:${ip}`, config.loginIpLimit, 5 * minute);
        const data = loginFields(await readJson(request, signal));
        const release = loginLimits.hit(data.identifier, config.loginIdentifierLimit, 5 * minute);
        let result;
        try {
          result = await auth.login(data, signal);
          release();
        } catch (error) {
          if (!(error instanceof AuthError && error.code === 'INVALID_CREDENTIALS')) release();
          throw error;
        }
        signal.throwIfAborted();
        response.setHeader('Set-Cookie', refreshCookie(config, result.cookie, result.expiresAt));
        send(response, 200, result.body);
        return;
      }
      case '/api/auth/refresh': {
        ipLimits.hit(`refresh:${ip}`, 120, minute);
        await readBody(request, 0, signal);
        const credential = parseRefreshCookie(request.headers.cookie);
        if (!credential) throw unauthorized();
        const result = await auth.refresh(credential, signal, () => {
          refreshLimits.hit(credential.id, config.refreshSessionLimit, minute);
        });
        signal.throwIfAborted();
        response.setHeader('Set-Cookie', refreshCookie(config, result.cookie, result.expiresAt));
        send(response, 200, result.body);
        return;
      }
      case '/api/auth/logout': {
        await readBody(request, 0, signal);
        const { sessionId } = await auth.logout(bearer, signal);
        options.onLogout?.(sessionId);
        options.securityEvent?.('session_revoked', 'LOGOUT', requestId);
        signal.throwIfAborted();
        response.setHeader('Set-Cookie', refreshCookie(config, ''));
        send(response, 204);
        return;
      }
      case '/api/auth/session': {
        await readBody(request, 0, signal);
        const { accountId, username, expiresAt } = await auth.authenticate(bearer, signal);
        signal.throwIfAborted();
        send(response, 200, { accountId, username, expiresAt });
      }
    }
  }

  async function handle(request: IncomingMessage, response: ServerResponse) {
    const path = (request.url ?? '').split('?', 1)[0];
    request.on('error', () => response.destroy());
    response.on('error', () => response.destroy());
    const characterRoute = path === CHARACTER_PATH || path.startsWith(CHARACTER_PATH + '/');
    const route = characterRoute
      ? (path === CHARACTER_PATH || path === CHARACTER_PATH + '/classes' || path === CHARACTER_PATH + '/realms'
        ? path : CHARACTER_PATH + '/:id')
      : routes.has(path) ? path : 'unknown';
    if (!characterRoute && path !== '/api/auth' && !path.startsWith('/api/auth/')) {
      const body = STATUS_CODES[426]!;
      response.writeHead(426, { 'Content-Type': 'text/plain', 'Content-Length': body.length }).end(body);
      return;
    }
    const requestId = randomUUID();
    const start = performance.now();
    const controller = new AbortController();
    const signal = controller.signal;
    const abortOnClose = () => { if (!response.writableFinished) controller.abort(); };
    response.once('close', abortOnClose);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Request-Id', requestId);
    let code: string | undefined;
    const report = options.securityEvent;
    function fail(error: AuthError) {
      code = error.code;
      if (response.writableEnded || response.destroyed) return;
      if (!request.readableEnded) response.setHeader('Connection', 'close');
      if (error.retryAfter) response.setHeader('Retry-After', String(error.retryAfter));
      if (error.status === 401 && (characterRoute || path === '/api/auth/session')) response.setHeader('WWW-Authenticate', 'Bearer');
      send(response, error.status, { error: error.code, requestId });
      if (error.status === 429) report?.('rate_limited', code, requestId);
      else if (path === '/api/auth/refresh') report?.('refresh_rejected', code, requestId);
      else if (code === 'CHARACTER_NOT_FOUND') report?.('character_unavailable', code, requestId);
      else if (error.status === 401 || error.status === 403 || error.status >= 500) {
        report?.('auth_rejected', code, requestId);
      }
      if (error.status >= 500) options.log?.({ requestId, code });
    }

    if (active >= maxRequests) {
      fail(new AuthError(503, 'AUTH_HTTP_BUSY', 1));
      options.measurements?.response?.(route, 503, performance.now() - start, code);
      return;
    }
    active++;
    const timer = setTimeout(() => {
      fail(new AuthError(408, 'REQUEST_TIMEOUT'));
      controller.abort();
    }, options.deadlineMs ?? defaultDeadlineMs);
    try {
      await dispatch(request, response, path, signal, requestId);
    } catch (error) {
      if (!signal.aborted) {
        if (error instanceof AuthError) fail(error);
        else if (error instanceof DatabaseError) {
          fail(new AuthError(503, error.code === 'DB_BUSY' ? 'DB_BUSY' : 'DATABASE_UNAVAILABLE', 1));
        } else fail(new AuthError(500, 'AUTH_INTERNAL'));
      }
    } finally {
      clearTimeout(timer);
      response.off('close', abortOnClose);
      active--;
      options.measurements?.response?.(route,
        response.writableEnded ? response.statusCode : 0, performance.now() - start, code);
    }
  }

  return {
    listener(request: IncomingMessage, response: ServerResponse) {
      void handle(request, response).catch(() => response.destroy());
    },
    hashUsage: auth.hashUsage,
    authorization: auth.authorization,
    selectCharacter: characters.select,
    verifyResume: characters.verifyResume,
  };
}
