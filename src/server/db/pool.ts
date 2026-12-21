// pg 连接池：惰性单例，import 本模块不会立即建立连接（单元测试与纯函数可安全引用）。
import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";

export const DEFAULT_DATABASE_URL = "postgresql://mdt:mdt_dev_password@localhost:5433/mdt";

export function getDatabaseUrl(): string {
  return process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL;
}

let pool: Pool | null = null;

export function getPool(): Pool {
  if (pool === null) {
    pool = new Pool({
      connectionString: getDatabaseUrl(),
      connectionTimeoutMillis: 3000,
      idleTimeoutMillis: 10000,
    });
  }
  return pool;
}

export async function closePool(): Promise<void> {
  if (pool !== null) {
    const current = pool;
    pool = null;
    await current.end();
  }
}

export interface Queryable {
  query<R extends QueryResultRow = QueryResultRow>(text: string, values?: readonly unknown[]): Promise<QueryResult<R>>;
}

export type PoolLike = Queryable & {
  connect(): Promise<PoolClient>;
};

export async function query<R extends QueryResultRow = QueryResultRow>(
  text: string,
  values?: readonly unknown[],
): Promise<QueryResult<R>> {
  return getPool().query<R>(text, values as unknown[] | undefined);
}
