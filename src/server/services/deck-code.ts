// 卡组码查询服务：归一化校验 → 缓存命中 → IP 限流 → 两跳查询链 → ApiError 错误映射。
// 编排放 server 层（Route Handler 保持薄壳），缓存与限流是进程内状态（design D4），
// 用工厂函数隔离实例便于 node --test；每次 lookup 最多回源一次。
import {
  lookupDeckByCode,
  type DeckCodeLookupSuccess,
} from "../../lib/deck-code/lookup-server.ts";
import { normalizeDeckCodeInput } from "../../lib/deck-code/normalize.ts";
import { RateLimiter, ResultCache } from "../../lib/deck-code/server-cache.ts";
import { ApiError } from "../api/responses.ts";

// design D4：TTL 10 分钟、容量 300；IP 固定窗口 20 次/分钟
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_CAPACITY = 300;
const RATE_LIMIT = 20;
const RATE_WINDOW_MS = 60 * 1000;

export interface DeckCodeService {
  lookup(rawCode: string, clientIp: string, fetchImpl?: typeof fetch): Promise<DeckCodeLookupSuccess>;
}

export function createDeckCodeService(): DeckCodeService {
  const resultCache = new ResultCache<DeckCodeLookupSuccess>(CACHE_TTL_MS, CACHE_CAPACITY);
  const rateLimiter = new RateLimiter(RATE_LIMIT, RATE_WINDOW_MS);

  return {
    async lookup(rawCode, clientIp, fetchImpl = fetch) {
      const code = normalizeDeckCodeInput(rawCode);
      if (code === null) {
        throw new ApiError(400, "invalid", "不是有效的卡组码");
      }

      // 命中缓存的查询不计入限流窗口、不回源官方库（spec：限流针对回源查询）
      const cached = resultCache.get(code);
      if (cached !== undefined) return cached;

      if (!rateLimiter.tryAcquire(clientIp)) {
        throw new ApiError(429, "rate-limited", "查询过于频繁，请稍后再试");
      }

      const result = await lookupDeckByCode(code, fetchImpl);
      if (!result.ok) {
        if (result.error.reason === "not-found") {
          throw new ApiError(404, "not-found", "官方库查无此码");
        }
        throw new ApiError(502, "upstream", "官方卡牌库暂时无法访问，请稍后再试");
      }

      // 只缓存成功结果：not-found 不缓存，避免官方侧撤销公开后本站仍显示旧结果
      resultCache.set(code, result.deck);
      return result.deck;
    },
  };
}

export const deckCodeService = createDeckCodeService();
