import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, apiHandler, fail, ok, toErrorResponse } from "./responses.ts";
import { getHealth } from "../services/health.ts";

test("成功响应：默认 200，载荷包在 data 下；支持自定义状态码与响应头", async () => {
  const res = ok({ status: "ok" });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { data: { status: "ok" } });

  const created = ok({ id: "abc" }, { status: 201, headers: { "X-Test": "1" } });
  assert.equal(created.status, 201);
  assert.equal(created.headers.get("x-test"), "1");
});

test("ApiError：映射为对应状态码与 error.code / error.message", async () => {
  const res = toErrorResponse(new ApiError(429, "rate_limited", "请求过于频繁"));
  assert.equal(res.status, 429);
  assert.deepEqual(await res.json(), { error: { code: "rate_limited", message: "请求过于频繁" } });
});

test("未捕获异常：返回 500 internal_error，响应不含堆栈、内部路径或原始报错", async () => {
  const secret = "at /home/xiajingwu/maimai/md-deck-tools/src/server/secret.ts:42";
  const res = toErrorResponse(new Error(secret));
  assert.equal(res.status, 500);
  const raw = await res.text();
  const body = JSON.parse(raw);
  assert.equal(body.error.code, "internal_error");
  assert.ok(!raw.includes("/home/"), "不泄露内部路径");
  assert.ok(!raw.includes("at "), "不泄露堆栈");
  assert.ok(!raw.includes("secret.ts"), "不泄露文件名");
});

test("apiHandler：正常返回与抛错都走统一格式", async () => {
  const good = apiHandler(async () => ok({ n: 1 }));
  assert.deepEqual(await (await good()).json(), { data: { n: 1 } });

  const badParam = apiHandler(async () => {
    throw new ApiError(400, "invalid_json", "请求体不是合法 JSON");
  });
  const badRes = await badParam();
  assert.equal(badRes.status, 400);
  assert.deepEqual(await badRes.json(), { error: { code: "invalid_json", message: "请求体不是合法 JSON" } });

  const boom = apiHandler(async () => {
    throw new Error("boom");
  });
  assert.equal((await boom()).status, 500);
});

test("健康检查：数据库正常 → ok；数据库抛错 → 503 db_unavailable", async () => {
  const healthy = await getHealth(async () => undefined);
  assert.equal(healthy.status, "ok");
  assert.equal(healthy.db, "ok");
  assert.match(healthy.version, /^[0-9a-f]{16}$|^unknown$/);

  const handler = apiHandler(async () => ok(await getHealth(async () => {
    throw new Error("ECONNREFUSED 127.0.0.1:5433");
  })));
  const res = await handler();
  assert.equal(res.status, 503);
  const raw = await res.text();
  assert.equal(JSON.parse(raw).error.code, "db_unavailable");
  assert.ok(!raw.includes("ECONNREFUSED"), "不暴露底层连接错误");
});

test("fail：默认 400", async () => {
  const res = fail({ code: "bad", message: "坏请求" });
  assert.equal(res.status, 400);
});
