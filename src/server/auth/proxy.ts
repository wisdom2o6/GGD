import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { isIP } from 'node:net';

export interface TrustedProxy {
  peer: string;
  key: string;
  protocol: 'http' | 'https';
}

export function normalizeAddress(value: string) {
  if (value.includes('%')) return undefined;
  const version = isIP(value);
  if (version === 4) return value;
  if (version !== 6) return undefined;
  const canonical = new URL(`http://[${value}]`).hostname.slice(1, -1);
  const mapped = /^::ffff:([\da-f]+):([\da-f]+)$/.exec(canonical);
  if (!mapped) return canonical;
  const first = Number.parseInt(mapped[1], 16);
  const second = Number.parseInt(mapped[2], 16);
  return [first >> 8, first & 255, second >> 8, second & 255].join('.');
}

export function requestClientAddress(request: IncomingMessage, proxy?: TrustedProxy) {
  const peer = normalizeAddress(request.socket.remoteAddress ?? '');
  if (!proxy) return peer ?? 'unknown';
  const proof = request.headers['x-ggd-proxy-auth'];
  const forwarded = request.headers['x-forwarded-for'];
  if (peer !== proxy.peer || typeof proof !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(proof) ||
      request.headers['x-forwarded-proto'] !== proxy.protocol || typeof forwarded !== 'string') return undefined;
  if (!timingSafeEqual(Buffer.from(proof), Buffer.from(proxy.key))) return undefined;
  return normalizeAddress(forwarded);
}
