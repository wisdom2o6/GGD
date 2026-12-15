import { isRealmCode } from '../../shared/cultivation.ts';
import { checkCharacterName, isCharacterId } from '../../shared/characters.ts';
import type { CharacterDetails, CharacterSummary } from '../../shared/characters.ts';
import { WORLD_SIZE } from '../../shared/config.ts';
import { CLASS_PROFILES, isClassCode } from '../../shared/classCombat.ts';
import { AuthError, unauthorized } from '../auth/policy.ts';
import type { AccessIdentity, SessionAuthorization } from '../auth/service.ts';
import { DatabaseError, type Database } from '../db/database.ts';
import { JADE_FOREST } from '../../shared/worldMap.ts';
import { effectiveStats, requiredExperience, validBaseStats, validExperience, validLevel } from '../../shared/rpg.ts';
import { validSavedPosition, type CharacterLoad } from './persistence.ts';
import {
  createAccountRepository, createAuthSessionRepository, createCatalogRepository, createCharacterRepository,
  type CharacterRow, type CharacterStatsRow,
} from '../db/repositories.ts';

const swordClass = 'SWORD_CULTIVATOR';
const initialRealm = 'QI_REFINING';
const arenaCode = 'COMBAT_ARENA';
const developmentProfile = {
  quota: 3,
};

export function readCharacterProfile(value: string | undefined) {
  if (value !== undefined && value !== 'development') throw new Error('CHARACTER_PROFILE must be development when set');
  return value === 'development';
}

function creationFields(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AuthError(400, 'INVALID_CHARACTER');
  const { name, classId } = body as Record<string, unknown>;
  if (Object.keys(body).length !== 2 || typeof name !== 'string' || typeof classId !== 'number' ||
      !Number.isInteger(classId) || classId < 1 || classId > 2_147_483_647) {
    throw new AuthError(400, 'INVALID_CHARACTER');
  }
  const canonical = checkCharacterName(name);
  if (!canonical.valid) throw new AuthError(400, 'INVALID_CHARACTER_NAME');
  return { name: canonical.name, classId };
}

function summary(row: CharacterRow): CharacterSummary {
  return {
    id: row.id, name: row.name, classId: row.class_id, realmId: row.realm_id,
    realmStage: row.realm_stage, level: row.level, experience: row.experience,
  };
}

function details({ character, stats }: { character: CharacterRow; stats: CharacterStatsRow }): CharacterDetails {
  return {
    ...summary(character),
    stats: {
      baseHp: stats.base_hp, baseMp: stats.base_mp, baseAttack: stats.base_attack, baseDefense: stats.base_defense,
      criticalRate: stats.critical_rate, criticalDamage: stats.critical_damage, moveSpeed: stats.move_speed,
    },
  };
}

function isArena(map: { code: string | null; map_type: string; is_active: boolean; width: number; height: number }) {
  return map.code === arenaCode && map.map_type === 'ARENA' && map.is_active &&
    map.width === WORLD_SIZE.width && map.height === WORLD_SIZE.height;
}

function isForest(map: { id: string; code: string | null; map_type: string; is_active: boolean; width: number; height: number }) {
  return map.id === JADE_FOREST.id && map.code === JADE_FOREST.code && map.map_type === 'WORLD' && map.is_active &&
    map.width === JADE_FOREST.width && map.height === JADE_FOREST.height;
}

const missing = () => new AuthError(404, 'CHARACTER_NOT_FOUND');
export type CharacterSelection = (identity: AccessIdentity, id: string, worldVisit?: boolean) => Promise<CharacterLoad>;
export type CharacterResumeAuthorization = (identity: AccessIdentity, id: string, mapId: string) => Promise<void>;

