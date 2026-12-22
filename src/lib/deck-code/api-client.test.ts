import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchDeckByCode } from "./api-client.ts";

const successBody = JSON.stringify({
  data: {
    code: "7mk9ygn",
    name: "SR CRAFT TO UR CRAFT",
    main: [18228, 18228],
    extra: [11057],
    side: [],
  },
});

function stubRespond(status: number, body: string, contentType = "application/json"): typeof fetch {
  return async () => new Response(body, { status, headers: { "Content-Type": contentType } });
}

test("200：解析 data 为卡组结果", async () => {
  const result = await fetchDeckByCode("7mk9ygn", stubRespond(200, successBody));
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.equal(result.deck.code, "7mk9ygn");
  assert.equal(result.deck.name, "SR CRAFT TO UR CRAFT");
  assert.deepEqual(result.deck.main, [18228, 18228]);
});

test("四类错误状态码映射 reason", async () => {
  assert.deepEqual(await fetchDeckByCode("bad!", stubRespond(400, '{"error":{"code":"invalid"}}')), {
    ok: false,
    reason: "invalid",
  });
  assert.deepEqual(await fetchDeckByCode("zzzzzzz", stubRespond(404, '{"error":{"code":"not-found"}}')), {
    ok: false,
    reason: "not-found",
  });
  assert.deepEqual(await fetchDeckByCode("7mk9ygn", stubRespond(502, '{"error":{"code":"upstream"}}')), {
    ok: false,
    reason: "upstream",
  });
  assert.deepEqual(
    await fetchDeckByCode("7mk9ygn", stubRespond(429, '{"error":{"code":"rate-limited"}}')),
    { ok: false, reason: "rate-limited" },
  );
});

test("200 但非 JSON 响应 → upstream", async () => {
  const result = await fetchDeckByCode("7mk9ygn", stubRespond(200, "<html>maintenance</html>", "text/html"));
  assert.deepEqual(result, { ok: false, reason: "upstream" });
});

test("200 但 data 结构损坏 → upstream", async () => {
  const result = await fetchDeckByCode("7mk9ygn", stubRespond(200, JSON.stringify({ data: { code: 1 } })));
  assert.deepEqual(result, { ok: false, reason: "upstream" });
});

test("name 允许为 null（官方库未提供卡组名）", async () => {
  const body = JSON.stringify({ data: { code: "7mk9ygn", name: null, main: [], extra: [], side: [] } });
  const result = await fetchDeckByCode("7mk9ygn", stubRespond(200, body));
  assert.ok(result.ok && result.deck.name === null);
});
