// 启动迁移：按文件名排序执行 db/migrations 下尚未执行的 .sql，记录在 schema_migrations。
// 用 PostgreSQL 会话级咨询锁串行化多实例并发启动；每个迁移在事务内执行并写入记录。
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { PoolClient } from "pg";
import type { PoolLike } from "./pool.ts";

export const MIGRATION_LOCK_KEY = 727401;
export const MIGRATIONS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS schema_migrations (
  filename TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`;

export interface MigrationRunResult {
  applied: string[];
  skipped: string[];
}

export async function listMigrationFiles(migrationsDir: string): Promise<string[]> {
  const entries = await readdir(migrationsDir);
  return entries.filter((name) => /^\d+[^/]*\.sql$/.test(name)).sort();
}

export async function runMigrations(options: {
  pool: PoolLike;
  migrationsDir?: string;
}): Promise<MigrationRunResult> {
  const customDir = options.migrationsDir;
  const migrationsDir = customDir ?? path.resolve(process.cwd(), "db/migrations");
  const files = await listMigrationFiles(migrationsDir);
  const client: PoolClient = await options.pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_KEY]);
    try {
      await client.query(MIGRATIONS_TABLE_SQL);
      const existing = await client.query<{ filename: string }>("SELECT filename FROM schema_migrations");
      const done = new Set(existing.rows.map((row) => row.filename));
      const applied: string[] = [];
      const skipped: string[] = [];
      for (const file of files) {
        if (done.has(file)) {
          skipped.push(file);
          continue;
        }
        // 默认路径内联写死，让 Turbopack 只追踪 db/migrations 而不是整个项目目录。
        const sql =
          customDir === undefined
            ? await readFile(path.join(process.cwd(), "db/migrations", file), "utf8")
            : await readFile(path.join(customDir, file), "utf8");
        await client.query("BEGIN");
        try {
          await client.query(sql);
          await client.query("INSERT INTO schema_migrations (filename) VALUES ($1)", [file]);
          await client.query("COMMIT");
          applied.push(file);
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        }
      }
      return { applied, skipped };
    } finally {
      await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_KEY]).catch(() => undefined);
    }
  } finally {
    client.release();
  }
}
