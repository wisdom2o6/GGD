import { PROTOCOL_VERSION } from './protocol.ts';
import { validBaseStats, validExperience, validLevel, type BaseStats, type CharacterProgress } from './rpg.ts';
import { isRealmCode } from './cultivation.ts';
import { isClassCode } from './classCombat.ts';
import { isCharacterId } from './characters.ts';

export const AUTH_PATH = '/play';
export const AUTH_LEGACY_PROTOCOL = 'ggd-auth-character-v1-legacy';
export const AUTH_COMPACT_PROTOCOL = 'ggd-auth-character-v1-compact-1';
export const MAX_AUTH_MESSAGE_BYTES = 2304;
export const AUTH_TERMINAL_CLOSE = 4401;

export type AuthClientMessage = { version: typeof PROTOCOL_VERSION } & (
  | { type: 'auth' | 'auth_renew'; accessToken: string }
  | { type: 'sync_ack'; syncId: string; tick: number }
  | { type: 'leave_world' }
);
export type CharacterJoin = { version: typeof PROTOCOL_VERSION; type: 'join'; characterId: string; destination?: 'JADE_FOREST' };

export function parseCharacterJoin(data: Record<string, unknown>): CharacterJoin | undefined {
  const { version, type, characterId, destination } = data;
  if (type === 'join' && version === PROTOCOL_VERSION && (Object.keys(data).length === 3 || (Object.keys(data).length === 4 && destination === 'JADE_FOREST')) && isCharacterId(characterId)) {
    return { version, type, characterId: characterId.toLowerCase(), ...(destination === 'JADE_FOREST' ? { destination } : {}) };
  }
}
export type AuthServerMessage = { version: typeof PROTOCOL_VERSION } & (
  | { type: 'auth_result' | 'auth_renew_result'; expiresInMs: number }
  | { type: 'initial_sync'; syncId: string; tick: number }
  | { type: 'auth_expired' | 'auth_revoked' }
  | { type: 'character_progress'; progress: CharacterProgress; gained?: string }
  | { type: 'skill_rejected'; reason: 'INSUFFICIENT_MP' }
);

function validCharacterProgress(value: unknown): value is CharacterProgress {
  if (!value || typeof value !== 'object') return false;
  const p = value as CharacterProgress;
  const base = p.base as BaseStats | undefined;
  const effective = p.effective;
  return typeof p.name === 'string' && p.name.length > 0 && p.name.length <= 64 &&
    typeof p.realm === 'string' && p.realm.length > 0 && p.realm.length <= 64 &&
    (p.realmCode === undefined || (isRealmCode(p.realmCode) && p.realmStage <= 9)) &&
    (p.classCode === undefined || isClassCode(p.classCode)) &&
    Number.isSafeInteger(p.realmStage) && p.realmStage >= 1 && validLevel(p.level) &&
    validExperience(p.experience) && (p.nextLevelExp === null || validExperience(p.nextLevelExp)) &&
    !!base && validBaseStats(base) && !!effective &&
    [effective.maxHp, effective.maxMp, effective.attack, effective.defense, effective.moveSpeed].every(
      n => typeof n === 'number' && Number.isFinite(n) && n >= 0);
}

export function isAccessToken(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._-]{1,2048}$/.test(value);
}
function isTick(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function isSyncId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value);
}

export function parseAuthClient(data: Record<string, unknown> | undefined): AuthClientMessage | null | undefined {
  if (!data) return undefined;
  const { type, version, accessToken, syncId, tick } = data;
  if (type === 'auth' || type === 'auth_renew') {
    return version === PROTOCOL_VERSION && Object.keys(data).length === 3 && isAccessToken(accessToken)
      ? { version, type, accessToken } : null;
  }
  if (type === 'leave_world') return version === PROTOCOL_VERSION && Object.keys(data).length === 2 ? { version, type } : null;
  if (type === 'sync_ack') {
    return version === PROTOCOL_VERSION && Object.keys(data).length === 4 && isSyncId(syncId) && isTick(tick)
      ? { version, type, syncId, tick } : null;
  }
}

export function parseAuthServer(data: Record<string, unknown> | undefined): AuthServerMessage | undefined {
  if (!data || data.version !== PROTOCOL_VERSION) return;
  const { version, type, expiresInMs, syncId, tick } = data;
  const fields = Object.keys(data).length;
  if (type === 'character_progress' && validCharacterProgress(data.progress) &&
      (data.gained === undefined || validExperience(data.gained))) {
    return { version, type, progress: data.progress, gained: data.gained };
  }
  if (type === 'skill_rejected' && fields === 3 && data.reason === 'INSUFFICIENT_MP') {
    return { version, type, reason: data.reason };
  }
  if ((type === 'auth_result' || type === 'auth_renew_result') && fields === 3 && isTick(expiresInMs) &&
      expiresInMs > 0 && expiresInMs <= 900_000) return { version, type, expiresInMs };
  if (type === 'initial_sync' && fields === 4 && isSyncId(syncId) && isTick(tick)) return { version, type, syncId, tick };
  if ((type === 'auth_expired' || type === 'auth_revoked') && fields === 2) return { version, type };
}
