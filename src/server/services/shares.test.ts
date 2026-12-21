import assert from "node:assert/strict";
import { test } from "node:test";
import { toErrorResponse } from "../api/responses.ts";
import type { NewSharedDeck, SharedDeck, SharedDeckRepo } from "../repositories/shared-decks.ts";
import { createFixedWindowRateLimiter } from "./rate-limit.ts";
import { generateShareId, SHARE_ID_ALPHABET, SHARE_ID_PATTERN } from "./share-id.ts";
import { createShareService, getClientIp, readJsonBody, validateSharePayload } from "./shares.ts";

const VALID_INPUT = { name: "青眼卡组", main: [89631139], extra: [23995346], side: [] };

function makeMemoryRepo() {
  const saved = new Map<string, SharedDeck>();
  const inserted: NewSharedDeck[] = [];
  const touched: string[] = [];
  const repo: SharedDeckRepo = {
    async insert(deck) {
      inserted.push(deck);
      if (saved.has(deck.id)) {
        const err = new Error("duplicate key") as Error & { code: string };
        err.code = "23505";
        throw err;
      }
      saved.set(deck.id, {
        ...deck,
        createdAt: "2026-12-21T00:00:00.000Z",
        lastAccessedAt: "2026-12-21T00:00:00.000Z",
      });
    },
    async touchAndGet(id) {
      touched.push(id);
      return saved.get(id) ?? null;
    },
  };
  return { repo, saved, inserted, touched };
}

function makeService(overrides?: { limit?: number; windowMs?: number; now?: () => number; generateId?: () => string }) {
  const mem = makeMemoryRepo();
  let clock = 0;
  const service = createShareService({
    repo: mem.repo,
    rateLimiter: createFixedWindowRateLimiter({
      limit: overrides?.limit ?? 30,
      windowMs: overrides?.windowMs ?? 600_000,
      now: overrides?.now ?? (() => clock),
    }),
    generateId: overrides?.generateId,
  });
  return { service, mem, advance: (ms: number) => { clock += ms; } };
}

test("标识格式与唯一性：生成 1000 个标识均为 12 位 Crockford base32 小写且互不重复", () => {
  const ids = new Set<string>();
  for (let i = 0; i < 1000; i += 1) {
    const id = generateShareId();
    assert.equal(id.length, 12);
    assert.match(id, SHARE_ID_PATTERN);
    for (const ch of id) assert.ok(SHARE_ID_ALPHABET.includes(ch), `非法字符 ${ch}`);
    assert.ok(!/[ilou]/.test(id));
    ids.add(id);
  }
  assert.equal(ids.size, 1000);
  assert.equal(generateShareId(Uint8Array.from([0, 31, 32, 255, ...new Array(8).fill(1)])), "0z0z11111111");
});

test("内容校验：合法边界（10 张主卡组、每区 60 张、0 与 uint32 上限、去除首尾空白）", () => {
  const sixty = Array.from({ length: 60 }, (_, i) => i);
  const parsed = validateSharePayload({
    name: "  测试  ",
    main: [...sixty, ...sixty.slice(0, 10).map(() => 0), 4294967295].slice(0, 60),
    extra: sixty,
    side: sixty,
  });
  assert.equal(parsed.name, "测试");
  assert.equal(parsed.main.length, 60);
  assert.equal(parsed.extra.length, 60);
  assert.equal(parsed.side.length, 60);
  assert.equal(validateSharePayload(VALID_INPUT).main[0], 89631139);
  assert.equal(validateSharePayload({ ...VALID_INPUT, main: [] }).main.length, 0);
});

test("内容校验：拒绝每一种非法情况", () => {
  const badPayloads: Array<[unknown, string]> = [
    [null, "invalid_payload"],
    [[], "invalid_payload"],
    [{ ...VALID_INPUT, name: 123 }, "invalid_name"],
    [{ ...VALID_INPUT, name: "   " }, "invalid_name"],
    [{ ...VALID_INPUT, name: "a\0b" }, "invalid_name"],
    [{ ...VALID_INPUT, name: "卡".repeat(101) }, "invalid_name"],
    [{ ...VALID_INPUT, name: "😀".repeat(101) }, "invalid_name"],
    [{ ...VALID_INPUT, main: new Array(61).fill(1) }, "invalid_zone_size"],
    [{ ...VALID_INPUT, extra: new Array(61).fill(1) }, "invalid_zone_size"],
    [{ ...VALID_INPUT, side: new Array(61).fill(1) }, "invalid_zone_size"],
    [{ ...VALID_INPUT, main: "89631139" }, "invalid_zone"],
    [{ ...VALID_INPUT, extra: undefined }, "invalid_zone"],
    [{ ...VALID_INPUT, main: [-1] }, "invalid_card_id"],
    [{ ...VALID_INPUT, main: [4294967296] }, "invalid_card_id"],
    [{ ...VALID_INPUT, main: [1.5] }, "invalid_card_id"],
    [{ ...VALID_INPUT, main: ["89631139"] }, "invalid_card_id"],
    [{ ...VALID_INPUT, main: [Number.NaN] }, "invalid_card_id"],
    [{ ...VALID_INPUT, main: [Number.POSITIVE_INFINITY] }, "invalid_card_id"],
  ];
  for (const [payload, expectedCode] of badPayloads) {
    assert.throws(
      () => validateSharePayload(payload),
      (err: unknown) => {
        assert.ok(err instanceof Error && "status" in err && "code" in err);
        assert.equal((err as { status: number }).status, 400);
        assert.equal((err as { code: string }).code, expectedCode);
        return true;
      },
    );
  }
});

