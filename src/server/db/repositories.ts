import { randomUUID } from 'node:crypto';
import { DatabaseError } from './database.ts';
import type { Database, SqlExecutor, TransactionOptions } from './database.ts';

import { awardExperience, type Progress } from '../../shared/rpg.ts';

export interface ExperienceReward {
  eventId: string; characterId: string; accountId: string; mapId: string; amount: bigint; expected: Progress;
}

export interface AccountRow {
  id: string;
  username: string;
  email: string;
  password_hash: string;
  status: string;
  created_at: Date;
  updated_at: Date;
}

export interface AuthSessionRow {
  id: string;
  account_id: string;
  refresh_token_hash: string;
  expires_at: Date;
  revoked_at: Date | null;
  created_at: Date;
}

interface CatalogRow {
  id: number;
  code: string;
  name: string;
}

export interface ClassRow extends CatalogRow {
  description: string | null;
}

export interface RealmRow extends CatalogRow {
  rank_order: number;
  max_stage: number;
}

export interface MapRow {
  id: string;
  code: string | null;
  name: string;
  width: number;
  height: number;
  map_type: string;
  is_active: boolean;
}

export interface CharacterRow {
  id: string;
  account_id: string;
  class_id: number;
  realm_id: number;
  map_id: string;
  name: string;
  level: number;
  experience: string;
  realm_stage: number;
  saved_x: number;
  saved_y: number;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface CharacterStatsRow {
  character_id: string;
  base_hp: number;
  base_mp: number;
  base_attack: number;
  base_defense: number;
  critical_rate: string;
  critical_damage: string;
  move_speed: number;
}

async function find<Row extends Record<string, unknown> | object>(
  database: SqlExecutor, sql: string, values: unknown[],
): Promise<Row | null> {
  const { rows } = await database.query<Row>(sql, values);
  return rows[0] ?? null;
}

export function canonicalIdentity(data: string): string {
  // Fold ASCII only, consistent with the database C collation.
  return data.replace(/[A-Z]/g, char => char.toLowerCase());
}

export function createAccountRepository(database: SqlExecutor) {
  return {
    async create(input: { username: string; email: string; passwordHash: string }) {
      const { rows: [row] } = await database.query<AccountRow>(
        'INSERT INTO accounts (id, username, email, password_hash) VALUES ($1, $2, $3, $4) RETURNING *',
        [randomUUID(), canonicalIdentity(input.username), canonicalIdentity(input.email), input.passwordHash],
      );
      return row;
    },
    findById: (id: string) => find<AccountRow>(database, 'SELECT * FROM accounts WHERE id = $1', [id]),
    findByUsername: (username: string) =>
      find<AccountRow>(database, 'SELECT * FROM accounts WHERE username = $1', [canonicalIdentity(username)]),
    findByEmail: (email: string) =>
      find<AccountRow>(database, 'SELECT * FROM accounts WHERE email = $1', [canonicalIdentity(email)]),
    lockActive: (id: string, passwordHash: string) => find<{ id: string }>(database,
      "SELECT id FROM accounts WHERE id = $1 AND status = 'ACTIVE' AND password_hash = $2 FOR SHARE", [id, passwordHash]),
    lockCharacterCreation: (id: string) => database.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 3404))', [id]),
  };
}

