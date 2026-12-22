import assert from "node:assert/strict";
import { test } from "node:test";
import { CATALOG_PATHS } from "./paths.ts";
import { compileCardTexts, loadCardTexts, resetCardTextsForTests } from "./card-texts.ts";

const TEXTS = {
  "89631139": "以高攻击力著称的传说之龙。",
  "20000003": "这张卡召唤成功时才能发动。",
};

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** 回样例卡文的 fetch 桩；overrides 里给 status / body 可覆盖应答 */
function stubFetch(overrides: { status?: number; body?: string } = {}) {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const path = new URL(String(input), "https://stub.invalid").pathname;
    calls.push(path);
    if (overrides.status !== undefined && overrides.status !== 200) await delay(2);
    const status = overrides.status ?? 200;
    return new Response(overrides.body ?? JSON.stringify(TEXTS), { status });
  }) as typeof fetch;
  return { fetch: fetchImpl, calls };
}

test("compileCardTexts：卡号键 + 非空字符串值转成 Map；形状不对时整份拒收", () => {
  // JS 对象的数字键按数值升序展开，Map 的顺序随之（与产物按卡号升序落键一致）
  assert.deepEqual([...compileCardTexts(TEXTS)], [
    [20000003, "这张卡召唤成功时才能发动。"],
    [89631139, "以高攻击力著称的传说之龙。"],
  ]);
  for (const [name, value, error] of [
    ["不是对象", null, /卡牌文本不是对象/],
    ["键不是卡号", { 青眼: "文本" }, /键 "青眼" 不是卡号/],
    ["值不是字符串", { "89631139": 42 }, /89631139 的值不是非空字符串/],
    ["值是空串", { "89631139": "" }, /89631139 的值不是非空字符串/],
    ["没有任何条目", {}, /卡牌文本没有任何条目/],
  ] as const) {
    assert.throws(() => compileCardTexts(value), error, name);
  }
});

test("并发调用共享同一次请求，成功后同一会话不再发请求", async () => {
  resetCardTextsForTests();
  const stub = stubFetch();
  const [first, second, third] = await Promise.all([
    loadCardTexts({ fetch: stub.fetch }),
    loadCardTexts({ fetch: stub.fetch }),
    loadCardTexts({ fetch: stub.fetch }),
  ]);

  assert.deepEqual(stub.calls, [CATALOG_PATHS.cardTexts]);
  assert.equal(second, first);
  assert.equal(third, first);
  assert.equal(first.get(89631139), "以高攻击力著称的传说之龙。");

  // 缓存仍然有效：传进来的 fetch 永远不会被调用
  const idle = stubFetch();
  const again = await loadCardTexts({ fetch: idle.fetch });
  assert.equal(idle.calls.length, 0);
  assert.equal(again, first);
});

test("加载失败时不缓存：下一次调用会重新请求", async () => {
  resetCardTextsForTests();
  const failing = stubFetch({ status: 500, body: "boom" });
  await assert.rejects(loadCardTexts({ fetch: failing.fetch }), /卡牌文本请求失败：HTTP 500/);
  assert.equal(failing.calls.length, 1);

  // 失败的结果没有留在会话里：换个正常的 fetch 重试就能成功
  const retrying = stubFetch();
  const retried = await loadCardTexts({ fetch: retrying.fetch });
  assert.equal(retrying.calls.length, 1);
  assert.equal(retried.get(20000003), "这张卡召唤成功时才能发动。");
});

test("正文不是 JSON 或结构不对时报错且不缓存", async () => {
  resetCardTextsForTests();
  const malformed = stubFetch({ body: "<html>502</html>" });
  await assert.rejects(loadCardTexts({ fetch: malformed.fetch }), /卡牌文本不是合法 JSON/);
  assert.equal(malformed.calls.length, 1);

  const wrongShape = stubFetch({ body: JSON.stringify({ 青眼白龙: "文本" }) });
  await assert.rejects(loadCardTexts({ fetch: wrongShape.fetch }), /不是卡号/);
  assert.equal(wrongShape.calls.length, 1);

  // 两次失败都没留在会话里
  const retrying = stubFetch();
  assert.ok((await loadCardTexts({ fetch: retrying.fetch })).size > 0);
});