test("保存与读取：成功保存不合法构筑规则但结构合法的卡组，读取刷新访问时间", async () => {
  const { service, mem } = makeService();
  const incomplete = { name: "半成品", main: new Array(10).fill(89631139), extra: [], side: [] };
  const { id } = await service.saveShare(incomplete, "1.1.1.1");
  assert.match(id, SHARE_ID_PATTERN);
  assert.equal(mem.inserted.length, 1);
  const fetched = await service.getShare(id);
  assert.equal(fetched.name, "半成品");
  assert.equal(fetched.main.length, 10);
  assert.deepEqual(mem.touched, [id]);
});

test("标识冲突自动重试，非唯一约束错误直接抛出", async () => {
  const ids = ["000000000000", "000000000000", "000000000001"];
  let idIndex = 0;
  const { service, mem } = makeService({ generateId: () => ids[idIndex++] });
  // 第一次保存占住 000000000000，第二次生成时先撞 000000000000 再重试到 000000000001
  await service.saveShare(VALID_INPUT, "1.1.1.1");
  const second = await service.saveShare(VALID_INPUT, "1.1.1.1");
  assert.equal(second.id, "000000000001");
  assert.equal(mem.inserted.length, 3);

  const failing = createShareService({
    repo: { insert: async () => { throw new Error("db down"); }, touchAndGet: async () => null },
    rateLimiter: createFixedWindowRateLimiter({ limit: 10, windowMs: 1000 }),
  });
  await assert.rejects(failing.saveShare(VALID_INPUT, "1.1.1.1"), /db down/);
});

test("不存在的标识与格式错误的标识均返回 404 share_not_found", async () => {
  const { service, mem } = makeService();
  await assert.rejects(service.getShare("bad-id"), (err: unknown) => {
    assert.equal(toErrorResponse(err).status, 404);
    return true;
  });
  assert.equal(mem.touched.length, 0, "格式错误不查库");
  await assert.rejects(service.getShare("000000000000"), (err: unknown) => {
    const res = toErrorResponse(err);
    assert.equal(res.status, 404);
    return true;
  });
});

test("限流器：第 31 次拒绝并带 Retry-After；窗口结束恢复；不同 IP 互不影响", async () => {
  let now = 1_000_000;
  const limiter = createFixedWindowRateLimiter({ limit: 30, windowMs: 600_000, now: () => now });
  for (let i = 0; i < 30; i += 1) {
    assert.equal(limiter.check("ip-a").allowed, true, `第 ${i + 1} 次应放行`);
  }
  now += 599_000; // 距窗口结束 1 秒
  const blocked = limiter.check("ip-a");
  assert.deepEqual(blocked, { allowed: false, retryAfterSec: 1 });

  assert.equal(limiter.check("ip-b").allowed, true, "IP B 不受影响");

  now += 1000; // 窗口刚好结束
  assert.deepEqual(limiter.check("ip-a"), { allowed: true, remaining: 29 });

  const { service } = makeService({ limit: 30 });
  for (let i = 0; i < 30; i += 1) await service.saveShare(VALID_INPUT, "2.2.2.2");
  await assert.rejects(service.saveShare(VALID_INPUT, "2.2.2.2"), (err: unknown) => {
    const res = toErrorResponse(err);
    assert.equal(res.status, 429);
    assert.equal(res.headers.get("retry-after"), "600");
    return true;
  });
  const other = await service.saveShare(VALID_INPUT, "3.3.3.3");
  assert.ok(other.id);
});

test("请求体读取：Content-Length 与实际字节超限返回 413，坏 JSON 返回 400，XFF 取首地址", async () => {
  const tooBigHeader = new Request("http://localhost/api/decks", {
    method: "POST",
    headers: { "content-length": "999999" },
    body: "{}",
  });
  await assert.rejects(readJsonBody(tooBigHeader), (err: unknown) => {
    assert.equal(toErrorResponse(err).status, 413);
    return true;
  });

  const tooBigActual = new Request("http://localhost/api/decks", {
    method: "POST",
    body: JSON.stringify({ name: "卡".repeat(20_000) }),
  });
  await assert.rejects(readJsonBody(tooBigActual), (err: unknown) => {
    assert.equal(toErrorResponse(err).status, 413);
    return true;
  });

  const badJson = new Request("http://localhost/api/decks", { method: "POST", body: "{not json" });
  await assert.rejects(readJsonBody(badJson), (err: unknown) => {
    assert.equal(toErrorResponse(err).status, 400);
    return true;
  });

  assert.equal(getClientIp(new Request("http://localhost", { headers: { "x-forwarded-for": " 1.2.3.4, 10.0.0.1 " } })), "1.2.3.4");
  assert.equal(getClientIp(new Request("http://localhost")), "unknown");
});