export function createAuthSessionRepository(database: SqlExecutor) {
  return {
    async create(input: { accountId: string; refreshTokenHash: string; expiresAt: Date }) {
      const { rows: [row] } = await database.query<AuthSessionRow>(
        'INSERT INTO auth_sessions (id, account_id, refresh_token_hash, expires_at) VALUES ($1, $2, $3, $4) RETURNING *',
        [randomUUID(), input.accountId, input.refreshTokenHash, input.expiresAt],
      );
      return row;
    },
    findById: (id: string, accountId: string) => find<AuthSessionRow>(database,
      'SELECT * FROM auth_sessions WHERE id = $1 AND account_id = $2', [id, accountId]),
    revoke: (id: string, accountId: string) => find<AuthSessionRow>(database,
      'UPDATE auth_sessions SET revoked_at = COALESCE(revoked_at, NOW()) WHERE id = $1 AND account_id = $2 RETURNING *',
      [id, accountId]),
    findActive: (id: string, accountId: string) => find<{ id: string; username: string; expires_at: Date }>(database, `
      SELECT a.id, a.username, s.expires_at FROM auth_sessions s JOIN accounts a ON a.id = s.account_id
      WHERE s.id = $1 AND s.account_id = $2 AND s.revoked_at IS NULL
        AND s.expires_at > clock_timestamp() AND a.status = 'ACTIVE'`, [id, accountId]),
    async findActiveBatch(identities: { sessionId: string; accountId: string }[]) {
      const { rows } = await database.query<{ id: string; expires_at: Date }>(`
        SELECT s.id, s.expires_at FROM unnest($1::uuid[], $2::uuid[]) AS requested(id, account_id)
        JOIN auth_sessions s USING (id, account_id) JOIN accounts a ON a.id = s.account_id
        WHERE s.revoked_at IS NULL AND s.expires_at > clock_timestamp() AND a.status = 'ACTIVE'`,
      [identities.map(item => item.sessionId), identities.map(item => item.accountId)]);
      return new Map(rows.map(row => [row.id, row.expires_at]));
    },
    lockActiveOwner: (id: string) => find<{ id: string }>(database, `
      SELECT a.id FROM accounts a JOIN auth_sessions s ON s.account_id = a.id
      WHERE s.id = $1 AND a.status = 'ACTIVE' FOR SHARE OF a`, [id]),
    lockOwnerSession: (id: string, accountId: string) => find<{ id: string }>(database,
      'SELECT id FROM auth_sessions WHERE id = $1 AND account_id = $2 FOR SHARE', [id, accountId]),
    async rotate(id: string, accountId: string, previousDigest: string, nextDigest: string) {
      // The surrounding transaction locks the account first. Lock the session before testing
      // expiry so waiting for another writer cannot extend an otherwise expired session.
      const locked = await find<{ id: string }>(database,
        'SELECT id FROM auth_sessions WHERE id = $1 AND account_id = $2 FOR UPDATE', [id, accountId]);
      if (!locked) return null;
      return find<{ expires_at: Date }>(database, `
        UPDATE auth_sessions SET refresh_token_hash = $4
        WHERE id = $1 AND account_id = $2 AND refresh_token_hash = $3
          AND revoked_at IS NULL AND expires_at > clock_timestamp()
        RETURNING expires_at`, [id, accountId, previousDigest, nextDigest]);
    },
  };
}

export function createCatalogRepository(database: SqlExecutor) {
  return {
    listClasses: async () => (await database.query<ClassRow>('SELECT * FROM character_classes ORDER BY id')).rows,
    listRealms: async () => (await database.query<RealmRow>('SELECT * FROM realms ORDER BY rank_order')).rows,
    findClassById: (id: number) => find<ClassRow>(database, 'SELECT * FROM character_classes WHERE id = $1', [id]),
    findClassByCode: (code: string) => find<ClassRow>(database, 'SELECT * FROM character_classes WHERE code = $1', [code]),
    findRealmById: (id: number) => find<RealmRow>(database, 'SELECT * FROM realms WHERE id = $1', [id]),
    findRealmByCode: (code: string) => find<RealmRow>(database, 'SELECT * FROM realms WHERE code = $1', [code]),
    findMapById: (id: string) => find<MapRow>(database, 'SELECT * FROM maps WHERE id = $1', [id]),
    findMapByCode: (code: string) => find<MapRow>(database, 'SELECT * FROM maps WHERE code = $1', [code]),
    lockClassById: (id: number) => find<ClassRow>(database, 'SELECT * FROM character_classes WHERE id = $1 FOR SHARE', [id]),
    lockRealmByCode: (code: string) => find<RealmRow>(database, 'SELECT * FROM realms WHERE code = $1 FOR SHARE', [code]),
    lockMapByCode: (code: string) => find<MapRow>(database, 'SELECT * FROM maps WHERE code = $1 FOR SHARE', [code]),
  };
}

interface CreateCharacter {
  accountId: string;
  classId: number;
  realmId: number;
  mapId: string;
  name: string;
  stage?: number;
  experience?: string;
  x: number;
  y: number;
  stats: Omit<CharacterStatsRow, 'character_id' | 'critical_rate' | 'critical_damage'> &
    Partial<Pick<CharacterStatsRow, 'critical_rate' | 'critical_damage'>>;
}

interface PositionUpdate {
  id: string;
  accountId: string;
  expectedVersion: number;
  mapId?: string;
  x: number;
  y: number;
}

function validatePosition(x: number, y: number) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new DatabaseError('INVALID_POSITION');
}

function validateStage(stage: number, maxStage: number) {
  if (!Number.isInteger(stage) || stage < 1 || stage > maxStage) throw new DatabaseError('INVALID_REALM_STAGE');
}

