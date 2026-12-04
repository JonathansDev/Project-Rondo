// The smallest SQL surface the Worker needs. A Durable Object's SQLite storage
// and Node's built-in `node:sqlite` both fit behind it, so the same code runs
// in production and in tests.

export type SqlValue = string | number | null;
export type SqlRow = Record<string, SqlValue>;

export interface SqlStorageLike {
  /** Runs one statement and returns every resulting row. */
  exec(query: string, ...bindings: SqlValue[]): SqlRow[];
  /** Runs `fn` as one atomic unit: all its writes land, or none do. */
  transactionSync<T>(fn: () => T): T;
}

/** The part of a Durable Object `ctx.storage` that the adapter uses. */
export interface DurableStorageLike {
  sql: { exec(query: string, ...bindings: SqlValue[]): { toArray(): unknown[] } };
  transactionSync<T>(fn: () => T): T;
}

/** The part of `node:sqlite`'s `DatabaseSync` that the adapter uses. */
export interface NodeDatabaseLike {
  prepare(query: string): { all(...bindings: SqlValue[]): unknown[] };
  exec(query: string): void;
}

export function durableObjectSql(storage: DurableStorageLike): SqlStorageLike {
  return {
    exec: (query, ...bindings) => storage.sql.exec(query, ...bindings).toArray() as SqlRow[],
    transactionSync: (fn) => storage.transactionSync(fn),
  };
}

export function nodeSqlite(db: NodeDatabaseLike): SqlStorageLike {
  let depth = 0;
  return {
    exec: (query, ...bindings) => db.prepare(query).all(...bindings) as SqlRow[],
    transactionSync: (fn) => {
      const savepoint = `rondo_tx_${depth}`;
      db.exec(depth === 0 ? "BEGIN IMMEDIATE" : `SAVEPOINT ${savepoint}`);
      depth += 1;
      try {
        const result = fn();
        depth -= 1;
        db.exec(depth === 0 ? "COMMIT" : `RELEASE ${savepoint}`);
        return result;
      } catch (error) {
        depth -= 1;
        db.exec(depth === 0 ? "ROLLBACK" : `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`);
        throw error;
      }
    },
  };
}

/** Typed helpers over a `SqlStorageLike`. */
export class Db {
  readonly storage: SqlStorageLike;

  constructor(storage: SqlStorageLike) {
    this.storage = storage;
  }

  all<T>(query: string, ...bindings: SqlValue[]): T[] {
    return this.storage.exec(query, ...bindings) as unknown as T[];
  }

  get<T>(query: string, ...bindings: SqlValue[]): T | undefined {
    return this.all<T>(query, ...bindings)[0];
  }

  run(query: string, ...bindings: SqlValue[]): void {
    this.storage.exec(query, ...bindings);
  }

  transaction<T>(fn: () => T): T {
    return this.storage.transactionSync(fn);
  }
}
