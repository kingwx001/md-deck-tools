import assert from "node:assert/strict";
import { test } from "node:test";
import type { Queryable } from "../db/pool.ts";
import { createSharedDeckRepo } from "./shared-decks.ts";

test("仓储：insert 写入 uint32 全范围卡号；touchAndGet 刷新访问时间并把 BIGINT[] 字符串转回 number", async () => {
  const calls: Array<{ text: string; values?: readonly unknown[] }> = [];
  const created = new Date("2026-12-21T08:00:00.000Z");
  const accessed = new Date("2026-12-21T09:00:00.000Z");

  const db: Queryable = {
    async query(text: string, values?: readonly unknown[]): Promise<never> {
      calls.push({ text, values });
      if (text.startsWith("UPDATE shared_decks")) {
        return {
          rows: [{
            id: "abcdefghjkmn",
            name: "测试",
            main: ["89631139", "4294967295"],
            extra: [],
            side: ["0"],
            created_at: created,
            last_accessed_at: accessed,
          }],
        } as never;
      }
      return { rows: [] } as never;
    },
  };

  const repo = createSharedDeckRepo(db);
  await repo.insert({ id: "abcdefghjkmn", name: "测试", main: [89631139, 4294967295], extra: [], side: [0] });
  assert.ok(calls[0].text.includes("INSERT INTO shared_decks"));
  assert.deepEqual(calls[0].values, ["abcdefghjkmn", "测试", [89631139, 4294967295], [], [0]]);

  const found = await repo.touchAndGet("abcdefghjkmn");
  assert.ok(calls[1].text.includes("SET last_accessed_at = now()"));
  assert.deepEqual(found, {
    id: "abcdefghjkmn",
    name: "测试",
    main: [89631139, 4294967295],
    extra: [],
    side: [0],
    createdAt: "2026-12-21T08:00:00.000Z",
    lastAccessedAt: "2026-12-21T09:00:00.000Z",
  });
});

test("仓储：touchAndGet 查无记录时返回 null", async () => {
  const db: Queryable = { query: async () => ({ rows: [] }) as never };
  assert.equal(await createSharedDeckRepo(db).touchAndGet("000000000000"), null);
});
