// 运行时卡面数值加载器：从站内静态资源读 card-stats.json（卡号 → 种族/属性/等级/攻守/连接/刻度）。
// 产物按元组存储（见 types.ts 的 CatalogCardStats），与卡文一样是懒加载——只在卡详情面板首次打开时请求。
// 懒加载单例 + 注入式 fetch，与 card-texts.ts 同一模式：并发去重、失败不缓存可重试。
import { CATALOG_PATHS } from "./paths.ts";
import type { CatalogCardStats } from "./types.ts";

/** 卡号 → 卡面数值；与卡片库一一对应（1.5 万条），形状不对就整份拒收 */
export type CardStats = ReadonlyMap<number, CatalogCardStats>;

const TUPLE_LENGTH = 7;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isNullableNumber(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
}

/** 防御式解析：键全为卡号、值为 7 元组（0/1 位可空字符串，2–6 位可空非负整数），不对就整份拒收 */
export function compileCardStats(value: unknown): CardStats {
  if (!isRecord(value)) throw new Error("卡面数值不是对象");
  const stats = new Map<number, CatalogCardStats>();
  for (const [key, entry] of Object.entries(value)) {
    if (!/^\d+$/.test(key)) throw new Error(`卡面数值的键 ${JSON.stringify(key)} 不是卡号`);
    if (!Array.isArray(entry) || entry.length !== TUPLE_LENGTH) {
      throw new Error(`卡面数值 ${key} 不是 7 元组`);
    }
    const [race, attribute, level, atk, def, link, scale] = entry as unknown[];
    if (!isNullableString(race) || !isNullableString(attribute)) {
      throw new Error(`卡面数值 ${key} 的种族 / 属性不是可空字符串`);
    }
    if (
      !isNullableNumber(level) ||
      !isNullableNumber(atk) ||
      !isNullableNumber(def) ||
      !isNullableNumber(link) ||
      !isNullableNumber(scale)
    ) {
      throw new Error(`卡面数值 ${key} 的等级 / 攻守 / 连接 / 刻度不是可空非负整数`);
    }
    stats.set(Number(key), [race, attribute, level, atk, def, link, scale]);
  }
  if (stats.size === 0) throw new Error("卡面数值没有任何条目");
  return stats;
}

let session: Promise<CardStats> | null = null;

export type LoadCardStatsOptions = { fetch?: typeof fetch };

/** 懒加载卡面数值表（/data/card-stats.json 静态资源）；并发去重，失败不缓存可重试 */
export function loadCardStats(options: LoadCardStatsOptions = {}): Promise<CardStats> {
  if (!session) {
    const doFetch = options.fetch ?? fetch;
    const promise = (async () => {
      const response = await doFetch(CATALOG_PATHS.cardStats, { cache: "no-cache" });
      if (!response.ok) throw new Error(`卡面数值请求失败：HTTP ${response.status}`);
      const body = await response.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(body);
      } catch (cause) {
        throw new Error("卡面数值不是合法 JSON", { cause });
      }
      return compileCardStats(parsed);
    })();
    session = promise;
    promise.catch(() => {
      if (session === promise) session = null;
    });
  }
  return session;
}

export function resetCardStatsForTests(): void {
  session = null;
}
