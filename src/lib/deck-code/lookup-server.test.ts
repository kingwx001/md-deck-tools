import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { lookupDeckByCode } from "./lookup-server.ts";

const testdataDir = join(import.meta.dirname, "testdata");
const readFixture = (name: string) => readFileSync(join(testdataDir, name), "utf8");

type FetchCall = { url: string; headers: Headers };
type StubResponse = { status?: number; body: string } | { throwError: Error };

// 依序返回预设响应并记录调用（url + 请求头），供断言
function makeStubFetch(responses: StubResponse[]) {
  const calls: FetchCall[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, headers: new Headers(init?.headers) });
    const next = responses[calls.length - 1];
    if (!next) throw new Error("stub: 意外的额外请求");
    if ("throwError" in next) throw next.throwError;
    return new Response(next.body, { status: next.status ?? 200 });
  };
  return { fetchImpl, calls };
}

test("成功链：两跳请求与解析结果（三区 + 卡组名）", async () => {
  const { fetchImpl, calls } = makeStubFetch([
    { body: readFixture("deck-search.html") },
    { body: readFixture("deck-detail.html") },
  ]);
  const result = await lookupDeckByCode("7mk9ygn", fetchImpl);
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.equal(result.deck.code, "7mk9ygn");
  assert.equal(result.deck.name, "SR CRAFT TO UR CRAFT");
  assert.equal(result.deck.main.length, 45);
  assert.equal(result.deck.extra.length, 15);
  assert.equal(result.deck.side.length, 0);
  assert.equal(result.deck.main[0], 18228);

  assert.equal(calls.length, 2);
  const [first, second] = calls;
  assert.match(first.url, /deck_search\.action\?ope=1&sess=1&wname=MemberDeck&deck_code=7mk9ygn&request_locale=ja/);
  assert.match(second.url, /member_deck\.action\?ope=1&wname=MemberDeck&cgid=a8885eac16c9510a8fcd0c1474d1da04&dno=4&request_locale=ja/);
  // 两跳都不携带 ytkn 令牌或任何登录凭据
  for (const call of calls) {
    assert.ok(!call.url.includes("ytkn"));
    assert.equal(call.headers.get("cookie"), null);
    assert.equal(call.headers.get("authorization"), null);
  }
});

test("查无此码：not-found，且不发起第二跳", async () => {
  const { fetchImpl, calls } = makeStubFetch([
    { body: readFixture("deck-search-notfound.html") },
  ]);
  const result = await lookupDeckByCode("zzzzzzz", fetchImpl);
  assert.deepEqual(result, { ok: false, error: { reason: "not-found" } });
  assert.equal(calls.length, 1);
});

test("上游 500 → upstream", async () => {
  const { fetchImpl } = makeStubFetch([{ status: 500, body: "error" }]);
  const result = await lookupDeckByCode("7mk9ygn", fetchImpl);
  assert.deepEqual(result, { ok: false, error: { reason: "upstream" } });
});

test("搜索页解析失败（结构改版）→ upstream", async () => {
  const { fetchImpl, calls } = makeStubFetch([{ body: "<html><body>メンテナンス中</body></html>" }]);
  const result = await lookupDeckByCode("7mk9ygn", fetchImpl);
  assert.deepEqual(result, { ok: false, error: { reason: "upstream" } });
  assert.equal(calls.length, 1);
});

test("详情页解析失败 → upstream", async () => {
  const { fetchImpl } = makeStubFetch([
    { body: readFixture("deck-search.html") },
    { body: "<html><body>unexpected</body></html>" },
  ]);
  const result = await lookupDeckByCode("7mk9ygn", fetchImpl);
  assert.deepEqual(result, { ok: false, error: { reason: "upstream" } });
});

test("网络错误（fetch 抛出）→ upstream", async () => {
  const { fetchImpl } = makeStubFetch([{ throwError: new Error("ECONNRESET") }]);
  const result = await lookupDeckByCode("7mk9ygn", fetchImpl);
  assert.deepEqual(result, { ok: false, error: { reason: "upstream" } });
});
