import assert from "node:assert/strict";
import { test } from "node:test";
import { CATALOG_PATHS } from "./paths.ts";
import type { CatalogCardStats } from "./types.ts";
import { compileCardStats, loadCardStats, resetCardStatsForTests } from "./card-stats.ts";

const STATS: Record<string, CatalogCardStats> = {
  "89631139": ["Dragon", "LIGHT", 8, 3000, 2500, null, null],
  "20000002": ["Normal", null, null, null, null, null, null],
};

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** 回样例卡面数值的 fetch 桩；overrides 里给 status / body 可覆盖应答 */
function stubFetch(overrides: { status?: number; body?: string } = {}) {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const path = new URL(String(input), "https://stub.invalid").pathname;
    calls.push(path);
    if (overrides.status !== undefined && overrides.status !== 200) await delay(2);
    const status = overrides.status ?? 200;
    return new Response(overrides.body ?? JSON.stringify(STATS), { status });
  }) as typeof fetch;
  return { fetch: fetchImpl, calls };
}

test("compileCardStats：卡号键 + 7 元组（可空字符串 / 可空非负整数）转成 Map；形状不对时整份拒收", () => {
  // JS 对象的数字键按数值升序展开，Map 的顺序随之（与产物按卡号升序落键一致）
  assert.deepEqual([...compileCardStats(STATS)], [
    [20000002, ["Normal", null, null, null, null, null, null]],
    [89631139, ["Dragon", "LIGHT", 8, 3000, 2500, null, null]],
  ]);
  for (const [name, value, error] of [
    ["不是对象", null, /卡面数值不是对象/],
    ["键不是卡号", { 青眼: ["Dragon", "LIGHT", 8, 3000, 2500, null, null] }, /键 "青眼" 不是卡号/],
    ["值不是数组", { "89631139": "Dragon" }, /卡面数值 89631139 不是 7 元组/],
    ["元组长度不对", { "89631139": ["Dragon", "LIGHT", 8] }, /卡面数值 89631139 不是 7 元组/],
    ["种族不是可空字符串", { "89631139": [42, "LIGHT", 8, 3000, 2500, null, null] }, /89631139 的种族 \/ 属性不是可空字符串/],
    ["攻击不是可空非负整数", { "89631139": ["Dragon", "LIGHT", 8, -1, 2500, null, null] }, /89631139 的等级 \/ 攻守 \/ 连接 \/ 刻度不是可空非负整数/],
    ["等级是小数", { "89631139": ["Dragon", "LIGHT", 8.5, 3000, 2500, null, null] }, /89631139 的等级 \/ 攻守 \/ 连接 \/ 刻度不是可空非负整数/],
    ["没有任何条目", {}, /卡面数值没有任何条目/],
  ] as const) {
    assert.throws(() => compileCardStats(value), error, name);
  }
  // 0 攻的怪兽、刻度 0 都是合法值
  assert.deepEqual(compileCardStats({ "1": [null, null, 1, 0, 0, null, 0] }).get(1), [null, null, 1, 0, 0, null, 0]);
});

test("并发调用共享同一次请求，成功后同一会话不再发请求", async () => {
  resetCardStatsForTests();
  const stub = stubFetch();
  const [first, second, third] = await Promise.all([
    loadCardStats({ fetch: stub.fetch }),
    loadCardStats({ fetch: stub.fetch }),
    loadCardStats({ fetch: stub.fetch }),
  ]);

  assert.deepEqual(stub.calls, [CATALOG_PATHS.cardStats]);
  assert.equal(second, first);
  assert.equal(third, first);
  assert.deepEqual(first.get(89631139), ["Dragon", "LIGHT", 8, 3000, 2500, null, null]);

  // 缓存仍然有效：传进来的 fetch 永远不会被调用
  const idle = stubFetch();
  const again = await loadCardStats({ fetch: idle.fetch });
  assert.equal(idle.calls.length, 0);
  assert.equal(again, first);
});

test("加载失败时不缓存：下一次调用会重新请求", async () => {
  resetCardStatsForTests();
  const failing = stubFetch({ status: 500, body: "boom" });
  await assert.rejects(loadCardStats({ fetch: failing.fetch }), /卡面数值请求失败：HTTP 500/);
  assert.equal(failing.calls.length, 1);

  // 失败的结果没有留在会话里：换个正常的 fetch 重试就能成功
  const retrying = stubFetch();
  const retried = await loadCardStats({ fetch: retrying.fetch });
  assert.equal(retrying.calls.length, 1);
  assert.deepEqual(retried.get(20000002), ["Normal", null, null, null, null, null, null]);
});

test("正文不是 JSON 或结构不对时报错且不缓存", async () => {
  resetCardStatsForTests();
  const malformed = stubFetch({ body: "<html>502</html>" });
  await assert.rejects(loadCardStats({ fetch: malformed.fetch }), /卡面数值不是合法 JSON/);
  assert.equal(malformed.calls.length, 1);

  const wrongShape = stubFetch({ body: JSON.stringify({ 青眼白龙: ["Dragon"] }) });
  await assert.rejects(loadCardStats({ fetch: wrongShape.fetch }), /不是卡号/);
  assert.equal(wrongShape.calls.length, 1);

  // 两次失败都没留在会话里
  const retrying = stubFetch();
  assert.ok((await loadCardStats({ fetch: retrying.fetch })).size > 0);
});
