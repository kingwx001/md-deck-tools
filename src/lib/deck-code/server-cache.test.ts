import assert from "node:assert/strict";
import { test } from "node:test";
import { RateLimiter, ResultCache } from "./server-cache.ts";

test("缓存：TTL 内命中，过期后未命中", () => {
  const cache = new ResultCache<string>(10_000, 300);
  cache.set("a", "v1", 1000);
  assert.equal(cache.get("a", 10_999), "v1");
  assert.equal(cache.get("a", 11_000), undefined); // expiresAt = 11000，到期即失效
});

test("缓存：容量满淘汰最旧（get 刷新会让新条目存活）", () => {
  const cache = new ResultCache<string>(10_000, 3);
  cache.set("a", "1", 0);
  cache.set("b", "2", 0);
  cache.set("c", "3", 0);
  cache.set("d", "4", 0); // 挤掉 a
  assert.equal(cache.get("a", 1), undefined);
  assert.equal(cache.get("b", 1), "2");
  cache.get("b", 1); // 刷新 b
  cache.set("e", "5", 1); // 挤掉 c（b 刚被用过）
  assert.equal(cache.get("c", 1), undefined);
  assert.equal(cache.get("b", 1), "2");
});

test("缓存：覆盖已有 key 不减少条目数", () => {
  const cache = new ResultCache<string>(10_000, 2);
  cache.set("a", "1", 0);
  cache.set("b", "2", 0);
  cache.set("a", "9", 0);
  assert.equal(cache.get("a", 0), "9");
  assert.equal(cache.get("b", 0), "2");
});

test("限流：窗口内达到上限后拒绝，不同 IP 互不影响", () => {
  const limiter = new RateLimiter(3, 60_000);
  assert.equal(limiter.tryAcquire("1.1.1.1", 0), true);
  assert.equal(limiter.tryAcquire("1.1.1.1", 1), true);
  assert.equal(limiter.tryAcquire("1.1.1.1", 2), true);
  assert.equal(limiter.tryAcquire("1.1.1.1", 3), false);
  assert.equal(limiter.tryAcquire("2.2.2.2", 3), true);
});

test("限流：窗口滑动后重新计数", () => {
  const limiter = new RateLimiter(2, 60_000);
  assert.equal(limiter.tryAcquire("1.1.1.1", 0), true);
  assert.equal(limiter.tryAcquire("1.1.1.1", 1), true);
  assert.equal(limiter.tryAcquire("1.1.1.1", 2), false);
  assert.equal(limiter.tryAcquire("1.1.1.1", 60_000), true); // 恰好过期重置
});
