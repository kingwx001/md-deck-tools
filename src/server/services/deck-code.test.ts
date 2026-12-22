import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ApiError } from "../api/responses.ts";
import { createDeckCodeService } from "./deck-code.ts";

const testdataDir = join(import.meta.dirname, "../../lib/deck-code/testdata");
const readFixture = (name: string) => readFileSync(join(testdataDir, name), "utf8");

type StubResponse = { status?: number; body: string };
function makeStubFetch(responses: StubResponse[]) {
  let served = 0;
  const fetchImpl: typeof fetch = async () => {
    const next = responses[Math.min(served, responses.length - 1)];
    served += 1;
    return new Response(next.body, { status: next.status ?? 200 });
  };
  return { fetchImpl, callCount: () => served };
}

async function assertApiError(promise: Promise<unknown>, status: number, code: string) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.status, status);
    assert.equal(error.code, code);
    return true;
  });
}

test("无效码 → 400 invalid，不发任何请求", async () => {
  const { fetchImpl, callCount } = makeStubFetch([]);
  const service = createDeckCodeService();
  await assertApiError(service.lookup("青眼", "1.1.1.1", fetchImpl), 400, "invalid");
  assert.equal(callCount(), 0);
});

test("成功链后同码再查命中缓存，不回源", async () => {
  const { fetchImpl, callCount } = makeStubFetch([
    { body: readFixture("deck-search.html") },
    { body: readFixture("deck-detail.html") },
  ]);
  const service = createDeckCodeService();
  const first = await service.lookup("7mk9ygn", "1.1.1.1", fetchImpl);
  assert.equal(first.main.length, 45);
  const second = await service.lookup("  7MK9YGN ", "2.2.2.2", fetchImpl); // 归一化后同码
  assert.deepEqual(second, first);
  assert.equal(callCount(), 2); // 只有两跳，缓存命中未回源
});

test("回源查询达到窗口上限 → 429，官方库不再收到流量", async () => {
  const notFoundPage = { body: readFixture("deck-search-notfound.html") };
  const { fetchImpl, callCount } = makeStubFetch([notFoundPage]);
  const service = createDeckCodeService();
  // 20 个不同码都回源；not-found 不缓存，每次都真正回源
  for (let i = 0; i < 20; i += 1) {
    await assertApiError(
      service.lookup(`code${String(i).padStart(2, "0")}`, "1.1.1.1", fetchImpl),
      404,
      "not-found",
    );
  }
  await assertApiError(service.lookup("code99", "1.1.1.1", fetchImpl), 429, "rate-limited");
  assert.equal(callCount(), 20); // 第 21 次被限流，未回源
});

test("查无此码 → 404 not-found", async () => {
  const { fetchImpl } = makeStubFetch([{ body: readFixture("deck-search-notfound.html") }]);
  const service = createDeckCodeService();
  await assertApiError(service.lookup("zzzzzzz", "1.1.1.1", fetchImpl), 404, "not-found");
});

test("上游 500 → 502 upstream", async () => {
  const { fetchImpl } = makeStubFetch([{ status: 500, body: "error" }]);
  const service = createDeckCodeService();
  await assertApiError(service.lookup("7mk9ygn", "1.1.1.1", fetchImpl), 502, "upstream");
});