export function createCharacterRepository(database: Database) {
  const findByOwner = (id: string, accountId: string) => find<CharacterRow>(database,
    'SELECT * FROM characters WHERE id = $1 AND account_id = $2', [id, accountId]);

  async function updatePosition(input: PositionUpdate, sql: SqlExecutor = database): Promise<
    { status: 'updated'; version: number } | { status: 'conflict' }
  > {
    validatePosition(input.x, input.y);
    if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 0 || input.expectedVersion > 2_147_483_647) {
      throw new DatabaseError('INVALID_VERSION');
    }
    const result = await find<{ version: number }>(sql, `
      UPDATE characters SET saved_x = $1, saved_y = $2, version = version + 1, updated_at = NOW()
      WHERE id = $3 AND account_id = $4 AND version = $5 AND ($6::uuid IS NULL OR map_id = $6) RETURNING version`,
    [input.x, input.y, input.id, input.accountId, input.expectedVersion, input.mapId ?? null]);
    return result ? { status: 'updated', version: result.version } : { status: 'conflict' };
  }

  return {
    create(input: CreateCharacter, transaction?: SqlExecutor) {
      validatePosition(input.x, input.y);
      if (!input.stats) throw new DatabaseError('STATS_REQUIRED');
      const stage = input.stage ?? 1;
      const experience = input.experience ?? '0';
      if (typeof experience !== 'string' || !/^\d{1,19}$/.test(experience)) {
        throw new DatabaseError('INVALID_EXPERIENCE');
      }
      const write = async (client: SqlExecutor) => {
        const realm = await find<{ max_stage: number }>(client,
          'SELECT max_stage FROM realms WHERE id = $1 FOR SHARE', [input.realmId]);
        if (!realm) throw new DatabaseError('23503', 'Realm does not exist');
        validateStage(stage, realm.max_stage);
        const { rows: [character] } = await client.query<CharacterRow>(`
          INSERT INTO characters
            (id, account_id, class_id, realm_id, map_id, name, realm_stage, experience, saved_x, saved_y)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
        [randomUUID(), input.accountId, input.classId, input.realmId, input.mapId, input.name.normalize('NFC'),
          stage, experience, input.x, input.y]);
        const { rows: [stats] } = await client.query<CharacterStatsRow>(`
          INSERT INTO character_stats
            (character_id, base_hp, base_mp, base_attack, base_defense, move_speed, critical_rate, critical_damage)
          VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::numeric, 0), COALESCE($8::numeric, 1.5)) RETURNING *`,
        [character.id, input.stats.base_hp, input.stats.base_mp, input.stats.base_attack, input.stats.base_defense,
          input.stats.move_speed, input.stats.critical_rate, input.stats.critical_damage]);
        return { character, stats };
      };
      return transaction ? write(transaction) : database.transaction(write);
    },
    findByOwner,
    async countByAccount(accountId: string, client: SqlExecutor) {
      const result = await find<{ count: number }>(client,
        'SELECT count(*)::int AS count FROM characters WHERE account_id = $1', [accountId]);
      return result!.count;
    },
    findAdmission(id: string, accountId: string, sessionId: string) {
      return database.transaction(async client => {
        // Resolve any previous writer before taking a fresh authorization and character snapshot.
        const locked = await find<{ id: string }>(client,
          'SELECT id FROM characters WHERE id = $1 AND account_id = $2 FOR SHARE', [id, accountId]);
        if (!locked) return null;
        return find<Pick<CharacterRow, 'map_id' | 'saved_x' | 'saved_y' | 'version' | 'level' | 'experience' | 'realm_id' | 'realm_stage'> &
          { name: string; realm_name: string; class_code: string; map_code: string; map_type: string; is_active: boolean;
            width: number; height: number; max_stage: number; stats: Omit<CharacterStatsRow, 'character_id'> | null }>(client, `
        SELECT c.name, r.name AS realm_name, cl.code AS class_code, m.code AS map_code, m.map_type, m.is_active, m.width, m.height,
          c.map_id, c.saved_x, c.saved_y, c.version, c.level, c.experience, c.realm_id, c.realm_stage, r.max_stage,
          CASE WHEN st.character_id IS NOT NULL THEN json_build_object(
            'base_hp', st.base_hp, 'base_mp', st.base_mp, 'base_attack', st.base_attack, 'base_defense', st.base_defense,
            'critical_rate', st.critical_rate::text, 'critical_damage', st.critical_damage::text, 'move_speed', st.move_speed
          ) END AS stats
        FROM characters c JOIN character_classes cl ON cl.id = c.class_id
        JOIN realms r ON r.id = c.realm_id JOIN maps m ON m.id = c.map_id
        LEFT JOIN character_stats st ON st.character_id = c.id
        JOIN accounts a ON a.id = c.account_id JOIN auth_sessions s ON s.account_id = a.id
        WHERE c.id = $1 AND c.account_id = $2 AND s.id = $3 AND a.status = 'ACTIVE'
          AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()`, [id, accountId, sessionId]);
      });
    },
    findResumeOwner(id: string, accountId: string, sessionId: string, mapId: string) {
      // A retained entity remains the source of runtime state. MVCC authorization
      // can run alongside a position write without waiting for its row lock.
      return find<{ owned: boolean }>(database, `
        SELECT EXISTS (SELECT 1 FROM characters c WHERE c.id = $1 AND c.account_id = a.id AND c.map_id = $4) AS owned
        FROM accounts a JOIN auth_sessions s ON s.account_id = a.id
        WHERE a.id = $2 AND s.id = $3
          AND a.status = 'ACTIVE' AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()`,
      [id, accountId, sessionId, mapId]);
    },
    async listByAccount(accountId: string) {
      return (await database.query<CharacterRow>(
        'SELECT * FROM characters WHERE account_id = $1 ORDER BY created_at, id', [accountId],
      )).rows;
    },
    async load(id: string, accountId: string) {
      // Separate typed columns retain pg's lossless bigint, numeric and timestamp decoders.
      return database.transaction(async client => {
        const projection = await find<CharacterRow & { max_stage: number }>(client, `
          SELECT c.*, r.max_stage FROM characters c JOIN realms r ON r.id = c.realm_id
          WHERE c.id = $1 AND c.account_id = $2 FOR SHARE OF c, r`, [id, accountId]);
        if (!projection) return null;
        const { max_stage, ...character } = projection;
        validateStage(character.realm_stage, max_stage);
        const stats = await find<CharacterStatsRow>(client,
          'SELECT * FROM character_stats WHERE character_id = $1', [id]);
        if (!stats) throw new DatabaseError('STATS_REQUIRED');
        return { character, stats };
      });
    },
    updatePosition,
    grantExperience(input: ExperienceReward, signal?: AbortSignal) {
      return database.transaction(async client => {
        const scope = [input.characterId, input.accountId, input.mapId];
        const row = await find<Progress>(client, `SELECT level, experience FROM characters
          WHERE id = $1 AND account_id = $2 AND map_id = $3 FOR NO KEY UPDATE`, scope);
        if (!row) return null;
        const previous = await find<{ character_id: string; experience_awarded: string }>(client,
          'SELECT character_id, experience_awarded FROM character_experience_rewards WHERE event_id = $1', [input.eventId]);
        if (previous) {
          return previous.character_id === input.characterId && previous.experience_awarded === input.amount.toString()
            ? row : null;
        }
        if (row.level !== input.expected.level || row.experience !== input.expected.experience) return null;
        const next = awardExperience(row, input.amount);
        const { rowCount } = await client.query(`INSERT INTO character_experience_rewards
          (event_id, character_id, experience_awarded) VALUES ($1, $2, $3) ON CONFLICT (event_id) DO NOTHING`,
        [input.eventId, input.characterId, input.amount.toString()]);
        if (!rowCount) return null;
        const update = await client.query(`UPDATE characters SET level = $4, experience = $5, updated_at = NOW()
          WHERE id = $1 AND account_id = $2 AND map_id = $3 AND level = $6 AND experience = $7`,
        [...scope, next.level, next.experience, row.level, row.experience]);
        if (update.rowCount !== 1) throw new DatabaseError('REWARD_CONFLICT');
        return next;
      }, { background: true, signal, uncertainCommitCode: 'REWARD_COMMIT_UNKNOWN' });
    },
    savePosition(input: PositionUpdate & { mapId: string }, signal?: AbortSignal, observe?: TransactionOptions['observe']) {
      return database.transaction(async client => {
        const result = await updatePosition(input, client);
        if (result.status === 'updated') return result;
        const scoped = await find<{ id: string }>(client,
          'SELECT id FROM characters WHERE id = $1 AND account_id = $2 AND map_id = $3',
          [input.id, input.accountId, input.mapId]);
        return scoped ? result : { status: 'invalid' as const };
      }, {
        background: true, uncertainCommitCode: 'POSITION_COMMIT_UNKNOWN', signal, observe,
      });
    },
    async recoverPosition(input: PositionUpdate & { mapId: string }, signal?: AbortSignal, observe?: TransactionOptions['observe']) {
      return database.transaction(async client => {
        const row = await find<Pick<CharacterRow, 'version' | 'saved_x' | 'saved_y'>>(client, `
          SELECT version, saved_x, saved_y FROM characters
          WHERE id = $1 AND account_id = $2 AND map_id = $3 FOR SHARE`,
        [input.id, input.accountId, input.mapId]);
        if (!row) return 'invalid' as const;
        return row.version >= input.expectedVersion && row.saved_x === input.x && row.saved_y === input.y
          ? 'equivalent' as const : 'different' as const;
      }, { background: true, signal, observe });
    },
  };
}
