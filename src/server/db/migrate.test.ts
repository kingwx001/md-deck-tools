import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { PoolClient } from "pg";
import { MIGRATION_LOCK_KEY, runMigrations } from "./migrate.ts";
import type { PoolLike } from "./pool.ts";

function makeFakeDb(initialApplied: string[] = []) {
  const applied = new Set(initialApplied);
  const statements: string[] = [];
  let locked = false;
  let released = false;
  let failOnSql: string | null = null;

  const client = {
    async query(text: string, values?: readonly unknown[]) {
      statements.push(text);
      if (text.includes("pg_advisory_lock")) {
        assert.equal(values?.[0], MIGRATION_LOCK_KEY);
        locked = true;
      } else if (text.includes("pg_advisory_unlock")) {
        locked = false;
      } else if (text.startsWith("SELECT filename FROM schema_migrations")) {
        return { rows: [...applied].map((filename) => ({ filename })) };
      } else if (text.startsWith("INSERT INTO schema_migrations")) {
        assert.equal(locked, true, "写入迁移记录时必须持有咨询锁");
        applied.add(String(values?.[0]));
      } else if (text === failOnSql) {
        throw new Error("模拟 SQL 语法错误");
      }
      return { rows: [] };
    },
    release() {
      released = true;
    },
  } as unknown as PoolClient;

  const pool: PoolLike = {
    connect: async () => client,
    query: async () => {
      throw new Error("迁移不应绕过专用连接直接使用 pool.query");
    },
  };
  return {
    pool,
    applied,
    statements,
    isLocked: () => locked,
    isReleased: () => released,
    failOn: (sql: string) => {
      failOnSql = sql;
    },
  };
}

function withMigrationsDir(files: Record<string, string>, run: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(tmpdir(), "mdt-migrations-"));
  for (const [name, sql] of Object.entries(files)) writeFileSync(path.join(dir, name), sql);
  return run(dir).finally(() => rmSync(dir, { recursive: true, force: true }));
}

test("全新数据库：按文件名排序执行全部 SQL 迁移并记录，咨询锁与连接正确释放", async () => {
  await withMigrationsDir({ "0002_second.sql": "CREATE TABLE b (id int);", "0001_first.sql": "CREATE TABLE a (id int);", "notes.txt": "ignore" }, async (dir) => {
    const db = makeFakeDb();
    const result = await runMigrations({ pool: db.pool, migrationsDir: dir });
    assert.deepEqual(result.applied, ["0001_first.sql", "0002_second.sql"]);
    assert.deepEqual(result.skipped, []);
    assert.deepEqual([...db.applied], ["0001_first.sql", "0002_second.sql"]);
    assert.ok(db.statements.includes("BEGIN") && db.statements.includes("COMMIT"));
    assert.equal(db.isLocked(), false, "结束后释放咨询锁");
    assert.equal(db.isReleased(), true, "归还连接");
  });
});

test("重复启动：已记录的迁移不重复执行", async () => {
  await withMigrationsDir({ "0001_first.sql": "CREATE TABLE a (id int);" }, async (dir) => {
    const db = makeFakeDb(["0001_first.sql"]);
    const result = await runMigrations({ pool: db.pool, migrationsDir: dir });
    assert.deepEqual(result.applied, []);
    assert.deepEqual(result.skipped, ["0001_first.sql"]);
    assert.ok(!db.statements.includes("CREATE TABLE a (id int);"), "不重复执行已应用的 SQL");
    assert.ok(!db.statements.includes("BEGIN"));
  });
});

test("默认路径：未传 migrationsDir 时读取当前工作目录的 db/migrations", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "mdt-migrations-cwd-"));
  mkdirSync(path.join(dir, "db/migrations"), { recursive: true });
  writeFileSync(path.join(dir, "db/migrations/0001_first.sql"), "CREATE TABLE a (id int);");
  const previousCwd = process.cwd();
  process.chdir(dir);
  try {
    const db = makeFakeDb();
    const result = await runMigrations({ pool: db.pool });
    assert.deepEqual(result.applied, ["0001_first.sql"]);
    assert.ok(db.statements.includes("CREATE TABLE a (id int);"), "默认分支应执行默认目录下的 SQL");
  } finally {
    process.chdir(previousCwd);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("迁移失败：回滚事务、不写迁移记录，仍然释放咨询锁与连接", async () => {
  await withMigrationsDir({ "0001_bad.sql": "BROKEN SQL;" }, async (dir) => {
    const db = makeFakeDb();
    db.failOn("BROKEN SQL;");
    await assert.rejects(runMigrations({ pool: db.pool, migrationsDir: dir }), /模拟 SQL 语法错误/);
    assert.ok(db.statements.includes("ROLLBACK"), "失败时回滚");
    assert.equal(db.applied.size, 0, "失败的迁移不记入 schema_migrations");
    assert.equal(db.isLocked(), false);
    assert.equal(db.isReleased(), true);
  });
});
