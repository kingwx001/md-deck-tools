// 查询代理的进程内缓存与 IP 限流（design D4）：
// - ResultCache：短 TTL（命中不回源官方库），容量上限满则淘汰最旧（Map 插入序）。
// - RateLimiter：按客户端 IP 的固定窗口计数，只对回源查询设限。
// 两者都注入 now 供 node --test，不依赖数据库（重启即失效，单实例部署下成立）。

export class ResultCache<T> {
  private readonly store = new Map<string, { value: T; expiresAt: number }>();
  private readonly ttlMs: number;
  private readonly capacity: number;

  constructor(ttlMs: number, capacity: number) {
    this.ttlMs = ttlMs;
    this.capacity = capacity;
  }

  get(key: string, now: number = Date.now()): T | undefined {
    const entry = this.store.get(key);
    if (entry === undefined) return undefined;
    if (now >= entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    // 刷新为最近使用，让容量淘汰优先挤掉真正旧的条目
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, now: number = Date.now()): void {
    if (this.store.has(key)) this.store.delete(key);
    else if (this.store.size >= this.capacity) this.evictOldest();
    this.store.set(key, { value, expiresAt: now + this.ttlMs });
  }

  private evictOldest(): void {
    const oldest = this.store.keys().next();
    if (!oldest.done) this.store.delete(oldest.value);
  }
}

export class RateLimiter {
  private readonly windows = new Map<string, { windowStart: number; count: number }>();
  private readonly limit: number;
  private readonly windowMs: number;

  constructor(limit: number, windowMs: number) {
    this.limit = limit;
    this.windowMs = windowMs;
  }

  /** 该 key 在当前窗口内还能否发起一次回源查询 */
  tryAcquire(key: string, now: number = Date.now()): boolean {
    const entry = this.windows.get(key);
    if (entry === undefined || now >= entry.windowStart + this.windowMs) {
      this.windows.set(key, { windowStart: now, count: 1 });
      this.sweepStale(now);
      return true;
    }
    if (entry.count >= this.limit) return false;
    entry.count += 1;
    return true;
  }

  // 防止长期运行下过期 IP 条目堆积；单实例低量场景够用
  private sweepStale(now: number): void {
    if (this.windows.size < 5000) return;
    for (const [key, entry] of this.windows) {
      if (now >= entry.windowStart + this.windowMs) this.windows.delete(key);
    }
  }
}
