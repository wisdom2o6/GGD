import pg from 'pg';
import type { PoolClient, QueryResult, QueryResultRow } from 'pg';
import type { DatabaseConfig } from './config.ts';

export interface SqlExecutor {
  query<Row extends QueryResultRow>(sql: string, values?: unknown[]): Promise<QueryResult<Row>>;
}

export class DatabaseError extends Error {
  readonly code: string;

  constructor(code: string, operation = 'Database operation failed') {
    super(`${operation} (${code})`);
    this.code = code;
  }
}

function safeError(error: unknown): DatabaseError {
  if (error instanceof DatabaseError) return error;
  const code = (error as { code?: unknown } | null)?.code;
  return new DatabaseError(typeof code === 'string' && /^[A-Z0-9]{5,24}$/.test(code) ? code : 'DATABASE_IO');
}

export function schemaIdentifier(schema: string): string {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(schema)) throw Error('Invalid database schema name');
  return `"${schema}"`;
}

export function createDatabase(config: DatabaseConfig, schema = 'public') {
  const pool = new pg.Pool({
    connectionString: config.connectionString,
    max: config.max,
    connectionTimeoutMillis: config.connectionTimeoutMillis,
    idleTimeoutMillis: config.idleTimeoutMillis,
    statement_timeout: config.statementTimeoutMillis,
    // PostgreSQL's statement deadline cannot deliver a reply over a stalled TCP connection.
    query_timeout: config.statementTimeoutMillis + 1000,
    idle_in_transaction_session_timeout: config.statementTimeoutMillis * 2,
    options: `-c search_path=${schemaIdentifier(schema)}`,
    ssl: false,
    application_name: 'ggd_database',
  });
  // pg discards a failed idle connection. Do not log unredacted connection errors.
  pool.on('error', () => {});
  let admitted = 0;
  let shutdown: Promise<void> | undefined;
  let finishAdmissions: (() => void) | undefined;
  const backgroundLimit = Math.max(1, config.max - 2);
  const canStartBackground = () => !shutdown && admitted < backgroundLimit;

  async function use<T>(operation: (client: PoolClient) => Promise<T>, background = false): Promise<T> {
    if (shutdown) throw new DatabaseError('DB_CLOSED');
    const limit = background ? backgroundLimit : config.max + config.queueMax;
    if (admitted >= limit) throw new DatabaseError('DB_BUSY');
    admitted++;
    try {
      return await operation(await pool.connect());
    } catch (error) {
      throw safeError(error);
    } finally {
      admitted--;
      if (admitted === 0) finishAdmissions?.();
    }
  }

  return {
    canStartBackground,
    resources() {
      return { admitted, connections: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount };
    },
    query<Row extends QueryResultRow>(sql: string, values?: unknown[]) {
      return use(async client => {
        let discard = false;
        try {
          return await client.query<Row>(sql, values);
        } catch (error) {
          discard = true;
          throw error;
        } finally {
          client.release(discard);
        }
      });
    },
    transaction<T>(operation: (client: SqlExecutor) => Promise<T>, options?: { background?: boolean }) {
      return use(async client => {
        let discard = false;
        try {
          await client.query('BEGIN');
          const result = await operation(client);
          const commit = await client.query('COMMIT');
          if (commit.command !== 'COMMIT') throw new DatabaseError('TRANSACTION_ABORTED');
          return result;
        } catch (error) {
          try {
            await client.query('ROLLBACK');
          } catch {
            discard = true;
            throw new DatabaseError('ROLLBACK_FAILED');
          }
          throw error;
        } finally {
          client.release(discard);
        }
      }, options?.background);
    },
    close() {
      shutdown ??= new Promise<void>(resolve => {
        if (admitted === 0) resolve();
        else finishAdmissions = resolve;
      }).then(() => pool.end()).catch(error => { throw safeError(error); });
      return shutdown;
    },
  };
}

export type Database = ReturnType<typeof createDatabase>;
