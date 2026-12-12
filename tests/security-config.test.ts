import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { test } from 'node:test';
import { readAuthConfig } from '../src/server/auth/config.ts';
import { normalizeAddress, requestClientAddress } from '../src/server/auth/proxy.ts';
import { readDatabaseConfig, readMigrationDatabaseConfig } from '../src/server/db/config.ts';

test('migration configuration requires a separate explicit role on the same database', () => {
  const DATABASE_URL = 'postgresql://runtime@localhost/ggd_fixture';
  assert.throws(() => readMigrationDatabaseConfig({ DATABASE_URL }), /MIGRATION_DATABASE_URL/);
  assert.throws(() => readMigrationDatabaseConfig({
    DATABASE_URL, MIGRATION_DATABASE_URL: 'postgresql://runtime@localhost:5432/ggd_fixture',
  }), /different role/);
  assert.throws(() => readMigrationDatabaseConfig({
    DATABASE_URL, MIGRATION_DATABASE_URL: 'postgresql://owner@localhost:5433/ggd_fixture',
  }), /same database/);
  assert.equal(new URL(readMigrationDatabaseConfig({
    DATABASE_URL, MIGRATION_DATABASE_URL: 'postgresql://owner@localhost:5432/ggd_fixture',
  }).connectionString).username, 'owner');
  assert.equal(new URL(readDatabaseConfig({ DATABASE_URL, MIGRATION_DATABASE_URL: 'unused' }).connectionString).username, 'runtime');
  assert.throws(() => readDatabaseConfig({ DATABASE_URL: 'postgresql://runtime@db.example.test/app' }), /verify-full/);
  assert.deepEqual(readDatabaseConfig({
    DATABASE_URL: 'postgresql://runtime@db.example.test/app', DB_TLS: 'verify-full',
  }).ssl, { rejectUnauthorized: true });
});

test('forwarded addresses require the configured proxy peer, proof, protocol and a single IP', () => {
  const env = {
    AUTH_ENABLED: 'true', JWT_SECRET: randomBytes(32).toString('base64url'),
    JWT_ISSUER: 'fixture', JWT_AUDIENCE: 'fixture',
    AUTH_ALLOWED_ORIGIN: 'https://localhost:8443', AUTH_TRUSTED_PROXY_IP: '127.0.0.1',
    AUTH_TRUSTED_PROXY_KEY: randomBytes(32).toString('base64url'),
  };
  const config = readAuthConfig(env, '127.0.0.1')!;
  assert.equal(config.secure, true);
  assert.throws(() => readAuthConfig({ ...env, AUTH_TRUSTED_PROXY_IP: '0.0.0.0' }, '127.0.0.1'), /Trusted proxy/);
  assert.throws(() => readAuthConfig({ ...env, AUTH_TRUSTED_PROXY_KEY: env.JWT_SECRET }, '127.0.0.1'), /Trusted proxy/);
  const request = (remoteAddress: string, headers: IncomingMessage['headers']) =>
    ({ socket: { remoteAddress }, headers }) as IncomingMessage;
  const forwarded = {
    'x-forwarded-for': '2001:0db8:0:0::1', 'x-forwarded-proto': 'https',
    'x-ggd-proxy-auth': env.AUTH_TRUSTED_PROXY_KEY,
  };
  assert.equal(requestClientAddress(request('::ffff:127.0.0.1', forwarded)), '127.0.0.1');
  assert.equal(requestClientAddress(request('127.0.0.1', forwarded), config.trustedProxy), '2001:db8::1');
  assert.equal(requestClientAddress(request('127.0.0.2', forwarded), config.trustedProxy), undefined);
  assert.equal(requestClientAddress(request('127.0.0.1', { ...forwarded, 'x-forwarded-proto': 'http' }), config.trustedProxy), undefined);
  assert.equal(requestClientAddress(request('127.0.0.1', { ...forwarded, 'x-forwarded-for': '127.0.0.1, ::1' }),
    config.trustedProxy), undefined);
  assert.equal(requestClientAddress(request('127.0.0.1', { ...forwarded, 'x-ggd-proxy-auth': undefined }),
    config.trustedProxy), undefined);
  assert.equal(normalizeAddress('fe80::1%3'), undefined);
});
