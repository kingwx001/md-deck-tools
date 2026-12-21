// 固定窗口限流器：按 key（客户端 IP）计数，注入时钟便于测试。

export type RateLimitResult =
  | { allowed: true; remaining: number }
  | { allowed: false; retryAfterSec: number };

export interface FixedWindowRateLimiter {
  check(key: string): RateLimitResult;
}

export interface RateLimiterOptions {
  limit: number;
  windowMs: number;
  now?: () => number;
}

interface WindowEntry {
  windowStart: number;
  count: number;
}

export function createFixedWindowRateLimiter(options: RateLimiterOptions): FixedWindowRateLimiter {
  const { limit, windowMs } = options;
  const now = options.now ?? (() => Date.now());
  const entries = new Map<string, WindowEntry>();
  let lastCleanup = now();

  return {
    check(key: string): RateLimitResult {
      const current = now();
      // 每过一个窗口周期顺带清理过期条目，避免长期运行内存膨胀
      if (current - lastCleanup >= windowMs) {
        for (const [k, entry] of entries) {
          if (current - entry.windowStart >= windowMs) entries.delete(k);
        }
        lastCleanup = current;
      }

      const entry = entries.get(key);
      if (entry === undefined || current - entry.windowStart >= windowMs) {
        entries.set(key, { windowStart: current, count: 1 });
        return { allowed: true, remaining: limit - 1 };
      }

      if (entry.count >= limit) {
        const retryAfterSec = Math.max(1, Math.ceil((entry.windowStart + windowMs - current) / 1000));
        return { allowed: false, retryAfterSec };
      }

      entry.count += 1;
      return { allowed: true, remaining: limit - entry.count };
    },
  };
}
