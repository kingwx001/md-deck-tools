import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Queryable } from "../db/pool.ts";
import {
  DEFAULT_RETENTION_DAYS,
  formatPruneReport,
  parseRetentionDays,
  pruneExpiredShares,
} from "./prune-shares.ts";

const CLI_PATH = fileURLToPath(new URL("../../../scripts/prune-shares.ts", import.meta.url));

function fakeDb(handlers: {
  onSelect?: (values: readonly unknown[]) => number;
  onDelete?: (values: readonly unknown[]) => number;
}): { db: Queryable; calls: Array<{ text: string; values?: readonly unknown[] }> } {
  const calls: Array<{ text: string; values?: readonly unknown[] }> = [];
  const db: Queryable = {
    async query(text: string, values?: readonly unknown[]): Promise<never> {
      calls.push({ text, values });
      if (text.startsWith("SELECT count(*)")) {
        return { rows: [{ count: handlers.onSelect?.(values ?? []) ?? 0 }] } as never;
      }
      if (text.startsWith("DELETE FROM shared_decks")) {
        return { rows: [], rowCount: handlers.onDelete?.(values ?? []) ?? 0 } as never;
      }
      throw new Error(`未预期的 SQL：${text}`);
    },
  };
  return { db, calls };
}

test("parseRetentionDays：未设置或空白回退 180 天；正整数生效；0、负数、小数、非数字拒绝", () => {
  assert.equal(parseRetentionDays(undefined), DEFAULT_RETENTION_DAYS);
  assert.equal(parseRetentionDays("   "), 180);
  assert.equal(parseRetentionDays(" 200 "), 200);
  assert.equal(parseRetentionDays("1"), 1);
  for (const bad of ["0", "-1", "1.5", "abc", "Infinity", "NaN"]) {
    assert.throws(() => parseRetentionDays(bad), /保留天数必须是正整数/);
  }
});

test("dry-run：只查询不删除，报告数量与截止时间（默认 180 天）", async () => {
  const now = new Date("2026-12-21T12:00:00.000Z");
  const { db, calls } = fakeDb({ onSelect: () => 3 });
  const result = await pruneExpiredShares(db, { retentionDays: 180, dryRun: true, now: () => now });

  assert.equal(calls.length, 1);
  assert.match(calls[0].text, /^SELECT count\(\*\)::int AS count FROM shared_decks WHERE last_accessed_at < \$1$/);
  const expectedCutoff = new Date("2026-06-24T12:00:00.000Z");
  assert.deepEqual(calls[0].values, [expectedCutoff]);
  assert.equal(result.count, 3);
  assert.equal(result.dryRun, true);
  assert.equal(result.cutoff.toISOString(), expectedCutoff.toISOString());
  assert.match(formatPruneReport(result), /\[dry-run\] 保留期 180 天.*将删除 3 条过期分享（未实际删除）/);
});

test("正式清理：按同一截止时间执行 DELETE，返回实际删除行数；不触碰保留期内的行由 SQL 条件保证", async () => {
  const now = new Date("2026-12-21T00:00:00.000Z");
  const { db, calls } = fakeDb({ onDelete: (values) => (values[0] instanceof Date ? 1 : 0) });
  const result = await pruneExpiredShares(db, { retentionDays: 200, now: () => now });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].text, "DELETE FROM shared_decks WHERE last_accessed_at < $1");
  const expectedCutoff = new Date("2026-06-04T00:00:00.000Z");
  assert.deepEqual(calls[0].values, [expectedCutoff]);
  assert.equal(result.count, 1);
  assert.equal(result.dryRun, false);
  assert.equal(formatPruneReport(result), "保留期 200 天（早于 2026-06-04T00:00:00.000Z）：已删除 1 条过期分享");
});

test("保留期非法时直接抛错，不执行任何 SQL", async () => {
  const { db, calls } = fakeDb({});
  await assert.rejects(() => pruneExpiredShares(db, { retentionDays: 0 }), /保留天数必须是正整数/);
  assert.equal(calls.length, 0);
});

test("命令行：未知参数、非法保留天数或缺少参数值时退出码为 2，不连接数据库", () => {
  for (const args of [
    ["--unknown"],
    ["--retention-days"],
    ["--retention-days", "0"],
    ["--retention-days", "abc"],
  ]) {
    const run = spawnSync(process.execPath, [CLI_PATH, ...args], { encoding: "utf8" });
    assert.equal(run.status, 2, `参数 ${args.join(" ")} 应以 2 退出`);
    assert.match(run.stderr, /用法：pnpm shares:prune/);
  }
});
