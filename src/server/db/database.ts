import pg from 'pg';
import type { PoolClient, QueryResult, QueryResultRow } from 'pg';
import type { DatabaseConfig } from './config.ts';

export interface SqlExecutor {
  query<Row extends QueryResultRow>(sql: string, values?: unknown[]): Promise<QueryResult<Row>>;
}

export interface TransactionOptions {
  background?: boolean;
  signal?: AbortSignal;
  uncertainCommitCode?: string;
  observe?: (stage: 'acquire' | 'begin' | 'statement' | 'commit', durationMs: number) => void;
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
    ssl: config.ssl ?? false,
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
      const client = await pool.connect();
      // Checked-out pg clients can emit a transport error as well as rejecting
      // the active query. Keep the event handled until the client is released.
      const onTransportError = () => {};
      client.on('error', onTransportError);
      try {
        return await operation(client);
      } finally {
        client.off('error', onTransportError);
      }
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
    transaction<T>(operation: (client: SqlExecutor) => Promise<T>, options?: TransactionOptions) {
      const observe = options?.observe;
      const requested = observe ? performance.now() : 0;
      return use(async client => {
        observe?.('acquire', performance.now() - requested);
        let discard = false;
        let committing = false;
        const signal = options?.signal;
        let cleanup: (() => void) | undefined;
        // Destroy the checked-out connection on cancellation. The guarded executor
        // cannot submit another statement even if its caller later resumes.
        const cancelled = new Promise<never>((_, reject) => {
          if (signal?.aborted) return;
          signal?.addEventListener('abort', onAbort, { once: true });
          function onAbort() { reject(new DatabaseError('POSITION_DEADLINE')); }
          cleanup = () => signal?.removeEventListener('abort', onAbort);
        });
        function query<Row extends QueryResultRow>(sql: string, values?: unknown[]) {
          if (signal?.aborted) throw new DatabaseError('POSITION_DEADLINE');
          const result = client.query<Row>(sql, values);
          return signal ? Promise.race([result, cancelled]) : result;
        }
        let commitAcknowledged = false;
        try {
          const begun = observe ? performance.now() : 0;
          try { await query('BEGIN'); } finally { observe?.('begin', performance.now() - begun); }
          const started = observe ? performance.now() : 0;
          let result: T;
          try { result = await operation(signal ? { query } : client); }
          finally { observe?.('statement', performance.now() - started); }
          committing = !signal?.aborted;
          const submitted = observe ? performance.now() : 0;
          const commit = await query('COMMIT').finally(() => observe?.('commit', performance.now() - submitted));
          commitAcknowledged = true;
          if (commit.command !== 'COMMIT') throw new DatabaseError('TRANSACTION_ABORTED');
          return result;
        } catch (error) {
          if (options?.uncertainCommitCode || signal?.aborted) {
            discard = true;
            const failure = safeError(error);
            if (committing && !commitAcknowledged && options?.uncertainCommitCode) {
              const unknown = new DatabaseError(options.uncertainCommitCode);
              unknown.cause = failure;
              throw unknown;
            }
            throw failure;
          }
          try {
            await client.query('ROLLBACK');
          } catch {
            discard = true;
            throw new DatabaseError('ROLLBACK_FAILED');
          }
          throw error;
        } finally {
          cleanup?.();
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