export function createCharacterService(database: Database, authorization: SessionAuthorization, profileEnabled = false) {
  const catalogs = createCatalogRepository(database);
  const characters = createCharacterRepository(database);
  let active = 0;

  // Bound Character work before it reaches the shared pool. The other two pool
  // connections remain available to auth even while both Character jobs wait on SQL.
  async function run<T>(job: () => Promise<T>) {
    if (active >= 2) throw new DatabaseError('DB_BUSY');
    active++;
    try { return await job(); } finally { active--; }
  }

  return {
    creationQuota: profileEnabled ? developmentProfile.quota : undefined,
    http<T>(bearer: string | undefined, signal: AbortSignal, operation: (identity: AccessIdentity) => Promise<T>) {
      return run(async () => {
        const identity = await authorization.identify(bearer);
        if (!identity) throw unauthorized();
        signal.throwIfAborted();
        await authorization.validate(identity);
        signal.throwIfAborted();
        if (identity.accessExpiresAt <= Date.now()) throw unauthorized();
        return operation(identity);
      });
    },
    async classes() {
      return (await catalogs.listClasses()).map(({ id, code, name, description }) => {
        const stats = isClassCode(code) ? CLASS_PROFILES[code].stats : undefined;
        return { id, code, name, description, creationAvailable: profileEnabled && !!stats,
          ...(stats ? { base: { hp: stats.base_hp, mp: stats.base_mp, attack: stats.base_attack,
            defense: stats.base_defense, speed: stats.move_speed } } : {}) };
      });
    },
    async realms() {
      return (await catalogs.listRealms()).map(({ id, code, name, rank_order, max_stage }) => ({
        id, code, name, rank: rank_order, maxStage: max_stage,
      }));
    },
    async list(accountId: string) {
      return (await characters.listByAccount(accountId)).map(summary);
    },
    async details(accountId: string, id: string) {
      if (!isCharacterId(id)) throw missing();
      const row = await characters.load(id, accountId);
      if (!row) throw missing();
      return details(row);
    },
    async create(identity: AccessIdentity, body: unknown, signal: AbortSignal) {
      if (!profileEnabled) throw new AuthError(503, 'CHARACTER_PROFILE_DISABLED');
      const { name, classId } = creationFields(body);
      const { accountId, sessionId, accessExpiresAt } = identity;
      try {
        const result = await database.transaction(async client => {
          signal.throwIfAborted();
          await createAccountRepository(client).lockCharacterCreation(accountId);
          const sessions = createAuthSessionRepository(client);
          const owner = await sessions.lockActiveOwner(sessionId);
          if (owner?.id !== accountId || !await sessions.lockOwnerSession(sessionId, accountId) ||
              !await sessions.findActive(sessionId, accountId) || accessExpiresAt <= Date.now()) return 'AUTH_REQUIRED';
          signal.throwIfAborted();
          if (await characters.countByAccount(accountId, client) >= developmentProfile.quota) return 'CHARACTER_QUOTA';
          const catalog = createCatalogRepository(client);
          const code = (await catalog.lockClassById(classId))?.code;
          if (!isClassCode(code)) return 'CLASS_UNAVAILABLE';
          const realm = await catalog.lockRealmByCode(initialRealm);
          const sword = code === swordClass;
          const map = await catalog.lockMapByCode(sword ? arenaCode : JADE_FOREST.code);
          if (!realm || realm.max_stage < 1 || !map || !(sword ? isArena(map) : isForest(map))) return 'CHARACTER_PROFILE_INVALID';
          signal.throwIfAborted();
          const { x, y } = sword ? { x: map.width * 0.25, y: map.height * 0.35 } : JADE_FOREST.spawn;
          const created = await characters.create({
            name, classId, accountId, realmId: realm.id, mapId: map.id, stage: 1, experience: '0',
            x, y, stats: { ...CLASS_PROFILES[code].stats, critical_rate: '0', critical_damage: '1.5' },
          }, client);
          if (!await sessions.findActive(sessionId, accountId) || accessExpiresAt <= Date.now()) {
            throw new DatabaseError('CHARACTER_AUTH_EXPIRED');
          }
          signal.throwIfAborted();
          return created;
        });
        if (result === 'AUTH_REQUIRED') throw unauthorized();
        if (result === 'CHARACTER_QUOTA') throw new AuthError(409, result);
        if (result === 'CLASS_UNAVAILABLE') throw new AuthError(400, result);
        if (result === 'CHARACTER_PROFILE_INVALID') throw new AuthError(503, result);
        return details(result);
      } catch (error) {
        if (error instanceof DatabaseError && error.code === '23505') throw new AuthError(409, 'CHARACTER_NAME_CONFLICT');
        if (error instanceof DatabaseError && error.code === 'CHARACTER_AUTH_EXPIRED') throw unauthorized();
        throw error;
      }
    },
    select: (identity: AccessIdentity, id: string, worldVisit = false) => run(async () => {
      if (!isCharacterId(id)) throw missing();
      const row = await characters.findAdmission(id, identity.accountId, identity.sessionId);
      if (!row) throw missing();
      const nativeWorld = row.map_id === JADE_FOREST.id && row.map_code === JADE_FOREST.code &&
        row.map_type === 'WORLD' && row.is_active && row.width === JADE_FOREST.width && row.height === JADE_FOREST.height;
      if (worldVisit && !nativeWorld) {
        const map = await catalogs.findMapByCode(JADE_FOREST.code);
        if (!map || map.id !== JADE_FOREST.id || map.map_type !== 'WORLD' || !map.is_active ||
            map.width !== JADE_FOREST.width || map.height !== JADE_FOREST.height) {
          throw new AuthError(409, 'CHARACTER_UNAVAILABLE');
        }
      }
      if (!isClassCode(row.class_code) || ((nativeWorld || row.class_code !== swordClass) && !worldVisit) ||
          !row.stats || !Number.isInteger(row.realm_stage) ||
          row.realm_stage < 1 || row.realm_stage > row.max_stage ||
          (!nativeWorld && !isArena({ ...row, code: row.map_code }))) {
        throw new AuthError(409, 'CHARACTER_UNAVAILABLE');
      }
      const { version, level, experience, stats } = row;
      const base = {
        baseHp: stats.base_hp, baseMp: stats.base_mp, baseAttack: stats.base_attack, baseDefense: stats.base_defense,
        criticalRate: Number(stats.critical_rate), criticalDamage: Number(stats.critical_damage), moveSpeed: stats.move_speed,
      };
      if (!Number.isSafeInteger(version) || version < 0 || !validLevel(level) || !validExperience(experience) ||
          !validBaseStats(base) || typeof stats.critical_rate !== 'string' || typeof stats.critical_damage !== 'string' ||
          typeof row.name !== 'string' || !row.name || typeof row.realm_name !== 'string' || !row.realm_name) {
        throw new AuthError(409, 'CHARACTER_UNAVAILABLE');
      }
      return Object.freeze({
        id, accountId: identity.accountId, mapId: row.map_id, version, level, experience,
        realmId: row.realm_id, realmStage: row.realm_stage, stats: Object.freeze(stats),
        worldVisit: worldVisit || nativeWorld,
        progress: { name: row.name, realm: row.realm_name, realmStage: row.realm_stage, level, experience,
          classCode: row.class_code,
          ...(isRealmCode(row.realm_code) && row.max_stage === 9 ? { realmCode: row.realm_code } : {}),
          nextLevelExp: requiredExperience(level)?.toString() ?? null, base, effective: effectiveStats(base, level) },
        position: validSavedPosition(row.map_id, row.saved_x, row.saved_y)
          ? Object.freeze({ x: row.saved_x, y: row.saved_y }) : undefined,
      });
    }),
    verifyResume: (identity: AccessIdentity, id: string, mapId: string) => run(async () => {
      if (!isCharacterId(id)) throw missing();
      const result = await characters.findResumeOwner(id, identity.accountId, identity.sessionId, mapId);
      if (!result) throw unauthorized();
      if (!result.owned) throw missing();
    }),
  };
}
