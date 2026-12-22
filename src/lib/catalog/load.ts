// 运行时卡片库加载器：从站内静态资源读 cards.json 与 banlist.json，构建卡号索引。
// 同一会话只加载一次——进行中的并发调用共享同一个 Promise；成功的结果缓存到模块级变量，
// 失败不缓存（下一次调用自动重新请求），界面的「重试」按钮直接再调 loadCatalog 即可。
// 不依赖 DOM，Node 测试可以注入 fetch 直接调用。
import { CATALOG_PATHS } from "./paths.ts";
import type { BanlistLimit, CatalogBanlist, CatalogCard } from "./types.ts";

export type Catalog = {
  /** 全部卡片记录，顺序与 cards.json 一致（卡号升序） */
  cards: readonly CatalogCard[];
  /** 卡号 → 卡片记录；卡号在构建期已保证唯一 */
  cardsById: ReadonlyMap<number, CatalogCard>;
  /** 官方库 cid（konamiId）→ 卡片记录；konamiId 为 null 的卡不入索引；官方卡组码查询用它映射回本站卡号 */
  cardsByKonamiId: ReadonlyMap<number, CatalogCard>;
  /** 在 MD 卡池内的卡片数 */
  mdCount: number;
  banlist: CatalogBanlist;
};

export type CatalogSuccess = { ok: true; catalog: Catalog };
export type CatalogFailure = { ok: false; error: string };
export type CatalogResult = CatalogSuccess | CatalogFailure;

export type LoadCatalogOptions = {
  /** 注入的 fetch，测试用 */
  fetch?: typeof fetch;
};

let session: Promise<CatalogResult> | null = null;

/** 取当前会话的卡片库；第一次调用发起请求，之后的调用复用同一个结果 */
export function loadCatalog(options: LoadCatalogOptions = {}): Promise<CatalogResult> {
  if (!session) session = fetchCatalog(options).then(settled);
  return session;
}

/** 清掉已缓存的加载结果（测试用；失败的结果本来就不会缓存） */
export function resetCatalogForTests(): void {
  session = null;
}

/** 成功才留在缓存里；失败清空，让下一次调用重新请求 */
function settled(result: CatalogResult): CatalogResult {
  if (!result.ok) session = null;
  return result;
}

async function fetchCatalog(options: LoadCatalogOptions): Promise<CatalogResult> {
  const doFetch = options.fetch ?? fetch;
  try {
    const [rawCards, rawBanlist] = await Promise.all([
      requestJson(doFetch, CATALOG_PATHS.cards),
      requestJson(doFetch, CATALOG_PATHS.banlist),
    ]);
    const cards = parseCards(rawCards);
    const banlist = parseBanlist(rawBanlist);
    const cardsById = new Map(cards.map((card) => [card.id, card] as const));
    const cardsByKonamiId = new Map<number, CatalogCard>();
    for (const card of cards) {
      if (card.konamiId !== null) cardsByKonamiId.set(card.konamiId, card);
    }
    return {
      ok: true,
      catalog: {
        cards,
        cardsById,
        cardsByKonamiId,
        mdCount: cards.reduce((count, card) => (card.md !== null ? count + 1 : count), 0),
        banlist,
      },
    };
  } catch (cause) {
    const failure: CatalogFailure = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
    return failure;
  }
}

async function requestJson(doFetch: typeof fetch, url: string): Promise<unknown> {
  // no-cache：每次会话都向服务器确认有没有新版本，命中 304 时不会重新下载正文
  const response = await doFetch(url, { cache: "no-cache" });
  if (!response.ok) throw new Error(`请求 ${url} 失败：HTTP ${response.status}`);
  try {
    return (await response.json()) as unknown;
  } catch (cause) {
    throw new Error(`${url} 的正文解不出 JSON：${cause instanceof Error ? cause.message : String(cause)}`);
  }
}

function parseCards(value: unknown): CatalogCard[] {
  if (!Array.isArray(value)) throw new Error(`${CATALOG_PATHS.cards} 的内容不是卡片记录数组`);
  const ids = new Set<number>();
  return value.map((entry, index) => {
    const card = parseCard(entry, index);
    if (ids.has(card.id)) throw new Error(`${CATALOG_PATHS.cards} 第 ${index + 1} 条的卡号 ${card.id} 重复`);
    ids.add(card.id);
    return card;
  });
}

function parseCard(entry: unknown, index: number): CatalogCard {
  const fail = (detail: string): Error => new Error(`${CATALOG_PATHS.cards} 第 ${index + 1} 条不对：${detail}`);
  if (!isRecord(entry)) throw fail("不是对象");
  const { id, name, type, extra, konamiId, md } = entry;
  if (!isInt(id)) throw fail("卡号不是整数");
  if (typeof name !== "string" || name === "") throw fail("英文名缺失");
  if (typeof type !== "string" || type === "") throw fail("类型缺失");
  if (typeof extra !== "boolean") throw fail("extra 不是布尔值");
  if (konamiId !== null && !isInt(konamiId)) throw fail("konamiId 不是整数或 null");
  if (md === null) return { id, name, type, extra, konamiId, md: null };
  if (!isRecord(md)) throw fail("md 不是对象或 null");
  return {
    id,
    name,
    type,
    extra,
    konamiId,
    md: {
      rarity: optionalText(md.rarity, "md.rarity", fail),
      nameJa: optionalText(md.nameJa, "md.nameJa", fail),
      nameZh: optionalText(md.nameZh, "md.nameZh", fail),
    },
  };
}

function parseBanlist(value: unknown): CatalogBanlist {
  const fail = (detail: string): Error => new Error(`${CATALOG_PATHS.banlist} 不对：${detail}`);
  if (!isRecord(value)) throw fail("不是对象");
  const { source, date, limits } = value;
  if (typeof source !== "string" || source === "") throw fail("来源标识缺失");
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw fail("生效日期不是 YYYY-MM-DD");
  if (!isRecord(limits)) throw fail("limits 不是对象");
  const parsed: Record<string, BanlistLimit> = {};
  for (const [key, limit] of Object.entries(limits)) {
    if (!/^\d+$/.test(key)) throw fail(`limits 的键 ${JSON.stringify(key)} 不是卡号`);
    if (limit !== 0 && limit !== 1 && limit !== 2) throw fail(`卡号 ${key} 的限值 ${JSON.stringify(limit)} 不是 0 / 1 / 2`);
    parsed[key] = limit;
  }
  return { source, date, limits: parsed };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

function optionalText(value: unknown, field: string, fail: (detail: string) => Error): string | null {
  if (value === null || typeof value === "string") return value;
  throw fail(`${field} 不是字符串或 null`);
}
